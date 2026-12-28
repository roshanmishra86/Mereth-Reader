pub mod db;
pub mod export;
pub mod import;
pub mod launch;
#[cfg(debug_assertions)]
pub mod perf;
pub mod security;

use db::annotations::{Annotation, AnnotationAsset};
use db::evidence::{CaptureToSourceNoteResult, EvidenceBlock};
use db::note_links::{BacklinkRecord, NoteLink};
use db::note_search::NoteSearchResult;
use db::note_source_anchors::{NoteSourceAnchor, QuickNoteTransactionResult};
use db::notes::{Note, NoteRevision, SplitNoteTransactionResult};
use db::prompts::ReviewPrompt;
use db::review::{
    DailyReviewUsage, DueReviewPrompt, RecentReviewEvent, ReviewEvent, ReviewQueueStats,
    ReviewSchedule,
};
use db::versions::{DocumentVersion, PageGeometry, VersionCheckResult};
use db::{
    CollectionRecord, Database, DiagnosticCounts, Document, Job, Page, ReadingSession, Setting,
};
use import::{
    compute_file_metadata, copy_to_managed_documents, ensure_external_pdf_source,
    validate_pdf_filepath_basic, validate_pdf_path_for_record, FileMetadata,
};
use launch::{route_launch_args, route_launch_args_from, SingleInstanceRoute};
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

#[derive(Clone, serde::Serialize)]
struct AppMenuCommandPayload {
    command: &'static str,
}

/// U21: inspect an export destination before writing so the UI can offer
/// overwrite / rename-copy instead of silently clobbering existing output.
#[tauri::command]
fn db_check_destination(path: String) -> Result<export::destination::DestinationSnapshot, String> {
    export::destination::inspect_destination(&path)
}

#[derive(Debug)]
struct ManagedPdfPurgeStage {
    original: std::path::PathBuf,
    staged: std::path::PathBuf,
}

/// Stage only a Mereth-owned top-level managed PDF for deletion. Keeping the
/// rename separate from the database delete lets the caller roll it back if a
/// database error occurs, while never touching open-in-place originals.
fn stage_managed_pdf_for_purge(
    app_dir: &Path,
    document: &Document,
) -> Result<Option<ManagedPdfPurgeStage>, String> {
    if document.ownership_mode != "managed_library" {
        return Ok(None);
    }

    // A copy that is already gone leaves only records to delete.
    if matches!(
        fs::symlink_metadata(&document.filepath),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound
    ) {
        return Ok(None);
    }

    let managed_dir = app_dir.join("documents");
    let canonical_dir = fs::canonicalize(&managed_dir)
        .map_err(|error| format!("Managed documents directory is unavailable: {error}"))?;
    let canonical_file = fs::canonicalize(&document.filepath)
        .map_err(|error| format!("Managed PDF is unavailable: {error}"))?;
    if !canonical_file.starts_with(&canonical_dir)
        || canonical_file.parent() != Some(canonical_dir.as_path())
    {
        return Err(
            "Refusing to delete a managed PDF outside Mereth's private documents directory".into(),
        );
    }

    let staged = canonical_dir.join(format!(".purging-{}.pdf", uuid::Uuid::new_v4()));
    fs::rename(&canonical_file, &staged)
        .map_err(|error| format!("Could not stage managed PDF for deletion: {error}"))?;
    Ok(Some(ManagedPdfPurgeStage {
        original: canonical_file,
        staged,
    }))
}

/// In-memory cache entry for single-read open pipeline.
/// `bytes` is wrapped in `Option` so `db_get_pdf_bytes` can consume the bytes
/// via `.take()` without destroying the metadata needed by
/// `db_register_document_version`.
#[allow(dead_code)]
pub struct PdfCacheEntry {
    bytes: Option<Vec<u8>>,
    metadata: import::FileMetadata,
    status: String,
    generation: u64,
}

// The cache only bridges the version check and the immediately-following PDF
// load/registration calls. Keeping a small hard cap prevents abandoned opens
// (for example, rapidly switching documents) from retaining arbitrarily many
// complete PDFs in memory.
const MAX_PDF_CACHE_ENTRIES: usize = 2;

pub struct AppState {
    pub db: Mutex<Option<Database>>,
    pub pdf_cache: Mutex<std::collections::HashMap<String, PdfCacheEntry>>,
    pub pdf_cache_generation: Mutex<u64>,
}

#[tauri::command]
fn db_init(app_handle: tauri::AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;

    let database = Database::new(&app_dir)?;
    export::restore::recover_interrupted_restores(&app_dir, &database)?;
    let mut lock = state.db.lock().unwrap();
    *lock = Some(database);
    Ok(())
}

#[tauri::command]
fn db_get_documents(state: State<'_, AppState>) -> Result<Vec<Document>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_documents()
}

#[tauri::command]
fn db_get_diagnostic_counts(state: State<'_, AppState>) -> Result<DiagnosticCounts, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.diagnostic_counts()
}

#[tauri::command]
fn db_add_document(doc: Document, state: State<'_, AppState>) -> Result<(), String> {
    // Confine the stored filepath to absolute .pdf paths (PRD §15.3 / RK-11): a
    // compromised webview must not seed the library with arbitrary on-disk paths.
    validate_pdf_filepath_basic(&doc.filepath)?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.add_document(doc)
}

#[tauri::command]
fn db_update_document_metadata(doc: Document, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_document_metadata(doc)
}

#[tauri::command]
fn db_toggle_favourite(
    id: String,
    is_favourite: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.toggle_favourite(&id, is_favourite)
}

#[tauri::command]
fn db_toggle_archive(
    id: String,
    is_archived: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.toggle_archive(&id, is_archived)
}

#[tauri::command]
fn db_update_last_opened(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_last_opened(&id)
}

