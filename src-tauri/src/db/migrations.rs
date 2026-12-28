use rusqlite::backup::{Backup, StepResult};
use rusqlite::{params, Connection, OpenFlags, Result};
use std::fs;
use std::path::Path;
use thiserror::Error;

use super::provenance::{
    ADOPTION_CONSISTENCY_CHECK, ORIGINAL_PROVENANCE_SET_CHECK, TEXT_BEARING_FEATURE_TABLES,
};

#[derive(Error, Debug)]
pub enum MigrationError {
    #[error("Database error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("IO error during database backup: {0}")]
    Io(#[from] std::io::Error),
    #[error("Could not back up the database before upgrading: {0}")]
    Backup(String),
    #[error("Migration failed: {0}")]
    Custom(String),
    #[error(
        "This library was saved by a newer version of Mereth Reader (database version {found}; \
         this version reads up to {supported}). Install the latest version to open it. \
         Nothing was changed."
    )]
    NewerSchema { found: i32, supported: i32 },
}

/// The highest migration version this engine knows how to apply.
const LATEST_MIGRATION_VERSION: i32 = 18;

/// Fails if the database was migrated by a later app version.
fn refuse_newer_schema(conn: &Connection) -> Result<(), MigrationError> {
    // No metadata table means there is nothing newer to protect. Any other
    // read failure resurfaces from the statements that follow.
    let found: i32 = conn
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM migration_metadata",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);
    if found > LATEST_MIGRATION_VERSION {
        return Err(MigrationError::NewerSchema {
            found,
            supported: LATEST_MIGRATION_VERSION,
        });
    }
    Ok(())
}

/// Checks an existing database file over a read-only connection, so that a
/// refused one is not even checkpointed. A file that cannot be read this way is
/// left for the normal open to report.
pub(crate) fn check_schema_is_supported(db_path: &Path) -> Result<(), MigrationError> {
    match Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(conn) => refuse_newer_schema(&conn),
        Err(_) => Ok(()),
    }
}

/// Runs forward-only migrations.
///
/// `db_dir` is the directory that contains (or will contain) `mereth_reader.db`.
/// Per the PRD §15.4 data layout this is `app-data/db/`; the caller is
/// responsible for creating it and for relocating a legacy database from
/// `app-data/mereth_reader.db` before opening (task 3.1).
///
/// `db_existed` must be true only when the database file already existed on
/// disk before the caller opened the connection. A backup of the pre-migration
/// database is taken **only** when a migration is actually about to run against
/// an existing database — never on a plain re-open and never for a brand-new
/// database. It is named after the schema version being upgraded from (see
/// `back_up_before_upgrade`); if it cannot be written, nothing is migrated.
pub fn run_migrations(
    conn: &mut Connection,
    db_dir: &Path,
    db_existed: bool,
) -> Result<(), MigrationError> {
    run_migrations_up_to(conn, db_dir, db_existed, LATEST_MIGRATION_VERSION)
}

/// PRD §17.3: writes `mereth_reader.db.pre-upgrade-v{version}.bak`.
///
/// SQLite's online backup API reads through the connection, so pages still in
/// the `-wal` file are included. The copy is built under a temporary name and
/// renamed only once complete, so a failure never damages an earlier backup.
fn back_up_before_upgrade(
    conn: &Connection,
    db_dir: &Path,
    version: i32,
) -> Result<(), MigrationError> {
    let fail = |e: String| MigrationError::Backup(e);
    let temp = tempfile::Builder::new()
        .prefix("mereth_reader.db.backup-")
        .tempfile_in(db_dir)
        .map_err(|e| fail(e.to_string()))?
        // Close the handle: Windows cannot rename a file that is held open here.
        .into_temp_path();
    {
        let mut destination = Connection::open(&temp).map_err(|e| fail(e.to_string()))?;
        let backup = Backup::new(conn, &mut destination).map_err(|e| fail(e.to_string()))?;
        match backup.step(-1).map_err(|e| fail(e.to_string()))? {
            StepResult::Done => {}
            other => return Err(fail(format!("the copy did not finish ({other:?})"))),
        }
    }
    temp.persist(db_dir.join(format!("mereth_reader.db.pre-upgrade-v{version}.bak")))
        .map_err(|e| fail(e.to_string()))
}