#[tauri::command]
fn db_get_collections(state: State<'_, AppState>) -> Result<Vec<CollectionRecord>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_collections()
}

#[tauri::command]
fn db_add_collection(
    collection: CollectionRecord,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.add_collection(collection)
}

#[tauri::command]
fn db_rename_collection(
    id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.rename_collection(&id, &name)
}

#[tauri::command]
fn db_delete_collection(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.delete_collection(&id)
}

#[tauri::command]
fn db_update_document_filepath(
    id: String,
    new_filepath: String,
    new_hash: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    // Validate and canonicalize the relocated path (PRD §15.3 / RK-11).
    let canonical = validate_pdf_path_for_record(&new_filepath)?;
    let canonical_str = canonical.to_string_lossy().to_string();

    // Recompute the hash from the file itself so a compromised webview cannot
    // poison the dedup table with a fabricated `new_hash`. The webview-supplied
    // hash is only used as a fallback if the file can no longer be read.
    let recomputed = compute_file_metadata(&canonical_str)
        .ok()
        .filter(|m| m.exists)
        .map(|m| m.sha256_hash);
    let final_hash = recomputed.or(new_hash);

    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_document_filepath(&id, &canonical_str, final_hash.as_deref())
}

#[tauri::command]
fn db_remove_document(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.remove_document(&id)
}

#[tauri::command]
fn db_restore_document(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.restore_document(&id)
}

#[tauri::command]
fn db_get_removed_documents(state: State<'_, AppState>) -> Result<Vec<Document>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_removed_documents()
}

#[tauri::command]
fn db_purge_document(
    app_handle: tauri::AppHandle,
    id: String,
    keep_notes: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    purge_document(&app_dir, db, &id, keep_notes)
}

/// Permanently deletes a document's records and, for Mereth-owned copies only,
/// its managed PDF. The file is restored if the database delete fails.
fn purge_document(app_dir: &Path, db: &Database, id: &str, keep_notes: bool) -> Result<(), String> {
    let doc = db.get_document_by_id(id)?.ok_or("Document not found")?;

    let staged = stage_managed_pdf_for_purge(app_dir, &doc)?;

    if let Err(error) = db.delete_document_with_note_policy(id, keep_notes) {
        if let Some(stage) = &staged {
            let _ = fs::rename(&stage.staged, &stage.original);
        }
        return Err(error);
    }
    if let Some(stage) = staged {
        fs::remove_file(stage.staged).map_err(|e| {
            format!("Library data was removed, but cleanup of the private PDF copy failed: {e}")
        })?;
    }
    Ok(())
}

#[tauri::command]
fn db_get_pages_for_version(
    document_id: String,
    version_hash: String,
    state: State<'_, AppState>,
) -> Result<Vec<Page>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_pages_for_version(&document_id, &version_hash)
}

/// Drops page-text cache for exactly one document version so corrupt cache
/// recovery cannot erase another document's indexed text.
#[tauri::command]
fn db_clear_page_cache(
    document_id: String,
    version_hash: String,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.delete_pages_for_version(&document_id, &version_hash)
}

#[tauri::command]
fn db_upsert_page_for_version(
    page: Page,
    version_hash: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.upsert_page_for_version(page, &version_hash)
}

#[tauri::command]
fn db_upsert_pages_for_version(
    pages: Vec<Page>,
    version_hash: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.upsert_pages_for_version(pages, &version_hash)
}

#[tauri::command]
fn db_add_job(job: Job, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.add_job(job)
}

#[tauri::command]
fn db_get_jobs(state: State<'_, AppState>) -> Result<Vec<Job>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_jobs()
}

#[tauri::command]
fn db_update_job(
    id: String,
    status: String,
    error: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_job(&id, &status, error)
}

#[tauri::command]
fn db_get_settings(state: State<'_, AppState>) -> Result<Vec<Setting>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_settings()
}

#[tauri::command]
fn db_save_settings(key: String, value: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_setting(&key, &value)
}

#[tauri::command]
fn cmd_get_initial_launch_route() -> SingleInstanceRoute {
    let args: Vec<String> = std::env::args().collect();
    route_launch_args(&args)
}

#[tauri::command]
fn import_compute_file_metadata(
    app_handle: tauri::AppHandle,
    filepath: String,
) -> Result<FileMetadata, String> {
    // Confine the inspected path to an external .pdf file (PRD §15.3 / RK-11):
    // a compromised webview must not be able to hash or probe arbitrary files.
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let safe_path = ensure_external_pdf_source(&app_dir, &filepath)?;
    compute_file_metadata(&safe_path)
}

#[tauri::command]
fn import_managed_documents_dir(app_handle: tauri::AppHandle) -> Result<String, String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    Ok(app_dir.join("documents").to_string_lossy().into_owned())
}

/// Copies `doc.original_filepath` into the managed library and registers it
/// with `register`, which is only called once the copy exists so that callers
/// need not hold the database lock while copying.
/// Copy and registration are one command so that a failed registration cannot
/// strand a private copy the user has no way to see or remove.
fn add_managed_document(
    app_dir: &Path,
    mut doc: Document,
    register: impl FnOnce(Document) -> Result<(), String>,
) -> Result<Document, String> {
    let source = doc
        .original_filepath
        .as_deref()
        .ok_or("A managed import needs the original file path")?;
    let source = ensure_external_pdf_source(app_dir, source)?;
    let copy = copy_to_managed_documents(app_dir, &source)?;
    doc.filepath = copy.clone();
    doc.original_filepath = Some(source);
    doc.ownership_mode = "managed_library".into();
    if let Err(error) = register(doc.clone()) {
        return Err(match fs::remove_file(&copy) {
            Ok(()) => error,
            Err(cleanup) => format!("{error} (an unused copy remains at {copy}: {cleanup})"),
        });
    }
    Ok(doc)
}

#[tauri::command]
fn import_managed_document(
    app_handle: tauri::AppHandle,
    doc: Document,
    state: State<'_, AppState>,
) -> Result<Document, String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    add_managed_document(&app_dir, doc, |doc| {
        let lock = state.db.lock().unwrap();
        let db = lock.as_ref().ok_or("Database not initialized")?;
        db.add_document(doc)
    })
}

#[tauri::command]
fn db_get_linked_annotation_ids(
    document_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_linked_annotation_ids(&document_id)
}

#[tauri::command]
fn db_reschedule_review_prompt(
    prompt_id: String,
    cloze_index: Option<i64>,
    due_at: String,
    state: State<'_, AppState>,
) -> Result<ReviewSchedule, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.reschedule_review_prompt(&prompt_id, cloze_index.unwrap_or(0), &due_at)
}

#[tauri::command]
fn db_save_reading_session(
    session: ReadingSession,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.save_reading_session(&session)
}

#[tauri::command]
fn db_get_reading_session(
    document_id: String,
    state: State<'_, AppState>,
) -> Result<Option<ReadingSession>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_reading_session(&document_id)
}

// Task 3.1 typed annotation persistence (PRD R2). These are the only routes
// by which the webview reaches the annotations tables — SQL never crosses IPC
// (PRD §15.3). The feature UI (selection popover, area capture, trash) lands
// with tasks 3.4/3.5; the persistence contract is in place and tested here.
#[tauri::command]
fn db_add_annotation(annotation: Annotation, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.add_annotation(&annotation)
}

#[tauri::command]
fn db_get_annotation(id: String, state: State<'_, AppState>) -> Result<Option<Annotation>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_annotation_by_id(&id)
}

#[tauri::command]
fn db_get_annotations_for_document(
    document_id: String,
    include_trashed: bool,
    state: State<'_, AppState>,
) -> Result<Vec<Annotation>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_annotations_for_document(&document_id, include_trashed)
}

#[tauri::command]
fn db_get_all_annotations(
    include_trashed: bool,
    state: State<'_, AppState>,
) -> Result<Vec<Annotation>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_all_annotations(include_trashed)
}

#[tauri::command]
fn db_update_annotation_fields(
    id: String,
    color: String,
    comment: String,
    tags: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_annotation_fields(&id, &color, &comment, &tags)
}

#[tauri::command]
fn db_trash_annotation(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.trash_annotation(&id)
}

#[tauri::command]
fn db_restore_annotation(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.restore_annotation(&id)
}

#[tauri::command]
fn db_purge_annotation(
    app_handle: tauri::AppHandle,
    id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.purge_annotation(&app_dir, &id)
}

#[tauri::command]
fn db_add_annotation_asset(
    app_handle: tauri::AppHandle,
    asset: AnnotationAsset,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.add_annotation_asset(&app_dir, &asset)
}

#[tauri::command]
fn db_get_annotation_assets(
    annotation_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<AnnotationAsset>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_annotation_assets(&annotation_id)
}

#[tauri::command]
fn db_delete_annotation_asset(
    app_handle: tauri::AppHandle,
    id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.delete_annotation_asset(&app_dir, &id)
}

// FR-9.7 atomic area-capture creation (task 3.4): the webview sends the crop
// bytes plus the annotation and asset records in ONE call. The Rust side
// writes the file and inserts both rows, rolling back on any failure so no
// orphaned bitmap or row-without-bitmap can survive. This replaces the former
// three-call sequence (write file → insert annotation → insert asset) whose
// gaps a process termination could leave half-finished, and eliminates the
// caller-supplied-path cleanup command (PRD §15.3: no caller-supplied paths).
#[tauri::command]
fn db_create_area_capture(
    app_handle: tauri::AppHandle,
    annotation: Annotation,
    asset: AnnotationAsset,
    bytes: Vec<u8>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.create_area_capture(&app_dir, &annotation, &asset, &bytes)
}

// Task 3.4 asset file read transport (FR-9.7): the webview reads bytes back
// through the typed asset row. The read resolves the path server-side from the
// row id, so this cannot be used as an arbitrary-file oracle.
#[tauri::command]
fn db_read_evidence_image(
    app_handle: tauri::AppHandle,
    block_id: String,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    let bytes = db.read_evidence_image(&app_dir, &block_id)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn db_read_annotation_asset_file(
    app_handle: tauri::AppHandle,
    asset_id: String,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    let bytes = db.read_asset_file(&app_dir, &asset_id)?;
    Ok(tauri::ipc::Response::new(bytes))
}

// Task 3.3 document fingerprinting and version handling (FR-7.3, RK-2). The
// open-time flow is: check_document_version_state → (on "changed") offer
// re-anchoring → register_document_version + update_version_geometry once the
// user decides → reanchor_annotation_to_version for quote-matched annotations.
// Fingerprints and page counts are always recomputed server-side from the file.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct SearchPageResult {
    pub page_number: i32,
    pub text_content: String,
}

#[tauri::command]
fn db_search_document_text(
    document_id: String,
    version_hash: String,
    query: String,
    state: State<'_, AppState>,
) -> Result<Vec<SearchPageResult>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    let raw = db.search_document_text(&document_id, &version_hash, &query)?;
    Ok(raw
        .into_iter()
        .map(|(page_number, text_content)| SearchPageResult {
            page_number,
            text_content,
        })
        .collect())
}

#[tauri::command]
fn db_get_cached_page_numbers_for_version(
    document_id: String,
    version_hash: String,
    state: State<'_, AppState>,
) -> Result<Vec<i32>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_cached_page_numbers_for_version(&document_id, &version_hash)
}