/// Applies pending migrations up to and including `target`. Only tests pass a
/// target below the latest version, to build a genuine older-schema database.
pub(crate) fn run_migrations_up_to(
    conn: &mut Connection,
    db_dir: &Path,
    db_existed: bool,
    target: i32,
) -> Result<(), MigrationError> {
    refuse_newer_schema(conn)?;

    // Step 1: Set WAL mode. `PRAGMA journal_mode = WAL` returns a row (the new
    // mode), so read it via query_row. execute/pragma_update/execute_batch all
    // reject the returned row with "Execute returned results". In-memory
    // databases report "memory" (WAL is unsupported there); file databases report
    // "wal". Either way the pragma is applied without error.
    let _journal_mode: String = conn.query_row("PRAGMA journal_mode = WAL", [], |r| r.get(0))?;

    // Enable foreign-key enforcement so the schema's ON DELETE CASCADE rules are
    // honored. SQLite leaves this OFF by default; without it the FK + CASCADE
    // declarations are inert. Must be set outside a transaction (done here, before
    // any migration transaction opens). Unlike journal_mode this pragma returns
    // no rows, so `execute` is safe here.
    conn.execute("PRAGMA foreign_keys = ON", [])?;

    // Ensure the database directory exists.
    fs::create_dir_all(db_dir)?;

    // Step 2: Initialize migration metadata table
    conn.execute(
        "CREATE TABLE IF NOT EXISTS migration_metadata (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version INTEGER NOT NULL UNIQUE,
      applied_at TEXT NOT NULL,
      checksum TEXT NOT NULL
    );",
        [],
    )?;

    // Step 3: Determine the current applied version
    let current_version: i32 = conn
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM migration_metadata",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);

    // Step 4: Apply pending migrations, backing up first only if needed
    if current_version < LATEST_MIGRATION_VERSION {
        // Back up ONLY when migrating an existing database.
        if db_existed {
            back_up_before_upgrade(conn, db_dir, current_version)?;
        }

        if current_version < 1 && target >= 1 {
            let tx = conn.transaction()?;

            tx.execute(
                "CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        filepath TEXT NOT NULL,
        sha256_hash TEXT NOT NULL,
        page_count INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        provenance TEXT NOT NULL CHECK(provenance IN (
          'source_extracted', 'source_ocr', 'user_authored',
          'ai_draft', 'user_adopted_ai', 'deterministic_transform'
        ))
      );",
                [],
            )?;

            tx.execute(
                "CREATE TABLE document_versions (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        sha256_hash TEXT NOT NULL,
        page_count INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        provenance TEXT NOT NULL CHECK(provenance IN (
          'source_extracted', 'source_ocr', 'user_authored',
          'ai_draft', 'user_adopted_ai', 'deterministic_transform'
        ))
      );",
                [],
            )?;

            tx.execute(
                "CREATE TABLE pages (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        page_number INTEGER NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        text_content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        provenance TEXT NOT NULL CHECK(provenance IN (
          'source_extracted', 'source_ocr', 'user_authored',
          'ai_draft', 'user_adopted_ai', 'deterministic_transform'
        ))
      );",
                [],
            )?;

            tx.execute(
                "CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        job_type TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );",
                [],
            )?;

            tx.execute(
                "CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );",
                [],
            )?;

            // FTS5 index table for full-text search across document pages
            tx.execute(
                "CREATE VIRTUAL TABLE fts_document_text USING fts5(
        document_id UNINDEXED,
        page_number UNINDEXED,
        text_content,
        provenance UNINDEXED
      );",
                [],
            )?;

            // Record migration 1 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (1, datetime('now'), 'migration_1_init_v1');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 2 && target >= 2 {
            let tx = conn.transaction()?;

            // Extend documents table with metadata fields, favourites, archive, tags, collections
            tx.execute("ALTER TABLE documents ADD COLUMN author TEXT;", [])?;
            tx.execute("ALTER TABLE documents ADD COLUMN subject TEXT;", [])?;
            tx.execute("ALTER TABLE documents ADD COLUMN keywords TEXT;", [])?;
            tx.execute("ALTER TABLE documents ADD COLUMN creation_date TEXT;", [])?;
            tx.execute("ALTER TABLE documents ADD COLUMN doi TEXT;", [])?;
            tx.execute("ALTER TABLE documents ADD COLUMN isbn TEXT;", [])?;
            tx.execute(
                "ALTER TABLE documents ADD COLUMN is_favourite INTEGER NOT NULL DEFAULT 0;",
                [],
            )?;
            tx.execute(
                "ALTER TABLE documents ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0;",
                [],
            )?;
            tx.execute("ALTER TABLE documents ADD COLUMN last_opened_at TEXT;", [])?;
            tx.execute(
                "ALTER TABLE documents ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';",
                [],
            )?;
            tx.execute(
                "ALTER TABLE documents ADD COLUMN collections TEXT NOT NULL DEFAULT '[]';",
                [],
            )?;

            // Create collections manager table
            tx.execute(
                "CREATE TABLE IF NOT EXISTS collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT,
        created_at TEXT NOT NULL
      );",
                [],
            )?;

            // Record migration 2 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (2, datetime('now'), 'migration_2_metadata_collections');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 3 && target >= 3 {
            let tx = conn.transaction()?;

            // Create reading_sessions table for Task 2.6 session restore
            tx.execute(
                "CREATE TABLE IF NOT EXISTS reading_sessions (
          document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
          current_page INTEGER NOT NULL DEFAULT 1,
          zoom_mode TEXT NOT NULL DEFAULT 'fit-width',
          zoom_scale REAL NOT NULL DEFAULT 100.0,
          scroll_top_px REAL NOT NULL DEFAULT 0.0,
          left_pane_open INTEGER NOT NULL DEFAULT 1,
          left_pane_width_px REAL NOT NULL DEFAULT 260.0,
          right_pane_open INTEGER NOT NULL DEFAULT 0,
          right_pane_width_px REAL NOT NULL DEFAULT 300.0,
          view_mode TEXT NOT NULL DEFAULT 'single',
          rotation INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );",
                [],
            )?;

            // Record migration 3 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (3, datetime('now'), 'migration_3_reading_sessions');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 4 && target >= 4 {
            let tx = conn.transaction()?;

            // Task 3.1 (PRD R2): annotation records and their area-capture assets.
            //
            // Design notes, each traceable to PRD §9:
            // - `annotation_type` maps FR-9.1 to the v1 set exactly:
            //   highlight / underline / area (image capture) / comment (anchored
            //   comment without a highlight) / bookmark. Freehand ink is deferred
            //   (OQ-10) and will be added by the migration of the feature that owns
            //   it, not by a speculative column today.
            // - `page_index` is the zero-based physical page and `page_label` the
            //   visible label (FR-9.4).
            // - `rects_json` holds one or more 0..1 normalized rectangles (FR-9.4,
            //   the geometry model proven in R0.4). Rust validates the JSON before
            //   write; the CHECK below only keeps non-text/area invariants honest.
            // - `quote` / `prefix_text` / `suffix_text` / `text_layer_checksum`
            //   are the FR-9.4 durable-anchor fields. The quote is read-only after
            //   creation: no update path touches it (FR-9.5).
            // - `comment` is the separate user comment field (FR-9.5).
            // - `color` is the semantic palette key; the palette's colour+label
            //   configuration ships with task 3.5 (FR-9.3).
            // - `tags` is a JSON array of tag strings (FR-9.6).
            // - `deleted_at` is the recoverable-trash marker (FR-9.8); rows are
            //   purged only by an explicit purge after trash.
            // - `provenance` carries the R0.3 constraint forward (task 3.2 extends
            //   its enforcement to every text-bearing record; embedded-annotation
            //   imports will use `deterministic_transform`, FR-9.9).
            tx.execute(
        "CREATE TABLE annotations (
          id TEXT PRIMARY KEY,
          document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          document_version_id TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
          annotation_type TEXT NOT NULL CHECK (annotation_type IN (
            'highlight', 'underline', 'area', 'comment', 'bookmark'
          )),
          page_index INTEGER NOT NULL CHECK (page_index >= 0),
          page_label TEXT NOT NULL DEFAULT '',
          rects_json TEXT NOT NULL DEFAULT '[]',
          quote TEXT NOT NULL DEFAULT '',
          prefix_text TEXT NOT NULL DEFAULT '',
          suffix_text TEXT NOT NULL DEFAULT '',
          text_layer_checksum TEXT,
          comment TEXT NOT NULL DEFAULT '',
          color TEXT NOT NULL DEFAULT '',
          tags TEXT NOT NULL DEFAULT '[]',
          deleted_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          )),
          CHECK (
            (annotation_type IN ('highlight','underline') AND (length(quote) > 0 OR provenance = 'deterministic_transform'))
            OR (annotation_type NOT IN ('highlight','underline') AND length(quote) = 0)
          ),
          CHECK (annotation_type <> 'area' OR length(rects_json) > 2)
        );",
        [],
      )?;

            // Lookups that task 3.7's filter/search paths and the reader sidebar use.
            tx.execute(
                "CREATE INDEX idx_annotations_document ON annotations(document_id);",
                [],
            )?;
            tx.execute(
                "CREATE INDEX idx_annotations_version ON annotations(document_version_id);",
                [],
            )?;
            tx.execute(
                "CREATE INDEX idx_annotations_type ON annotations(annotation_type);",
                [],
            )?;
            tx.execute(
                "CREATE INDEX idx_annotations_trash ON annotations(deleted_at);",
                [],
            )?;

            // FR-9.7: area captures are assets plus provenance — document, page, and
            // normalized rectangle live on the parent annotation, never an orphaned
            // bitmap. Files live under app-data/annotations/ (§15.4); `relative_path`
            // is relative to the app data root, validated by Rust on every insert
            // (`validator::validate_asset_relative_path`).
            tx.execute(
                "CREATE TABLE annotation_assets (
          id TEXT PRIMARY KEY,
          annotation_id TEXT NOT NULL REFERENCES annotations(id) ON DELETE CASCADE,
          document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          asset_kind TEXT NOT NULL CHECK (asset_kind IN ('area_capture')),
          relative_path TEXT NOT NULL,
          content_type TEXT NOT NULL DEFAULT 'image/png',
          width_px INTEGER NOT NULL CHECK (width_px > 0),
          height_px INTEGER NOT NULL CHECK (height_px > 0),
          caption TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          ))
        );",
                [],
            )?;

            tx.execute(
        "CREATE INDEX idx_annotation_assets_annotation ON annotation_assets(annotation_id);",
        [],
      )?;

            // Record migration 4 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (4, datetime('now'), 'migration_4_annotations_assets');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 5 && target >= 5 {
            let tx = conn.transaction()?;

            // Task 3.1 (PRD R3): notes, bounded revision history, and stable links.
            // - `note_type` is the FR-10.1 trio: source / concept / scratch. A
            //   scratch note's promotion lifecycle lands with task 4.1.
            // - `document_id` is set for source notes (one document) and null for
            //   concept/scratch notes (FR-10.1). Deleting a document from the
            //   library removes its source notes with it.
            // - `body_markdown` stores FR-10.10 Markdown semantics; titles stay
            //   non-blocking guidance per FR-10.4 (no uniqueness/length hard rule).
            // - `deleted_at` mirrors the annotation trash pattern; task 4.1
            //   supplies the promotion/archive/discard UI.
            // - `note_revisions` is the bounded autosave history (FR-10.8); the
            //   bound itself is enforced at write time by task 4.1.
            // - `note_links` models FR-10.5 with FK-typed targets: a link points at
            //   exactly one note, document, or annotation. Stable UUID ids make
            //   renames safe; backlinks are derived by query, not stored.
            tx.execute(
                "CREATE TABLE notes (
          id TEXT PRIMARY KEY,
          note_type TEXT NOT NULL CHECK (note_type IN ('source','concept','scratch')),
          title TEXT NOT NULL DEFAULT '',
          body_markdown TEXT NOT NULL DEFAULT '',
          document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
          deleted_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          ))
        );",
                [],
            )?;

            tx.execute("CREATE INDEX idx_notes_document ON notes(document_id);", [])?;
            tx.execute("CREATE INDEX idx_notes_type ON notes(note_type);", [])?;

            tx.execute(
                "CREATE TABLE note_revisions (
          id TEXT PRIMARY KEY,
          note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
          revision_number INTEGER NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          body_markdown TEXT NOT NULL,
          created_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          )),
          UNIQUE (note_id, revision_number)
        );",
                [],
            )?;

            tx.execute(
                "CREATE INDEX idx_note_revisions_note ON note_revisions(note_id);",
                [],
            )?;

            tx.execute(
                "CREATE TABLE note_links (
          id TEXT PRIMARY KEY,
          note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
          target_note_id TEXT REFERENCES notes(id) ON DELETE CASCADE,
          target_document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
          target_annotation_id TEXT REFERENCES annotations(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          )),
          CHECK (
            (target_note_id IS NOT NULL)
            + (target_document_id IS NOT NULL)
            + (target_annotation_id IS NOT NULL) = 1
          )
        );",
                [],
            )?;

            tx.execute(
                "CREATE INDEX idx_note_links_note ON note_links(note_id);",
                [],
            )?;
            tx.execute(
                "CREATE INDEX idx_note_links_target_note ON note_links(target_note_id);",
                [],
            )?;

            // Record migration 5 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (5, datetime('now'), 'migration_5_notes_revisions_links');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 6 && target >= 6 {
            let tx = conn.transaction()?;

            // Task 3.1 (PRD R3): evidence blocks — the structured "Add to note"
            // insertion of FR-10.1. The source excerpt or area image is immutable
            // once written: quote/asset values are insert-only, and the editor's
            // user prose lives on the owning `notes` row. On annotation purge the
            // reference becomes NULL while the excerpt text itself survives, so a
            // note never silently loses material it already quoted.
            tx.execute(
                "CREATE TABLE evidence_blocks (
          id TEXT PRIMARY KEY,
          note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
          source_kind TEXT NOT NULL CHECK (source_kind IN ('quote','area_image')),
          annotation_id TEXT REFERENCES annotations(id) ON DELETE SET NULL,
          image_asset_id TEXT REFERENCES annotation_assets(id) ON DELETE SET NULL,
          document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          page_index INTEGER NOT NULL CHECK (page_index >= 0),
          page_label TEXT NOT NULL DEFAULT '',
          quote TEXT NOT NULL DEFAULT '',
          color TEXT NOT NULL DEFAULT '',
          tags TEXT NOT NULL DEFAULT '[]',
          user_comment TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          ))
        );",
                [],
            )?;

            tx.execute(
                "CREATE INDEX idx_evidence_blocks_note ON evidence_blocks(note_id);",
                [],
            )?;
            tx.execute(
                "CREATE INDEX idx_evidence_blocks_annotation ON evidence_blocks(annotation_id);",
                [],
            )?;

            // Record migration 6 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (6, datetime('now'), 'migration_6_evidence_blocks');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 7 && target >= 7 {
            let tx = conn.transaction()?;

            // Task 3.1 (PRD R4): Remember actions, review history, and FSRS state.
            // - `review_prompts`: FR-11.1 (Remember opens the prompt editor, never a
            //   silent card), FR-11.2 (the five prompt types, cloze not default —
            //   the default lives in the UI, not the schema), FR-11.3 (every prompt
            //   links to at least one source annotation or user-authored note; the
            //   CHECK enforces that), FR-11.5 (the answer stays Draft until
            //   explicitly adopted — `status` + `adopted_at`), FR-11.11 (pause and
            //   priority), FR-11.12 (cue; repeated-failure repair state is derived
            //   from review_events, not stored).
            // - `review_events`: FR-11.7 (optional typed response preserved),
            //   FR-11.8 (Again/Hard/Good/Easy outcomes + duration). Every event is
            //   append-only so FSRS history stays reproducible and exportable
            //   (OQ-13 decision comes in 4.5; the reviewer columns are the standard
            //   FSRS state the implementation records in its chosen version).
            // - `review_schedule`: FSRS state and next due time (FR-11.10);
            //   `fsrs_version` records which scheduler produced the state so event
            //   playback remains deterministic across upgrades.
            tx.execute(
                "CREATE TABLE review_prompts (
          id TEXT PRIMARY KEY,
          annotation_id TEXT REFERENCES annotations(id) ON DELETE SET NULL,
          note_id TEXT REFERENCES notes(id) ON DELETE SET NULL,
          prompt_type TEXT NOT NULL CHECK (prompt_type IN (
            'focused_qa','explanation','application','contrast','cloze'
          )),
          question TEXT NOT NULL,
          answer TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','adopted','retired')),
          adopted_at TEXT,
          cue TEXT NOT NULL DEFAULT '',
          priority INTEGER NOT NULL DEFAULT 0,
          paused_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          )),
          CHECK (annotation_id IS NOT NULL OR note_id IS NOT NULL)
        );",
                [],
            )?;

            tx.execute(
                "CREATE INDEX idx_review_prompts_annotation ON review_prompts(annotation_id);",
                [],
            )?;
            tx.execute(
                "CREATE INDEX idx_review_prompts_note ON review_prompts(note_id);",
                [],
            )?;
            tx.execute(
                "CREATE INDEX idx_review_prompts_status ON review_prompts(status);",
                [],
            )?;

            tx.execute(
                "CREATE TABLE review_events (
          id TEXT PRIMARY KEY,
          prompt_id TEXT NOT NULL REFERENCES review_prompts(id) ON DELETE CASCADE,
          reviewed_at TEXT NOT NULL,
          outcome TEXT NOT NULL CHECK (outcome IN ('again','hard','good','easy')),
          duration_ms INTEGER NOT NULL DEFAULT 0,
          user_response TEXT NOT NULL DEFAULT '',
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          ))
        );",
                [],
            )?;

            tx.execute(
                "CREATE INDEX idx_review_events_prompt ON review_events(prompt_id);",
                [],
            )?;

            tx.execute(
                "CREATE TABLE review_schedule (
          prompt_id TEXT PRIMARY KEY REFERENCES review_prompts(id) ON DELETE CASCADE,
          desired_retention REAL NOT NULL DEFAULT 0.9,
          state TEXT NOT NULL CHECK (state IN ('new','learning','review','relearning')),
          stability REAL NOT NULL DEFAULT 0.0,
          difficulty REAL NOT NULL DEFAULT 0.0,
          due_at TEXT NOT NULL,
          last_reviewed_at TEXT,
          last_outcome TEXT CHECK (last_outcome IN ('again','hard','good','easy')),
          fsrs_version TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          ))
        );",
                [],
            )?;

            // Record migration 7 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (7, datetime('now'), 'migration_7_review_prompts_events_schedule');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 8 && target >= 8 {
            let tx = conn.transaction()?;

            // Task 3.1 (PRD R4): export records — format, destination, manifest,
            // and completion/error state (§16 `exports`). Every exported package
            // keeps a row so repeated exports can be idempotent and a failed export
            // leaves a recorded, retryable state (FR-14.3/14.6). Destination paths
            // are user-chosen and stored only after the export feature validates
            // them; `manifest_path` carries the sidecar manifest location
            // (FR-14.2/14.3).
            tx.execute(
        "CREATE TABLE exports (
          id TEXT PRIMARY KEY,
          export_kind TEXT NOT NULL CHECK (export_kind IN (
            'markdown','json_backup','review_csv','review_tsv','annotated_pdf'
          )),
          destination_path TEXT NOT NULL,
          manifest_path TEXT,
          status TEXT NOT NULL CHECK (status IN ('pending','running','completed','failed','cancelled')),
          error TEXT,
          items_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          ))
        );",
        [],
      )?;

            tx.execute("CREATE INDEX idx_exports_status ON exports(status);", [])?;

            // Record migration 8 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (8, datetime('now'), 'migration_8_exports');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 9 && target >= 9 {
            let tx = conn.transaction()?;

            // Task 3.2 (PRD §16.1): adoption never erases the original provenance.
            //
            // Every text-bearing feature table (created in migrations 4–8) already
            // carries the six-value provenance CHECK. This migration adds
            // `original_provenance`, the column that records what a record's
            // provenance WAS before a user explicitly adopted a draft (FR-11.5,
            // FR-12.12). Two column-level CHECKs pin the rule at the schema level:
            // the original must be one of the six values, and a `user_adopted_ai`
            // row must carry a non-NULL, non-adopted original.
            //
            // The check expressions are imported from `provenance` so the Rust
            // validators, the migration SQL, and the tests cannot drift apart.
            // Existing rows are unaffected: no row can be `user_adopted_ai` before
            // this migration exists, so every row satisfies `ADOPTION_CONSISTENCY_CHECK`
            // with the NULL default. The R0.3 era tables (documents, pages,
            // document_versions) are extraction records; adoption does not apply to
            // them and their six-value CHECKs are already in place (migration 1).
            for table in TEXT_BEARING_FEATURE_TABLES {
                tx.execute(
                    &format!(
                        "ALTER TABLE {table} ADD COLUMN original_provenance TEXT
             CHECK ({ORIGINAL_PROVENANCE_SET_CHECK})
             CHECK ({ADOPTION_CONSISTENCY_CHECK});"
                    ),
                    [],
                )?;
            }

            // Record migration 9 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (9, datetime('now'), 'migration_9_provenance_adoption');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 10 && target >= 10 {
            let tx = conn.transaction()?;

            // Task 3.3 (PRD FR-7.3): per-version page geometry.
            //
            // `document_versions` stores each version's fingerprint, page count, and
            // — from this migration on — the page geometry the coordinates of that
            // version's annotations were created against. Geometry is measured by
            // the renderer (pdf.js viewports at scale 1) and stored as JSON
            // (`[{"page":1,"width":612,"height":792}, …]`); Rust validates the array
            // on every write. Existing version rows (there are none in the wild —
            // no release has ever shipped) keep an empty array; the current version
            // row is the one annotation coordinates refer to, so re-anchoring
            // compares geometry across versions rather than reusing coordinates
            // blindly (FR-7.3, RK-2).
            tx.execute(
        "ALTER TABLE document_versions ADD COLUMN page_geometry_json TEXT NOT NULL DEFAULT '[]';",
        [],
      )?;

            tx.execute(
        "CREATE INDEX IF NOT EXISTS idx_document_versions_document ON document_versions(document_id);",
        [],
      )?;

            // Record migration 10 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (10, datetime('now'), 'migration_10_version_page_geometry');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 11 && target >= 11 {
            let tx = conn.transaction()?;

            // Task 3.3: the version-bound integrity checksum on annotations.
            //
            // R0.4's durable-anchor proof regenerates an annotation checksum bound
            // to the document version id (documentVersionId + page + type +
            // geometry + exactQuote) whenever an annotation is re-anchored to a new
            // version; without a stored column the re-anchor flow could not record
            // the new binding and any downstream integrity check would flag
            // re-anchored annotations as tampered. `text_layer_checksum` stays the
            // separate text-layer hash (FR-9.4); `checksum` is the integrity
            // checksum that changes with the version binding. Empty string until
            // annotations exist in the wild (none do — no release has shipped);
            // task 3.4 fills it at creation time.
            tx.execute(
                "ALTER TABLE annotations ADD COLUMN checksum TEXT NOT NULL DEFAULT '';",
                [],
            )?;

            // Record migration 11 completion
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (11, datetime('now'), 'migration_11_annotation_checksum');",
                [],
            )?;

            tx.commit()?;
        }

        if current_version < 12 && target >= 12 {
            // FR-9.9: allow embedded-annotation imports (deterministic_transform
            // provenance) to store highlight/underline markup without a text quote.
            // The PDF carries geometry, not guaranteed extractable text, so the quote
            // — required for user-authored text markup (FR-9.4) — is optional for
            // imported markup. SQLite CHECK constraints cannot be altered in place,
            // so the annotations table is recreated with the relaxed CHECK. No
            // release has shipped, so existing rows (if any in dev databases) are
            // copied verbatim; foreign keys are disabled for the recreation because
            // annotation_assets references this table.
            conn.execute("PRAGMA foreign_keys = OFF", [])?;
            let tx = conn.transaction()?;

            tx.execute(
        &format!(
          "CREATE TABLE annotations_new (
          id TEXT PRIMARY KEY,
          document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          document_version_id TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
          annotation_type TEXT NOT NULL CHECK (annotation_type IN (
            'highlight', 'underline', 'area', 'comment', 'bookmark'
          )),
          page_index INTEGER NOT NULL CHECK (page_index >= 0),
          page_label TEXT NOT NULL DEFAULT '',
          rects_json TEXT NOT NULL DEFAULT '[]',
          quote TEXT NOT NULL DEFAULT '',
          prefix_text TEXT NOT NULL DEFAULT '',
          suffix_text TEXT NOT NULL DEFAULT '',
          text_layer_checksum TEXT,
          comment TEXT NOT NULL DEFAULT '',
          color TEXT NOT NULL DEFAULT '',
          tags TEXT NOT NULL DEFAULT '[]',
          deleted_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          )),
          checksum TEXT NOT NULL DEFAULT '',
          original_provenance TEXT
            CHECK ({ORIGINAL_PROVENANCE_SET_CHECK})
            CHECK ({ADOPTION_CONSISTENCY_CHECK}),
          CHECK (
            (annotation_type IN ('highlight','underline') AND (length(quote) > 0 OR provenance = 'deterministic_transform'))
            OR (annotation_type NOT IN ('highlight','underline') AND length(quote) = 0)
          ),
          CHECK (annotation_type <> 'area' OR length(rects_json) > 2)
        );"
        ),
        [],
      )?;

            tx.execute(
                "INSERT INTO annotations_new (
          id, document_id, document_version_id, annotation_type, page_index,
          page_label, rects_json, quote, prefix_text, suffix_text,
          text_layer_checksum, comment, color, tags, deleted_at,
          created_at, updated_at, provenance, checksum, original_provenance
        )
        SELECT
          id, document_id, document_version_id, annotation_type, page_index,
          page_label, rects_json, quote, prefix_text, suffix_text,
          text_layer_checksum, comment, color, tags, deleted_at,
          created_at, updated_at, provenance, checksum, original_provenance
        FROM annotations;",
                [],
            )?;

            tx.execute("DROP TABLE annotations;", [])?;
            tx.execute("ALTER TABLE annotations_new RENAME TO annotations;", [])?;
            tx.execute(
                "CREATE INDEX IF NOT EXISTS idx_annotations_document ON annotations(document_id);",
                [],
            )?;
            tx.execute("CREATE INDEX IF NOT EXISTS idx_annotations_version ON annotations(document_version_id);", [])?;
            tx.execute(
                "CREATE INDEX IF NOT EXISTS idx_annotations_type ON annotations(annotation_type);",
                [],
            )?;
            tx.execute(
                "CREATE INDEX IF NOT EXISTS idx_annotations_trash ON annotations(deleted_at);",
                [],
            )?;

            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
       VALUES (12, datetime('now'), 'migration_12_imported_markup_empty_quote');",
                [],
            )?;

            tx.commit()?;
            conn.execute("PRAGMA foreign_keys = ON", [])?;
        }

        if current_version < 13 && target >= 13 {
            let has_ownership: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('documents') WHERE name = 'ownership_mode')",
        [], |row| row.get(0),
      )?;
            let has_original: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('documents') WHERE name = 'original_filepath')",
        [], |row| row.get(0),
      )?;
            let has_removed: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('documents') WHERE name = 'removed_at')",
        [], |row| row.get(0),
      )?;
            let tx = conn.transaction()?;
            if !has_ownership {
                tx.execute(
          "ALTER TABLE documents ADD COLUMN ownership_mode TEXT NOT NULL DEFAULT 'open_in_place' CHECK (ownership_mode IN ('open_in_place', 'managed_library'));",
          [],
        )?;
            }
            if !has_original {
                tx.execute(
                    "ALTER TABLE documents ADD COLUMN original_filepath TEXT;",
                    [],
                )?;
            }
            if !has_removed {
                tx.execute("ALTER TABLE documents ADD COLUMN removed_at TEXT;", [])?;
            }

            // Legacy records under app-data/documents are Mereth-owned copies. The
            // original source was never persisted, so original_filepath stays NULL.
            let managed_dir = db_dir.parent().unwrap_or(db_dir).join("documents");
            let managed_prefix = format!("{}%", managed_dir.to_string_lossy());
            tx.execute(
                "UPDATE documents SET ownership_mode = 'managed_library' WHERE filepath LIKE ?1;",
                rusqlite::params![managed_prefix],
            )?;
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
         VALUES (13, datetime('now'), 'migration_13_document_ownership_removal');",
                [],
            )?;
            tx.commit()?;
        }

        if current_version < 14 && target >= 14 {
            let has_version_hash: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('pages') WHERE name = 'version_hash')",
        [], |row| row.get(0),
      )?;
            let tx = conn.transaction()?;
            if !has_version_hash {
                tx.execute(
                    "ALTER TABLE pages ADD COLUMN version_hash TEXT NOT NULL DEFAULT '';",
                    [],
                )?;
            }
            // Pre-v14 rows cannot be attributed to a particular source version.
            // Dropping them is safer than serving stale text after a PDF changes;
            // the background extractor recreates the cache on next open.
            tx.execute("DELETE FROM fts_document_text;", [])?;
            tx.execute("DELETE FROM pages;", [])?;
            tx.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_pages_document_version_page ON pages(document_id, version_hash, page_number);",
        [],
      )?;
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
         VALUES (14, datetime('now'), 'migration_14_versioned_page_text_cache');",
                [],
            )?;
            tx.commit()?;
        }

        if current_version < 15 && target >= 15 {
            let tx = conn.transaction()?;
            tx.execute_batch("CREATE TABLE note_source_anchors (
        id TEXT PRIMARY KEY,
        note_id TEXT NOT NULL UNIQUE REFERENCES notes(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        document_version_id TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
        page_index INTEGER NOT NULL CHECK(page_index >= 0),
        page_label TEXT NOT NULL DEFAULT '',
        selected_quote TEXT,
        rects_json TEXT,
        created_at TEXT NOT NULL,
        provenance TEXT NOT NULL CHECK(provenance IN ('source_extracted','source_ocr','user_authored','ai_draft','user_adopted_ai','deterministic_transform'))
      );
      CREATE INDEX idx_note_source_anchors_document_page ON note_source_anchors(document_id,page_index);")?;
            tx.execute("INSERT INTO migration_metadata (version,applied_at,checksum) VALUES (15,datetime('now'),'migration_15_quick_note_source_anchors')", [])?;
            tx.commit()?;
        }

        fn parse_cloze_indices_for_migration(
            prompt_type: Option<&str>,
            question: Option<&str>,
        ) -> Vec<i64> {
            let mut indices = std::collections::BTreeSet::new();
            if prompt_type == Some("cloze") {
                if let Some(q) = question {
                    let mut rest = q;
                    while let Some(start) = rest.find("{{c") {
                        rest = &rest[start + 3..];
                        let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
                        if digits > 0 && rest[digits..].starts_with("::") {
                            if let Some(end) = rest[digits + 2..].find("}}") {
                                if let Ok(index) = rest[..digits].parse::<i64>() {
                                    indices.insert(index);
                                }
                                rest = &rest[digits + 2 + end + 2..];
                            }
                        }
                    }
                }
            }
            if indices.is_empty() {
                indices.insert(0);
            }
            indices.into_iter().collect()
        }

        if current_version < 16 && target >= 16 {
            let tx = conn.transaction()?;
            tx.execute(
                "ALTER TABLE review_events ADD COLUMN cloze_index INTEGER NOT NULL DEFAULT 0;",
                [],
            )?;
            tx.execute(
        "CREATE INDEX idx_review_events_prompt_cloze ON review_events(prompt_id, cloze_index);",
        [],
      )?;
            tx.execute(
        &format!(
          "CREATE TABLE review_schedule_v16 (
            prompt_id TEXT NOT NULL REFERENCES review_prompts(id) ON DELETE CASCADE,
            cloze_index INTEGER NOT NULL DEFAULT 0,
            desired_retention REAL NOT NULL DEFAULT 0.9,
            state TEXT NOT NULL CHECK (state IN ('new','learning','review','relearning')),
            stability REAL NOT NULL DEFAULT 0.0,
            difficulty REAL NOT NULL DEFAULT 0.0,
            due_at TEXT NOT NULL,
            last_reviewed_at TEXT,
            last_outcome TEXT CHECK (last_outcome IN ('again','hard','good','easy')),
            fsrs_version TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            provenance TEXT NOT NULL CHECK(provenance IN ('source_extracted','source_ocr','user_authored','ai_draft','user_adopted_ai','deterministic_transform')),
            original_provenance TEXT
              CHECK ({ORIGINAL_PROVENANCE_SET_CHECK})
              CHECK ({ADOPTION_CONSISTENCY_CHECK}),
            PRIMARY KEY (prompt_id, cloze_index)
          );"
        ),
        [],
      )?;
            let mut schedule_rows = Vec::new();
            {
                let mut select_stmt = tx.prepare(
                    "SELECT
            s.prompt_id, s.desired_retention, s.state, s.stability, s.difficulty,
            s.due_at, s.last_reviewed_at, s.last_outcome, s.fsrs_version, s.updated_at,
            s.provenance, s.original_provenance,
            p.prompt_type, p.question
          FROM review_schedule s
          LEFT JOIN review_prompts p ON p.id = s.prompt_id;",
                )?;
                let rows = select_stmt.query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, f64>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, f64>(3)?,
                        row.get::<_, f64>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, Option<String>>(6)?,
                        row.get::<_, Option<String>>(7)?,
                        row.get::<_, String>(8)?,
                        row.get::<_, String>(9)?,
                        row.get::<_, String>(10)?,
                        row.get::<_, Option<String>>(11)?,
                        row.get::<_, Option<String>>(12)?,
                        row.get::<_, Option<String>>(13)?,
                    ))
                })?;
                for r in rows {
                    schedule_rows.push(r?);
                }
            }

            {
                let mut insert_stmt = tx.prepare(
          "INSERT INTO review_schedule_v16 (
            prompt_id, cloze_index, desired_retention, state, stability, difficulty,
            due_at, last_reviewed_at, last_outcome, fsrs_version, updated_at, provenance, original_provenance
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        )?;
                for (
                    prompt_id,
                    desired_retention,
                    state,
                    stability,
                    difficulty,
                    due_at,
                    last_reviewed_at,
                    last_outcome,
                    fsrs_version,
                    updated_at,
                    provenance,
                    original_provenance,
                    prompt_type,
                    question,
                ) in schedule_rows
                {
                    let indices = parse_cloze_indices_for_migration(
                        prompt_type.as_deref(),
                        question.as_deref(),
                    );
                    for cloze_idx in indices {
                        insert_stmt.execute(params![
                            prompt_id,
                            cloze_idx,
                            desired_retention,
                            state,
                            stability,
                            difficulty,
                            due_at,
                            last_reviewed_at,
                            last_outcome,
                            fsrs_version,
                            updated_at,
                            provenance,
                            original_provenance
                        ])?;
                    }
                }
            }

            {
                let mut cloze_prompt_stmt = tx.prepare(
                    "SELECT id, question FROM review_prompts WHERE prompt_type = 'cloze'",
                )?;
                let prompts: Vec<(String, String)> = cloze_prompt_stmt
                    .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                    .filter_map(Result::ok)
                    .collect();

                let mut update_event_stmt = tx.prepare(
          "UPDATE review_events SET cloze_index = ?1 WHERE prompt_id = ?2 AND cloze_index = 0",
        )?;
                for (pid, q) in prompts {
                    let indices = parse_cloze_indices_for_migration(Some("cloze"), Some(&q));
                    if let Some(&first_idx) = indices.first() {
                        if first_idx != 0 {
                            update_event_stmt.execute(params![first_idx, pid])?;
                        }
                    }
                }
            }
            tx.execute("DROP TABLE review_schedule;", [])?;
            tx.execute(
                "ALTER TABLE review_schedule_v16 RENAME TO review_schedule;",
                [],
            )?;
            tx.execute(
                "CREATE INDEX idx_review_schedule_due ON review_schedule(due_at);",
                [],
            )?;
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
         VALUES (16, datetime('now'), 'migration_16_cloze_variant_schedules');",
                [],
            )?;
            tx.commit()?;
        }

        if current_version < 17 && target >= 17 {
            // Permanently deleting a book must not delete excerpts and comments
            // inside surviving notes: `document_id` becomes nullable with
            // ON DELETE SET NULL, and `source_title` keeps the book's name. A
            // column constraint cannot be altered in place, so the table is
            // recreated as in migration 12.
            conn.execute("PRAGMA foreign_keys = OFF", [])?;
            let tx = conn.transaction()?;
            tx.execute_batch(&format!(
                "CREATE TABLE evidence_blocks_new (
          id TEXT PRIMARY KEY,
          note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
          source_kind TEXT NOT NULL CHECK (source_kind IN ('quote','area_image')),
          annotation_id TEXT REFERENCES annotations(id) ON DELETE SET NULL,
          image_asset_id TEXT REFERENCES annotation_assets(id) ON DELETE SET NULL,
          document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
          page_index INTEGER NOT NULL CHECK (page_index >= 0),
          page_label TEXT NOT NULL DEFAULT '',
          quote TEXT NOT NULL DEFAULT '',
          color TEXT NOT NULL DEFAULT '',
          tags TEXT NOT NULL DEFAULT '[]',
          user_comment TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          provenance TEXT NOT NULL CHECK(provenance IN (
            'source_extracted', 'source_ocr', 'user_authored',
            'ai_draft', 'user_adopted_ai', 'deterministic_transform'
          )),
          original_provenance TEXT
            CHECK ({ORIGINAL_PROVENANCE_SET_CHECK})
            CHECK ({ADOPTION_CONSISTENCY_CHECK}),
          source_title TEXT NOT NULL DEFAULT ''
        );
        INSERT INTO evidence_blocks_new (
          id, note_id, source_kind, annotation_id, image_asset_id, document_id,
          page_index, page_label, quote, color, tags, user_comment, sort_order,
          created_at, provenance, original_provenance
        )
        SELECT
          id, note_id, source_kind, annotation_id, image_asset_id, document_id,
          page_index, page_label, quote, color, tags, user_comment, sort_order,
          created_at, provenance, original_provenance
        FROM evidence_blocks;
        DROP TABLE evidence_blocks;
        ALTER TABLE evidence_blocks_new RENAME TO evidence_blocks;
        CREATE INDEX idx_evidence_blocks_note ON evidence_blocks(note_id);
        CREATE INDEX idx_evidence_blocks_annotation ON evidence_blocks(annotation_id);
        CREATE TRIGGER evidence_blocks_keep_source_title BEFORE DELETE ON documents
        BEGIN
          UPDATE evidence_blocks SET source_title = OLD.title WHERE document_id = OLD.id;
        END;"
            ))?;
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
         VALUES (17, datetime('now'), 'migration_17_evidence_survives_document_deletion');",
                [],
            )?;
            tx.commit()?;
            conn.execute("PRAGMA foreign_keys = ON", [])?;
        }

        if current_version < 18 && target >= 18 {
            // An image excerpt records its own bitmap, so the picture survives
            // the purge of its annotation or book. The trigger covers every
            // insert path; the app captures excerpts by annotation id only.
            let tx = conn.transaction()?;
            tx.execute_batch(
                "ALTER TABLE evidence_blocks ADD COLUMN image_path TEXT NOT NULL DEFAULT '';
        UPDATE evidence_blocks SET image_path = COALESCE(
          (SELECT relative_path FROM annotation_assets WHERE id = evidence_blocks.image_asset_id),
          (SELECT relative_path FROM annotation_assets
             WHERE annotation_id = evidence_blocks.annotation_id ORDER BY created_at, id LIMIT 1),
          '')
        WHERE source_kind = 'area_image';
        CREATE TRIGGER evidence_blocks_keep_image_path AFTER INSERT ON evidence_blocks
        WHEN NEW.source_kind = 'area_image'
        BEGIN
          UPDATE evidence_blocks SET image_path = COALESCE(
            (SELECT relative_path FROM annotation_assets WHERE id = NEW.image_asset_id),
            (SELECT relative_path FROM annotation_assets
               WHERE annotation_id = NEW.annotation_id ORDER BY created_at, id LIMIT 1),
            '')
          WHERE id = NEW.id;
        END;",
            )?;
            tx.execute(
                "INSERT INTO migration_metadata (version, applied_at, checksum)
         VALUES (18, datetime('now'), 'migration_18_evidence_keeps_its_image');",
                [],
            )?;
            tx.commit()?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod backup_tests {
    //! PRD §17.3: the pre-upgrade backup must be complete, or there is no upgrade.

    use super::run_migrations_up_to;
    use crate::db::Database;
    use rusqlite::Connection;
    use std::fs;
    use std::path::{Path, PathBuf};
    use tempfile::{tempdir, TempDir};

    const OLD_VERSION: i32 = 12;
    const BACKUP_NAME: &str = "mereth_reader.db.pre-upgrade-v12.bak";

    /// A schema-12 profile whose one document is committed only to the `-wal`
    /// file. The returned connection must stay open: closing it checkpoints.
    fn profile_with_data_in_wal() -> (TempDir, PathBuf, Connection) {
        let app = tempdir().unwrap();
        let db_dir = app.path().join("db");
        fs::create_dir_all(&db_dir).unwrap();
        let mut conn = Connection::open(db_dir.join("mereth_reader.db")).unwrap();
        run_migrations_up_to(&mut conn, &db_dir, false, OLD_VERSION).unwrap();
        for pragma in [
            "PRAGMA wal_checkpoint(TRUNCATE)",
            "PRAGMA wal_autocheckpoint = 0",
        ] {
            conn.query_row(pragma, [], |_| Ok(())).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO documents (id,title,filepath,sha256_hash,page_count,created_at,updated_at,provenance)
               VALUES ('d1','Only in the WAL','/x.pdf','h',1,'2026-01-01','2026-01-01','source_extracted');",
        )
        .unwrap();
        (app, db_dir, conn)
    }

    fn scalar(path: &Path, sql: &str) -> i64 {
        let conn = Connection::open(path).unwrap();
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn backup_includes_data_that_is_only_in_the_wal() {
        let (app, db_dir, writer) = profile_with_data_in_wal();

        // Precondition: the main file alone does not hold the row.
        let alone = tempdir().unwrap();
        let copy = alone.path().join("main-only.db");
        fs::copy(db_dir.join("mereth_reader.db"), &copy).unwrap();
        assert_eq!(scalar(&copy, "SELECT COUNT(*) FROM documents"), 0);

        drop(Database::new(app.path()).unwrap());

        let backup = db_dir.join(BACKUP_NAME);
        assert_eq!(scalar(&backup, "SELECT COUNT(*) FROM documents"), 1);
        assert_eq!(
            scalar(&backup, "SELECT MAX(version) FROM migration_metadata"),
            i64::from(OLD_VERSION)
        );
        drop(writer);
    }

    #[test]
    fn each_upgrade_keeps_earlier_backups() {
        let (app, db_dir, writer) = profile_with_data_in_wal();
        let earlier = db_dir.join("mereth_reader.db.pre-upgrade-v3.bak");
        let legacy = db_dir.join("mereth_reader.db.bak");
        fs::write(&earlier, b"v3 backup").unwrap();
        fs::write(&legacy, b"legacy backup").unwrap();

        drop(Database::new(app.path()).unwrap());

        assert!(db_dir.join(BACKUP_NAME).is_file());
        assert_eq!(fs::read(&earlier).unwrap(), b"v3 backup");
        assert_eq!(fs::read(&legacy).unwrap(), b"legacy backup");
        drop(writer);
    }

    #[test]
    fn upgrade_is_aborted_when_the_backup_fails() {
        let (app, db_dir, writer) = profile_with_data_in_wal();
        // A non-empty directory at the backup's name makes publishing it fail.
        let blocked = db_dir.join(BACKUP_NAME);
        fs::create_dir_all(blocked.join("occupied")).unwrap();

        let error = Database::new(app.path())
            .err()
            .expect("an upgrade without a backup must fail");

        assert!(error.contains("back up"), "{error}");
        assert_eq!(
            writer
                .query_row("SELECT MAX(version) FROM migration_metadata", [], |r| r
                    .get::<_, i32>(0))
                .unwrap(),
            OLD_VERSION
        );
        let partial: Vec<_> = fs::read_dir(&db_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains("backup-"))
            .collect();
        assert!(
            partial.is_empty(),
            "no partial file may remain: {partial:?}"
        );
        drop(writer);
    }

    /// A profile written by a later app version, with that version's extra row
    /// still only in the `-wal` file. The connection must stay open.
    fn profile_from_a_newer_version() -> (TempDir, PathBuf, Connection) {
        let app = tempdir().unwrap();
        drop(Database::new(app.path()).unwrap());
        let db_dir = app.path().join("db");
        let conn = Connection::open(db_dir.join("mereth_reader.db")).unwrap();
        conn.query_row("PRAGMA wal_autocheckpoint = 0", [], |_| Ok(()))
            .unwrap();
        conn.execute_batch(
            "INSERT INTO migration_metadata (version, applied_at, checksum)
               VALUES (999, datetime('now'), 'from_the_future');",
        )
        .unwrap();
        (app, db_dir, conn)
    }

    #[test]
    fn a_newer_database_is_refused_and_left_untouched() {
        let (_source, source_db_dir, writer) = profile_from_a_newer_version();
        // Copy the files as a crash would leave them: no connection open on the
        // copy, the newest data still in the WAL.
        let app = tempdir().unwrap();
        let db_dir = app.path().join("db");
        fs::create_dir_all(&db_dir).unwrap();
        for name in ["mereth_reader.db", "mereth_reader.db-wal"] {
            fs::copy(source_db_dir.join(name), db_dir.join(name)).unwrap();
        }
        let read = |name: &str| fs::read(db_dir.join(name)).unwrap();
        let (main, wal) = (read("mereth_reader.db"), read("mereth_reader.db-wal"));

        let error = Database::new(app.path())
            .err()
            .expect("a newer database must not open");

        assert!(error.contains("newer version"), "{error}");
        assert!(read("mereth_reader.db") == main, "the database changed");
        assert!(read("mereth_reader.db-wal") == wal, "the WAL changed");
        let backups: Vec<_> = fs::read_dir(&db_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains(".bak"))
            .collect();
        assert!(backups.is_empty(), "{backups:?}");
        drop(writer);
    }
}