// Task 3.3 document fingerprinting and version handling (FR-7.3, RK-2). The
// open-time flow is: check_document_version_state → (on "changed") offer
// re-anchoring → register_document_version + update_version_geometry once the
// user decides → reanchor_annotation_to_version for quote-matched annotations.
// Fingerprints and page counts are always recomputed server-side from the file.
//
// Single-Read Open Pipeline: reads bytes once into memory cache, re-used by db_get_pdf_bytes.
#[tauri::command]
fn db_check_document_version_state(
    document_id: String,
    open_generation: u64,
    state: State<'_, AppState>,
) -> Result<VersionCheckResult, String> {
    {
        let mut latest = state.pdf_cache_generation.lock().unwrap();
        if open_generation > *latest {
            *latest = open_generation;
            state.pdf_cache.lock().unwrap().clear();
        }
    }
    let (doc, current) = {
        let lock = state.db.lock().unwrap();
        let db = lock.as_ref().ok_or("Database not initialized")?;
        let doc = db
            .get_document_by_id(&document_id)?
            .ok_or_else(|| format!("Document not found: {document_id}"))?;
        let current = db.get_current_version(&document_id)?;
        (doc, current)
    };

    let p = Path::new(&doc.filepath);
    if !p.exists() {
        if *state.pdf_cache_generation.lock().unwrap() == open_generation {
            state.pdf_cache.lock().unwrap().remove(&document_id);
        }
        return Ok(VersionCheckResult {
            status: "missing".into(),
            document_sha256_hash: doc.sha256_hash,
            file_sha256_hash: None,
            current_version_id: current.as_ref().map(|v| v.id.clone()),
            current_version_number: current.as_ref().map(|v| v.version_number).unwrap_or(0),
            file_page_count: 0,
        });
    }

    // A retry for the same document must never expose bytes left by an older
    // version check if the fresh read fails partway through.
    if *state.pdf_cache_generation.lock().unwrap() == open_generation {
        state.pdf_cache.lock().unwrap().remove(&document_id);
    }

    // Read bytes once from disk and cache in state.pdf_cache for db_get_pdf_bytes / db_register_document_version
    let bytes = std::fs::read(p).map_err(|e| format!("Failed to read file: {e}"))?;
    let metadata = import::compute_metadata_from_bytes(&doc.filepath, &bytes);

    let check_result = match &current {
        None => VersionCheckResult {
            status: "unregistered".into(),
            document_sha256_hash: doc.sha256_hash,
            file_sha256_hash: Some(metadata.sha256_hash.clone()),
            current_version_id: None,
            current_version_number: 0,
            file_page_count: metadata.page_count as i64,
        },
        Some(curr) => {
            let status = if curr.sha256_hash == metadata.sha256_hash {
                "unchanged".to_string()
            } else {
                "changed".to_string()
            };
            VersionCheckResult {
                status,
                document_sha256_hash: doc.sha256_hash,
                file_sha256_hash: Some(metadata.sha256_hash.clone()),
                current_version_id: Some(curr.id.clone()),
                current_version_number: curr.version_number,
                file_page_count: metadata.page_count as i64,
            }
        }
    };

    {
        let latest = *state.pdf_cache_generation.lock().unwrap();
        if open_generation != latest {
            return Ok(check_result);
        }
        let mut cache = state.pdf_cache.lock().unwrap();
        cache.clear();
        cache.insert(
            document_id.clone(),
            PdfCacheEntry {
                bytes: Some(bytes),
                metadata,
                status: check_result.status.clone(),
                generation: open_generation,
            },
        );
        debug_assert!(cache.len() <= MAX_PDF_CACHE_ENTRIES);
    }

    Ok(check_result)
}

#[tauri::command]
fn db_register_document_version(
    document_id: String,
    open_generation: u64,
    state: State<'_, AppState>,
) -> Result<DocumentVersion, String> {
    let (cached_metadata, filepath, current) = {
        let cache = state.pdf_cache.lock().unwrap();
        let cached = cache
            .get(&document_id)
            .filter(|entry| entry.generation == open_generation)
            .map(|entry| entry.metadata.clone());
        drop(cache);

        let lock = state.db.lock().unwrap();
        let db = lock.as_ref().ok_or("Database not initialized")?;
        let doc = db
            .get_document_by_id(&document_id)?
            .ok_or_else(|| format!("Document not found: {document_id}"))?;
        let current = db.get_current_version(&document_id)?;
        (cached, doc.filepath, current)
    };

    let metadata = match cached_metadata {
        Some(m) => m,
        None => compute_file_metadata(&filepath).map_err(|e| e.to_string())?,
    };

    let result = (|| {
        let lock = state.db.lock().unwrap();
        let db = lock.as_ref().ok_or("Database not initialized")?;
        db.register_document_version_with_metadata(&document_id, &metadata, current)
    })();

    // Both bytes and metadata have been consumed; free the cache entry.
    let mut cache = state.pdf_cache.lock().unwrap();
    if cache
        .get(&document_id)
        .is_some_and(|entry| entry.generation == open_generation)
    {
        cache.remove(&document_id);
    }

    result
}

#[tauri::command]
fn db_update_version_geometry(
    version_id: String,
    geometry: Vec<PageGeometry>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_version_geometry(&version_id, &geometry)
}

#[tauri::command]
fn db_get_document_versions(
    document_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<DocumentVersion>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_document_versions(&document_id)
}

#[tauri::command]
fn db_reanchor_annotation_to_version(
    annotation_id: String,
    new_version_id: String,
    new_checksum: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.reanchor_annotation_to_version(&annotation_id, &new_version_id, &new_checksum)
}

#[tauri::command]
fn verify_document_file_exists(
    document_id: String,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    // Resolve the filepath server-side from the document id rather than accepting
    // a caller-supplied path (PRD §15.3 / RK-11): this cannot be used as an
    // arbitrary filesystem-existence oracle.
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    let doc = db
        .get_document_by_id(&document_id)?
        .ok_or("Document not found")?;
    Ok(Path::new(&doc.filepath).exists())
}

#[tauri::command]
fn db_get_pdf_bytes(
    document_id: String,
    open_generation: u64,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    // 1. Check in-memory single-read cache: take bytes but keep metadata for
    //    db_register_document_version which may run later.
    {
        let mut cache = state.pdf_cache.lock().unwrap();
        let cached = cache.get_mut(&document_id).and_then(|entry| {
            if entry.generation != open_generation {
                return None;
            }
            entry
                .bytes
                .take()
                .map(|bytes| (bytes, entry.status == "unchanged"))
        });
        if let Some((bytes, unchanged)) = cached {
            // An unchanged version never needs registration metadata, so
            // discard the complete bridge entry as soon as the PDF loader
            // consumes its bytes. Changed/unregistered versions retain only
            // their small metadata until registration resolves the flow.
            if unchanged {
                cache.remove(&document_id);
            }
            return Ok(tauri::ipc::Response::new(bytes));
        }
    }

    // 2. Fallback to disk read if not in cache
    let filepath = {
        let lock = state.db.lock().unwrap();
        let db = lock.as_ref().ok_or("Database not initialized")?;
        let doc = db
            .get_document_by_id(&document_id)?
            .ok_or("Document not found")?;
        doc.filepath
    };
    let p = Path::new(&filepath);
    if !p.exists() {
        return Err(format!("File not found: {}", filepath));
    }
    // Returned as a raw binary IPC payload (application/octet-stream), which the
    // webview receives as an ArrayBuffer. Returning Vec<u8> directly would take
    // the JSON path and serialize every byte as a number — several times the
    // file size in JSON text and the dominant cost of opening a large PDF.
    let bytes = std::fs::read(p).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn db_add_note(note: Note, state: State<'_, AppState>) -> Result<Note, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.add_note(&note)
}

#[tauri::command]
fn db_create_quick_note(
    note: Note,
    anchor: NoteSourceAnchor,
    state: State<'_, AppState>,
) -> Result<QuickNoteTransactionResult, String> {
    let lock = state.db.lock().unwrap();
    lock.as_ref()
        .ok_or("Database not initialized")?
        .create_quick_note(&note, &anchor)
}

#[tauri::command]
fn db_list_note_source_anchors(
    document_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<NoteSourceAnchor>, String> {
    let lock = state.db.lock().unwrap();
    lock.as_ref()
        .ok_or("Database not initialized")?
        .list_note_source_anchors(&document_id)
}

#[tauri::command]
fn db_get_note(id: String, state: State<'_, AppState>) -> Result<Option<Note>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_note(&id)
}

#[tauri::command]
fn db_list_notes(
    include_trash: Option<bool>,
    note_type: Option<String>,
    document_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<Note>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.list_notes(
        include_trash.unwrap_or(false),
        note_type.as_deref(),
        document_id.as_deref(),
    )
}

#[tauri::command]
fn db_update_note(
    id: String,
    title: String,
    body_markdown: String,
    create_revision: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Note, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_note(&id, &title, &body_markdown, create_revision.unwrap_or(true))
}

#[tauri::command]
fn db_trash_note(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.trash_note(&id)
}

#[tauri::command]
fn db_restore_note(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.restore_note(&id)
}

#[tauri::command]
fn db_purge_note(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.purge_note(&id)
}

#[tauri::command]
fn db_get_note_revisions(
    note_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<NoteRevision>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_note_revisions(&note_id)
}

#[tauri::command]
fn db_restore_note_revision(
    note_id: String,
    revision_number: i64,
    state: State<'_, AppState>,
) -> Result<Note, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.restore_note_revision(&note_id, revision_number)
}

#[tauri::command]
fn db_promote_scratch_note(
    id: String,
    target_type: String,
    document_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Note, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.promote_scratch_note(&id, &target_type, document_id.as_deref())
}

#[tauri::command]
fn db_add_evidence_block(
    block: EvidenceBlock,
    state: State<'_, AppState>,
) -> Result<EvidenceBlock, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.add_evidence_block(&block)
}

#[tauri::command]
fn db_capture_annotation_to_source_note(
    block: EvidenceBlock,
    note_body: Option<String>,
    state: State<'_, AppState>,
) -> Result<CaptureToSourceNoteResult, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.capture_annotation_to_source_note(&block, note_body.as_deref())
}

#[tauri::command]
fn db_get_note_evidence_blocks(
    note_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<EvidenceBlock>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_note_evidence_blocks(&note_id)
}

#[tauri::command]
fn db_update_evidence_block_order(
    note_id: String,
    block_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_evidence_block_order(&note_id, &block_ids)
}

#[tauri::command]
fn db_update_evidence_block_comment(
    id: String,
    user_comment: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_evidence_block_comment(&id, &user_comment)
}

#[tauri::command]
fn db_delete_evidence_block(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.delete_evidence_block(&id)
}

#[tauri::command]
fn db_add_note_link(link: NoteLink, state: State<'_, AppState>) -> Result<NoteLink, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.add_note_link(&link)
}

#[tauri::command]
fn db_get_forward_links(
    note_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<NoteLink>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_forward_links(&note_id)
}

#[tauri::command]
fn db_get_note_backlinks(
    target_note_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<BacklinkRecord>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_note_backlinks(&target_note_id)
}

#[tauri::command]
fn db_sync_note_links(
    note_id: String,
    target_note_ids: Vec<String>,
    target_doc_ids: Vec<String>,
    target_ann_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.sync_note_links(&note_id, &target_note_ids, &target_doc_ids, &target_ann_ids)
}

#[tauri::command]
fn db_delete_note_link(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.delete_note_link(&id)
}

#[tauri::command]
fn db_search_notes(
    query: String,
    note_type: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<NoteSearchResult>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.search_notes(&query, note_type.as_deref())
}

#[tauri::command]
fn db_split_note_transaction(
    original_id: String,
    original_title: String,
    original_body: String,
    new_note: Note,
    link: NoteLink,
    state: State<'_, AppState>,
) -> Result<SplitNoteTransactionResult, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.split_note_transaction(
        &original_id,
        &original_title,
        &original_body,
        &new_note,
        &link,
    )
}

#[tauri::command]
fn db_create_review_prompt(
    prompt: ReviewPrompt,
    state: State<'_, AppState>,
) -> Result<ReviewPrompt, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.create_review_prompt(&prompt)
}

#[tauri::command]
fn db_get_review_prompt(
    id: String,
    state: State<'_, AppState>,
) -> Result<Option<ReviewPrompt>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_review_prompt(&id)
}

#[tauri::command]
fn db_list_review_prompts(
    status_filter: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ReviewPrompt>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.list_review_prompts(status_filter.as_deref())
}

#[tauri::command]
fn db_list_prompts_for_source(
    annotation_id: Option<String>,
    note_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<ReviewPrompt>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.list_prompts_for_source(annotation_id.as_deref(), note_id.as_deref())
}

#[tauri::command]
fn db_update_review_prompt(
    prompt: ReviewPrompt,
    state: State<'_, AppState>,
) -> Result<ReviewPrompt, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.update_review_prompt(&prompt)
}

#[tauri::command]
fn db_adopt_review_prompt(id: String, state: State<'_, AppState>) -> Result<ReviewPrompt, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.adopt_review_prompt(&id)
}

#[tauri::command]
fn db_retire_review_prompt(id: String, state: State<'_, AppState>) -> Result<ReviewPrompt, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.retire_review_prompt(&id)
}

#[tauri::command]
fn db_delete_review_prompt(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.delete_review_prompt(&id)
}

#[tauri::command]
fn db_get_due_review_prompts(
    limit: i64,
    state: State<'_, AppState>,
) -> Result<Vec<DueReviewPrompt>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_due_review_prompts(limit)
}

#[tauri::command]
fn db_record_review_event(
    event: ReviewEvent,
    schedule: ReviewSchedule,
    state: State<'_, AppState>,
) -> Result<ReviewSchedule, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.record_review_event(&event, &schedule)
}

#[tauri::command]
fn db_undo_review_event(
    event_id: String,
    prompt_id: String,
    cloze_index: Option<i64>,
    previous_schedule: Option<ReviewSchedule>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.undo_review_event(
        &event_id,
        &prompt_id,
        cloze_index.unwrap_or(0),
        previous_schedule.as_ref(),
    )
}

#[tauri::command]
fn db_get_review_schedule(
    prompt_id: String,
    cloze_index: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Option<ReviewSchedule>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_review_schedule(&prompt_id, cloze_index.unwrap_or(0))
}

#[tauri::command]
fn db_get_review_history(
    prompt_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<ReviewEvent>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_review_history(&prompt_id)
}

#[tauri::command]
fn db_get_daily_review_usage(
    start: String,
    end: String,
    state: State<'_, AppState>,
) -> Result<DailyReviewUsage, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_daily_review_usage(&start, &end)
}

#[tauri::command]
fn db_get_recent_review_events(
    limit: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Vec<RecentReviewEvent>, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_recent_review_events(limit.unwrap_or(50))
}

#[tauri::command]
fn db_get_review_queue_stats(state: State<'_, AppState>) -> Result<ReviewQueueStats, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    db.get_review_queue_stats()
}

/// Set by `cmd_cancel_export`; only one export runs at a time.
#[derive(Default)]
struct ExportCancel(std::sync::atomic::AtomicBool);

#[tauri::command]
fn cmd_cancel_export(cancel: State<'_, ExportCancel>) {
    cancel.0.store(true, std::sync::atomic::Ordering::SeqCst);
}

/// A handle that shares the connection, so that an export does not hold the
/// app-wide lock and stall commands (including cancel) while it writes.
fn export_database(state: &State<'_, AppState>) -> Result<Database, String> {
    let lock = state.db.lock().unwrap();
    lock.as_ref()
        .cloned()
        .ok_or_else(|| "Database not initialized".to_string())
}

fn with_export_control<T>(
    app_handle: &tauri::AppHandle,
    cancel: &ExportCancel,
    export: impl FnOnce(&export::destination::ExportControl) -> Result<T, String>,
) -> Result<T, String> {
    cancel.0.store(false, std::sync::atomic::Ordering::SeqCst);
    export(&export::destination::ExportControl {
        cancelled: &cancel.0,
        progress: &|done, total| {
            let _ = app_handle.emit(
                "export-progress",
                serde_json::json!({ "done": done, "total": total }),
            );
        },
    })
}

#[tauri::command(async)]
fn db_export_markdown_package(
    app_handle: tauri::AppHandle,
    destination_dir: String,
    approved_fingerprint: Option<String>,
    selection: Option<export::markdown::ExportSelection>,
    state: State<'_, AppState>,
    cancel: State<'_, ExportCancel>,
) -> Result<export::markdown::MarkdownPackageManifest, String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let db = export_database(&state)?;
    with_export_control(&app_handle, &cancel, |control| {
        export::markdown::export_markdown_selection_with(
            &db,
            &app_dir,
            &destination_dir,
            approved_fingerprint.as_deref(),
            &selection.unwrap_or_default(),
            control,
        )
    })
}

#[tauri::command]
fn db_read_pdf_for_export(
    document_id: String,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    export::annotated_pdf::read_source_pdf(db, &document_id).map(tauri::ipc::Response::new)
}

/// Takes a raw body so that the PDF is not serialised as a JSON number array.
#[tauri::command]
fn db_write_annotated_pdf(
    app_handle: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("Invalid annotated PDF request".into());
    };
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    export::annotated_pdf::write_annotated_copy(db, &app_dir, body)
}

#[tauri::command(async)]
fn db_create_json_backup(
    app_handle: tauri::AppHandle,
    destination_file: Option<String>,
    approved_fingerprint: Option<String>,
    state: State<'_, AppState>,
    cancel: State<'_, ExportCancel>,
) -> Result<export::backup::JsonBackupArchive, String> {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    let db = export_database(&state)?;
    with_export_control(&app_handle, &cancel, |control| {
        export::backup::create_json_backup_with(
            &db,
            &app_dir,
            destination_file.as_deref(),
            approved_fingerprint.as_deref(),
            control,
        )
    })
}

#[tauri::command(async)]
fn db_export_review_csv(
    app_handle: tauri::AppHandle,
    destination_file: String,
    delimiter: Option<String>,
    approved_fingerprint: Option<String>,
    state: State<'_, AppState>,
    cancel: State<'_, ExportCancel>,
) -> Result<usize, String> {
    let db = export_database(&state)?;
    with_export_control(&app_handle, &cancel, |control| {
        export::review_csv::export_review_csv_with(
            &db,
            &destination_file,
            delimiter.as_deref(),
            approved_fingerprint.as_deref(),
            control,
        )
    })
}

#[tauri::command]
fn db_restore_from_backup(
    app_handle: tauri::AppHandle,
    backup_json: String,
    state: State<'_, AppState>,
) -> Result<export::restore::RestoreResult, String> {
    let lock = state.db.lock().unwrap();
    let db = lock.as_ref().ok_or("Database not initialized")?;
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    export::restore::restore_from_backup(db, &app_dir, &backup_json)
}

#[tauri::command]
fn cmd_open_external_url(url: String) -> Result<(), String> {
    security::open_external_url(&url)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // OQ-18 (single-instance window): enforce one application instance and route
    // launch arguments — "Open with", a mereth:// link or a second invocation —
    // to the existing window on the `launch-route` event. It must be the first
    // plugin registered. Links are routed from `argv` here and in
    // `cmd_get_initial_launch_route`, so the plugin's `deep-link` feature and
    // events are not used: they would deliver each link a second time.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let route = route_launch_args_from(&argv, std::path::Path::new(&cwd));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                let _ = window.emit("launch-route", route.clone());
            }
        }));
    }

    builder = builder
        // Its configured schemes are what the NSIS installer registers. The
        // webview is granted none of its commands.
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            db: Mutex::new(None),
            pdf_cache: Mutex::new(std::collections::HashMap::new()),
            pdf_cache_generation: Mutex::new(0),
        })
        .manage(ExportCancel::default())
        .invoke_handler(tauri::generate_handler![
            db_init,
            db_check_destination,
            db_get_documents,
            db_get_diagnostic_counts,
            db_add_document,
            db_update_document_metadata,
            db_toggle_favourite,
            db_toggle_archive,
            db_update_last_opened,
            db_get_collections,
            db_add_collection,
            db_rename_collection,
            db_delete_collection,
            db_update_document_filepath,
            db_remove_document,
            db_restore_document,
            db_get_removed_documents,
            db_purge_document,
            db_get_pages_for_version,
            db_clear_page_cache,
            db_upsert_page_for_version,
            db_upsert_pages_for_version,
            db_add_job,
            db_get_jobs,
            db_update_job,
            db_get_settings,
            db_save_settings,
            db_save_reading_session,
            db_get_reading_session,
            db_add_annotation,
            db_get_annotation,
            db_get_annotations_for_document,
            db_get_all_annotations,
            db_update_annotation_fields,
            db_trash_annotation,
            db_restore_annotation,
            db_purge_annotation,
            db_add_annotation_asset,
            db_get_annotation_assets,
            db_delete_annotation_asset,
            db_create_area_capture,
            db_read_annotation_asset_file,
            db_read_evidence_image,
            db_check_document_version_state,
            db_register_document_version,
            db_update_version_geometry,
            db_get_document_versions,
            db_reanchor_annotation_to_version,
            db_add_note,
            db_create_quick_note,
            db_list_note_source_anchors,
            db_get_note,
            db_list_notes,
            db_update_note,
            db_trash_note,
            db_restore_note,
            db_purge_note,
            db_get_note_revisions,
            db_restore_note_revision,
            db_promote_scratch_note,
            db_add_evidence_block,
            db_capture_annotation_to_source_note,
            db_get_note_evidence_blocks,
            db_update_evidence_block_order,
            db_update_evidence_block_comment,
            db_delete_evidence_block,
            db_get_linked_annotation_ids,
            db_add_note_link,
            db_get_forward_links,
            db_get_note_backlinks,
            db_sync_note_links,
            db_delete_note_link,
            db_search_notes,
            db_split_note_transaction,
            db_create_review_prompt,
            db_get_review_prompt,
            db_list_review_prompts,
            db_list_prompts_for_source,
            db_update_review_prompt,
            db_adopt_review_prompt,
            db_retire_review_prompt,
            db_delete_review_prompt,
            db_get_due_review_prompts,
            db_record_review_event,
            db_undo_review_event,
            db_reschedule_review_prompt,
            db_get_review_schedule,
            db_get_review_history,
            db_get_recent_review_events,
            db_get_daily_review_usage,
            db_get_review_queue_stats,
            db_export_markdown_package,
            db_read_pdf_for_export,
            db_write_annotated_pdf,
            db_create_json_backup,
            cmd_cancel_export,
            db_export_review_csv,
            db_restore_from_backup,
            cmd_get_initial_launch_route,
            import_compute_file_metadata,
            import_managed_documents_dir,
            import_managed_document,
            verify_document_file_exists,
            db_get_pdf_bytes,
            db_search_document_text,
            db_get_cached_page_numbers_for_version,
            cmd_open_external_url,
            #[cfg(debug_assertions)]
            perf::perf_rss_snapshot,
            #[cfg(debug_assertions)]
            perf::perf_write_report,
        ])
        .menu(|app| {
            use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
            let open = MenuItem::with_id(app, "open_pdf", "Open PDF…", true, Some("Ctrl+O"))?;
            let import =
                MenuItem::with_id(app, "import_pdf_copy", "Import a Copy…", true, None::<&str>)?;
            let close =
                MenuItem::with_id(app, "close_document", "Close PDF", true, Some("Ctrl+W"))?;
            let separator = PredefinedMenuItem::separator(app)?;
            let exit =
                MenuItem::with_id(app, "exit_mereth", "Exit Mereth Reader", true, None::<&str>)?;
            let file = Submenu::with_items(
                app,
                "File",
                true,
                &[&open, &import, &close, &separator, &exit],
            )?;
            Menu::with_items(app, &[&file])
        })
        .on_menu_event(|app, event| {
            let command = event.id().0.as_str();
            if command == "exit_mereth" {
                app.exit(0);
            } else if matches!(command, "open_pdf" | "import_pdf_copy" | "close_document") {
                let _ = app.emit(
                    "app-menu-command",
                    AppMenuCommandPayload {
                        command: match command {
                            "open_pdf" => "open_pdf",
                            "import_pdf_copy" => "import_pdf_copy",
                            _ => "close_document",
                        },
                    },
                );
            }
        });

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn document_with_path(filepath: String, ownership_mode: &str) -> Document {
        Document {
            id: "document-id".into(),
            title: "Document".into(),
            filepath,
            sha256_hash: "a".repeat(64),
            page_count: 1,
            created_at: "2026-08-29T00:00:00Z".into(),
            updated_at: "2026-08-29T00:00:00Z".into(),
            provenance: "source_extracted".into(),
            author: None,
            subject: None,
            keywords: None,
            creation_date: None,
            doi: None,
            isbn: None,
            is_favourite: false,
            is_archived: false,
            last_opened_at: None,
            tags: vec![],
            collections: vec![],
            ownership_mode: ownership_mode.into(),
            original_filepath: None,
            removed_at: None,
        }
    }

    #[test]
    fn managed_pdf_purge_staging_respects_ownership_and_confinement() {
        let app_dir = tempdir().unwrap();
        let documents = app_dir.path().join("documents");
        fs::create_dir_all(&documents).unwrap();
        let managed = documents.join("owned.pdf");
        fs::write(&managed, b"%PDF-1.4").unwrap();

        let managed_document =
            document_with_path(managed.to_string_lossy().into_owned(), "managed_library");
        let staged = stage_managed_pdf_for_purge(app_dir.path(), &managed_document)
            .unwrap()
            .expect("managed documents must be staged");
        assert!(!staged.original.exists());
        assert!(staged.staged.exists());
        fs::rename(&staged.staged, &staged.original).unwrap();

        let external_dir = tempdir().unwrap();
        let external = external_dir.path().join("external.pdf");
        fs::write(&external, b"%PDF-1.4").unwrap();
        let open_in_place =
            document_with_path(external.to_string_lossy().into_owned(), "open_in_place");
        assert!(stage_managed_pdf_for_purge(app_dir.path(), &open_in_place)
            .unwrap()
            .is_none());
        assert!(external.exists());

        let nested = documents.join("nested").join("forged.pdf");
        fs::create_dir_all(nested.parent().unwrap()).unwrap();
        fs::write(&nested, b"%PDF-1.4").unwrap();
        let forged = document_with_path(nested.to_string_lossy().into_owned(), "managed_library");
        assert!(stage_managed_pdf_for_purge(app_dir.path(), &forged).is_err());
        assert!(nested.exists());
    }

    #[test]
    fn unreadable_database_is_reported_and_left_untouched() {
        // `db_init` hands this error to the UI; it must be an `Err`, not a
        // panic, and must leave the file as it was for recovery.
        let app_dir = tempdir().unwrap();
        let db_dir = app_dir.path().join("db");
        fs::create_dir_all(&db_dir).unwrap();
        let db_path = db_dir.join("mereth_reader.db");
        let damaged = [b'x'; 4096];
        fs::write(&db_path, damaged).unwrap();

        assert!(Database::new(app_dir.path()).is_err());
        assert_eq!(fs::read(&db_path).unwrap(), damaged);
    }

    #[test]
    fn managed_import_removes_its_copy_when_registration_fails() {
        let app_dir = tempdir().unwrap();
        let source_dir = tempdir().unwrap();
        let source = source_dir.path().join("paper ü.pdf");
        fs::write(&source, b"%PDF-1.4").unwrap();
        let db = Database::new(app_dir.path()).unwrap();
        let mut doc = document_with_path(String::new(), "managed_library");
        doc.original_filepath = Some(source.to_string_lossy().into_owned());

        let register = |doc| db.add_document(doc);
        let saved = add_managed_document(app_dir.path(), doc.clone(), register).unwrap();
        assert!(Path::new(&saved.filepath).exists());
        assert_eq!(db.get_documents().unwrap()[0].filepath, saved.filepath);

        // Reusing the ID makes the insert fail after the second copy is made.
        assert!(add_managed_document(app_dir.path(), doc.clone(), register).is_err());
        // An uninitialised database must not strand the copy either.
        let unavailable = add_managed_document(app_dir.path(), doc, |copied| {
            assert!(Path::new(&copied.filepath).exists());
            Err("Database not initialized".into())
        });
        assert_eq!(unavailable.unwrap_err(), "Database not initialized");
        let copies = fs::read_dir(app_dir.path().join("documents")).unwrap();
        assert_eq!(copies.count(), 1);
        assert!(source.exists());
    }
}
