pub mod annotations;
pub mod evidence;
pub mod migrations;
pub mod note_links;
pub mod note_search;
pub mod note_source_anchors;
pub mod notes;
pub mod prompts;
pub mod provenance;
pub mod review;
pub mod versions;

use migrations::run_migrations;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticCounts {
    pub document_count: i64,
    pub annotation_count: i64,
    pub note_count: i64,
    pub review_prompt_count: i64,
    pub review_event_count: i64,
}

/// A document record persisted in the `documents` table.
///
/// These structs are the typed boundary between the Rust persistence layer
/// and the Tauri IPC commands in `lib.rs`: they must implement `Serialize`
/// (to return rows to the webview) and `Deserialize` (to accept IPC args).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Document {
    pub id: String,
    pub title: String,
    pub filepath: String,
    pub sha256_hash: String,
    pub page_count: i64,
    pub created_at: String,
    pub updated_at: String,
    pub provenance: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub subject: Option<String>,
    #[serde(default)]
    pub keywords: Option<String>,
    #[serde(default)]
    pub creation_date: Option<String>,
    #[serde(default)]
    pub doi: Option<String>,
    #[serde(default)]
    pub isbn: Option<String>,
    #[serde(default)]
    pub is_favourite: bool,
    #[serde(default)]
    pub is_archived: bool,
    #[serde(default)]
    pub last_opened_at: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub collections: Vec<String>,
    #[serde(default = "default_ownership_mode")]
    pub ownership_mode: String,
    #[serde(default)]
    pub original_filepath: Option<String>,
    #[serde(default)]
    pub removed_at: Option<String>,
}

fn default_ownership_mode() -> String {
    "open_in_place".into()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CollectionRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Page {
    pub id: String,
    pub document_id: String,
    pub page_number: i32,
    pub width: f64,
    pub height: f64,
    pub text_content: String,
    pub created_at: String,
    pub provenance: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Job {
    pub id: String,
    pub job_type: String,
    pub status: String,
    pub payload: String,
    pub error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Setting {
    pub key: String,
    pub value: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReadingSession {
    pub document_id: String,
    pub current_page: i32,
    pub zoom_mode: String,
    pub zoom_scale: f64,
    pub scroll_top_px: f64,
    pub left_pane_open: bool,
    pub left_pane_width_px: f64,
    pub right_pane_open: bool,
    pub right_pane_width_px: f64,
    pub view_mode: String,
    pub rotation: i32,
    pub updated_at: String,
}

#[derive(Clone)]
pub struct Database {
    pub(crate) conn: Arc<Mutex<Connection>>,
    #[allow(dead_code)]
    pub(crate) app_dir: PathBuf,
}

/// Documents reference collections by name, so renaming (`Some`) or deleting
/// (`None`) one rewrites every document that lists it, including removed and
/// archived ones. Names match exactly.
fn replace_in_document_collections(
    conn: &Connection,
    old_name: &str,
    new_name: Option<&str>,
) -> Result<(), String> {
    let rows: Vec<(String, String)> = {
        let mut stmt = conn
            .prepare("SELECT id, collections FROM documents")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<_>>()
            .map_err(|e| e.to_string())?;
        rows
    };
    for (document_id, json) in rows {
        // A value that is not a list of names cannot reference the collection.
        let Ok(names) = serde_json::from_str::<Vec<String>>(&json) else {
            continue;
        };
        if !names.iter().any(|name| name == old_name) {
            continue;
        }
        let mut updated: Vec<String> = Vec::with_capacity(names.len());
        for name in names {
            let name = if name == old_name {
                new_name.map(str::to_string)
            } else {
                Some(name)
            };
            if let Some(name) = name {
                if !updated.contains(&name) {
                    updated.push(name);
                }
            }
        }
        let updated_json = serde_json::to_string(&updated).map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE documents SET collections = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?2",
            params![updated_json, document_id],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

const DOCUMENT_SELECT_COLS: &str = "id, title, filepath, sha256_hash, page_count, created_at, updated_at, provenance, is_favourite, is_archived, last_opened_at, tags, collections, author, subject, keywords, creation_date, doi, isbn, ownership_mode, original_filepath, removed_at";

fn map_row_to_document(row: &rusqlite::Row<'_>) -> rusqlite::Result<Document> {
    let is_fav_int: i32 = row.get(8).unwrap_or(0);
    let is_arch_int: i32 = row.get(9).unwrap_or(0);
    let tags_json: String = row.get(11).unwrap_or_else(|_| "[]".into());
    let collections_json: String = row.get(12).unwrap_or_else(|_| "[]".into());

    Ok(Document {
        id: row.get(0)?,
        title: row.get(1)?,
        filepath: row.get(2)?,
        sha256_hash: row.get(3)?,
        page_count: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
        provenance: row.get(7)?,
        is_favourite: is_fav_int != 0,
        is_archived: is_arch_int != 0,
        last_opened_at: row.get(10)?,
        tags: serde_json::from_str(&tags_json).unwrap_or_default(),
        collections: serde_json::from_str(&collections_json).unwrap_or_default(),
        author: row.get(13)?,
        subject: row.get(14)?,
        keywords: row.get(15)?,
        creation_date: row.get(16)?,
        doi: row.get(17)?,
        isbn: row.get(18)?,
        ownership_mode: row.get(19).unwrap_or_else(|_| "open_in_place".into()),
        original_filepath: row.get(20).unwrap_or(None),
        removed_at: row.get(21).unwrap_or(None),
    })
}

/// Moves a legacy `app-data/mereth_reader.db` (and any `-wal`/`-shm`
/// sidecars) into `app-data/db/` per the PRD §15.4 layout. No-op when the new
/// path already exists or no legacy file is present. The move happens before
/// the connection opens so SQLite never sees a partially relocated database.
fn relocate_legacy_database(app_dir: &Path, new_db_path: &Path) -> Result<(), String> {
    if new_db_path.exists() {
        return Ok(());
    }
    let legacy = app_dir.join("mereth_reader.db");
    if !legacy.exists() {
        return Ok(());
    }
    let db_dir = new_db_path.parent().ok_or("Invalid database directory")?;
    fs::create_dir_all(db_dir).map_err(|e| e.to_string())?;
    fs::rename(&legacy, new_db_path)
        .map_err(|e| format!("Failed to relocate legacy database: {e}"))?;
    for suffix in ["-wal", "-shm"] {
        let legacy_side = app_dir.join(format!("mereth_reader.db{suffix}"));
        if legacy_side.exists() {
            let new_side = db_dir.join(format!("mereth_reader.db{suffix}"));
            let _ = fs::rename(&legacy_side, &new_side);
        }
    }
    Ok(())
}

impl Database {
    pub fn new(app_dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(app_dir).map_err(|e| e.to_string())?;
        let db_dir = app_dir.join("db");
        fs::create_dir_all(&db_dir).map_err(|e| e.to_string())?;
        let db_path = db_dir.join("mereth_reader.db");

        // PRD §15.4 places the database under `app-data/db/`. Very early builds
        // (R0.3 era) stored it at `app-data/mereth_reader.db`; relocate such a
        // legacy file (and any WAL sidecars) so existing profiles are preserved
        // and every file stays under the documented layout (task 3.1).
        relocate_legacy_database(app_dir, &db_path)?;

        // Detect whether the database file already existed BEFORE we open/create it.
        let db_existed = db_path.exists();
        if db_existed {
            // Before the writable open, which could itself change the files.
            migrations::check_schema_is_supported(&db_path).map_err(|e| e.to_string())?;
        }
        let mut conn = Connection::open(&db_path).map_err(|e| e.to_string())?;

        run_migrations(&mut conn, &db_dir, db_existed).map_err(|e| e.to_string())?;

        let db = Database {
            conn: Arc::new(Mutex::new(conn)),
            app_dir: app_dir.to_path_buf(),
        };

        // FR-9.7 crash recovery: remove asset files orphaned by a process kill
        // between the file write and the DB transaction commit in
        // `create_area_capture`. This runs at every startup so an orphaned bitmap
        // never survives past the next open.
        db.reconcile_orphaned_asset_files(&db.app_dir)?;

        // Knowledge trash is recoverable for 30 days. Enforce retention at
        // startup as well as when notes are listed, so cleanup does not depend
        // on the user opening the Trash view.
        db.purge_expired_trashed_notes()?;

        Ok(db)
    }

    pub fn in_memory() -> Result<Self, String> {
        let mut conn = Connection::open_in_memory().map_err(|e| e.to_string())?;
        let temp_dir = tempfile::tempdir().map_err(|e| e.to_string())?;

        run_migrations(&mut conn, temp_dir.path(), false).map_err(|e| e.to_string())?;

        Ok(Database {
            conn: Arc::new(Mutex::new(conn)),
            app_dir: temp_dir.path().to_path_buf(),
        })
    }

    pub fn get_documents(&self) -> Result<Vec<Document>, String> {
        let conn = self.conn.lock().unwrap();
        let query = format!(
            "SELECT {} FROM documents WHERE removed_at IS NULL",
            DOCUMENT_SELECT_COLS
        );
        let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;

        let docs = stmt
            .query_map([], map_row_to_document)
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(docs)
    }

    pub fn diagnostic_counts(&self) -> Result<DiagnosticCounts, String> {
        let conn = self.conn.lock().unwrap();
        let count = |table: &str| -> Result<i64, String> {
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .map_err(|error| error.to_string())
        };
        Ok(DiagnosticCounts {
            document_count: count("documents")?,
            annotation_count: count("annotations")?,
            note_count: count("notes")?,
            review_prompt_count: count("review_prompts")?,
            review_event_count: count("review_events")?,
        })
    }

    pub fn add_document(&self, doc: Document) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        let tags_json = serde_json::to_string(&doc.tags).unwrap_or_else(|_| "[]".into());
        let collections_json =
            serde_json::to_string(&doc.collections).unwrap_or_else(|_| "[]".into());

        conn
      .execute(
        "INSERT INTO documents (
          id, title, filepath, sha256_hash, page_count, created_at, updated_at, provenance,
          author, subject, keywords, creation_date, doi, isbn, is_favourite, is_archived,
          last_opened_at, tags, collections, ownership_mode, original_filepath, removed_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
        params![
          doc.id,
          doc.title,
          doc.filepath,
          doc.sha256_hash,
          doc.page_count,
          doc.created_at,
          doc.updated_at,
          doc.provenance,
          doc.author,
          doc.subject,
          doc.keywords,
          doc.creation_date,
          doc.doi,
          doc.isbn,
          if doc.is_favourite { 1 } else { 0 },
          if doc.is_archived { 1 } else { 0 },
          doc.last_opened_at,
          tags_json,
          collections_json,
          doc.ownership_mode,
          doc.original_filepath,
          doc.removed_at,
        ],
      )
      .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_document_by_hash(&self, sha256_hash: &str) -> Result<Option<Document>, String> {
        let conn = self.conn.lock().unwrap();
        let query = format!(
            "SELECT {} FROM documents WHERE sha256_hash = ?1 LIMIT 1",
            DOCUMENT_SELECT_COLS
        );
        let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;

        let mut rows = stmt
            .query_map(params![sha256_hash], map_row_to_document)
            .map_err(|e| e.to_string())?;

        if let Some(row_res) = rows.next() {
            let doc = row_res.map_err(|e| e.to_string())?;
            Ok(Some(doc))
        } else {
            Ok(None)
        }
    }

    pub fn get_document_by_id(&self, id: &str) -> Result<Option<Document>, String> {
        let conn = self.conn.lock().unwrap();
        let query = format!(
            "SELECT {} FROM documents WHERE id = ?1 LIMIT 1",
            DOCUMENT_SELECT_COLS
        );
        let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;

        let mut rows = stmt
            .query_map(params![id], map_row_to_document)
            .map_err(|e| e.to_string())?;

        if let Some(row_res) = rows.next() {
            let doc = row_res.map_err(|e| e.to_string())?;
            Ok(Some(doc))
        } else {
            Ok(None)
        }
    }

    pub fn update_document_metadata(&self, doc: Document) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        let tags_json = serde_json::to_string(&doc.tags).unwrap_or_else(|_| "[]".into());
        let collections_json =
            serde_json::to_string(&doc.collections).unwrap_or_else(|_| "[]".into());

        conn.execute(
            "UPDATE documents SET
        title = ?1,
        author = ?2,
        subject = ?3,
        keywords = ?4,
        creation_date = ?5,
        doi = ?6,
        isbn = ?7,
        is_favourite = ?8,
        is_archived = ?9,
        tags = ?10,
        collections = ?11,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?12",
            params![
                doc.title,
                doc.author,
                doc.subject,
                doc.keywords,
                doc.creation_date,
                doc.doi,
                doc.isbn,
                if doc.is_favourite { 1 } else { 0 },
                if doc.is_archived { 1 } else { 0 },
                tags_json,
                collections_json,
                doc.id,
            ],
        )
        .map_err(|e| e.to_string())?;

        Ok(())
    }

    pub fn toggle_favourite(&self, id: &str, is_favourite: bool) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
      "UPDATE documents SET is_favourite = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?2",
      params![if is_favourite { 1 } else { 0 }, id],
    ).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn toggle_archive(&self, id: &str, is_archived: bool) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
      "UPDATE documents SET is_archived = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?2",
      params![if is_archived { 1 } else { 0 }, id],
    ).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn update_last_opened(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
      "UPDATE documents SET last_opened_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?1",
      params![id],
    ).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_collections(&self) -> Result<Vec<CollectionRecord>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT id, name, description, created_at FROM collections ORDER BY name ASC")
            .map_err(|e| e.to_string())?;

        let collections = stmt
            .query_map([], |row| {
                Ok(CollectionRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    description: row.get(2)?,
                    created_at: row.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(collections)
    }

    pub fn add_collection(&self, collection: CollectionRecord) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO collections (id, name, description, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![
                collection.id,
                collection.name,
                collection.description,
                collection.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn rename_collection(&self, id: &str, new_name: &str) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let old_name: String = tx
            .query_row(
                "SELECT name FROM collections WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .map_err(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => format!("Collection not found: {id}"),
                other => other.to_string(),
            })?;
        // Same case-insensitive rule as creating a collection. SQLite's lower()
        // is ASCII only, so the comparison is made here. A change of case to the
        // collection's own name is allowed even if older data already holds
        // another spelling of it; an exact duplicate never is.
        let new_name = new_name.trim();
        let folded = new_name.to_lowercase();
        let case_only = folded == old_name.to_lowercase();
        let others: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT name FROM collections WHERE id != ?1")
                .map_err(|e| e.to_string())?;
            let others = stmt
                .query_map(params![id], |row| row.get(0))
                .map_err(|e| e.to_string())?
                .collect::<rusqlite::Result<_>>()
                .map_err(|e| e.to_string())?;
            others
        };
        if others
            .iter()
            .any(|other| other == new_name || (!case_only && other.to_lowercase() == folded))
        {
            return Err(format!("A collection named \"{new_name}\" already exists."));
        }
        tx.execute(
            "UPDATE collections SET name = ?1 WHERE id = ?2",
            params![new_name, id],
        )
        .map_err(|e| e.to_string())?;

        if old_name != new_name {
            replace_in_document_collections(&tx, &old_name, Some(new_name))?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn delete_collection(&self, id: &str) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let name: Option<String> = tx
            .query_row(
                "SELECT name FROM collections WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(name) = name else {
            return Ok(());
        };
        tx.execute("DELETE FROM collections WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        replace_in_document_collections(&tx, &name, None)?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn update_document_filepath(
        &self,
        id: &str,
        new_filepath: &str,
        new_hash: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        if let Some(hash) = new_hash {
            conn.execute(
        "UPDATE documents SET filepath = ?1, sha256_hash = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?3",
        params![new_filepath, hash, id],
      )
      .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
        "UPDATE documents SET filepath = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?2",
        params![new_filepath, id],
      )
      .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn delete_document(&self, id: &str) -> Result<(), String> {
        self.delete_document_with_note_policy(id, false)
    }

    /// Permanently removes a document and its owned data while optionally
    /// retaining source notes as detached notes.
    pub fn delete_document_with_note_policy(
        &self,
        id: &str,
        keep_notes: bool,
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        if keep_notes {
            tx.execute(
                "UPDATE notes SET document_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE document_id = ?1",
                params![id],
            ).map_err(|e| e.to_string())?;
        }
        // A review prompt whose every source is about to be deleted goes with
        // its history and schedule (both cascade). The foreign keys alone would
        // null both sources and violate the prompt's "has a source" CHECK.
        // Source notes still attached here are the ones being deleted.
        tx.execute(
            "WITH doomed_annotations AS (SELECT id FROM annotations WHERE document_id = ?1),
                  doomed_notes AS (SELECT id FROM notes WHERE document_id = ?1)
             DELETE FROM review_prompts
             WHERE (annotation_id IS NOT NULL OR note_id IS NOT NULL)
               AND (annotation_id IS NULL OR annotation_id IN (SELECT id FROM doomed_annotations))
               AND (note_id IS NULL OR note_id IN (SELECT id FROM doomed_notes))",
            params![id],
        )
        .map_err(|e| e.to_string())?;
        // The full-text index is a virtual table, so no foreign key clears it.
        tx.execute(
            "DELETE FROM fts_document_text WHERE document_id = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;
        let rows_affected = tx
            .execute("DELETE FROM documents WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        if rows_affected == 0 {
            return Err(format!("Document not found: {id}"));
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn remove_document(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        let changed = conn.execute(
      "UPDATE documents SET removed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?1 AND removed_at IS NULL",
      params![id],
    ).map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err(format!("Document not found or already removed: {id}"));
        }
        Ok(())
    }

    pub fn restore_document(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        let changed = conn.execute(
      "UPDATE documents SET removed_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?1 AND removed_at IS NOT NULL",
      params![id],
    ).map_err(|e| e.to_string())?;
        if changed == 0 {
            return Err(format!("Removed document not found: {id}"));
        }
        Ok(())
    }

    pub fn get_removed_documents(&self) -> Result<Vec<Document>, String> {
        let conn = self.conn.lock().unwrap();
        let query = format!(
            "SELECT {} FROM documents WHERE removed_at IS NOT NULL ORDER BY removed_at DESC",
            DOCUMENT_SELECT_COLS
        );
        let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
        let documents = stmt
            .query_map([], map_row_to_document)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();
        Ok(documents)
    }

    pub fn get_pages(&self, document_id: &str) -> Result<Vec<Page>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
      .prepare(
        "SELECT id, document_id, page_number, width, height, text_content, created_at, provenance
         FROM pages WHERE document_id = ?1 ORDER BY page_number ASC",
      )
      .map_err(|e| e.to_string())?;

        let pages = stmt
            .query_map(params![document_id], |row| {
                Ok(Page {
                    id: row.get(0)?,
                    document_id: row.get(1)?,
                    page_number: row.get(2)?,
                    width: row.get(3)?,
                    height: row.get(4)?,
                    text_content: row.get(5)?,
                    created_at: row.get(6)?,
                    provenance: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(pages)
    }

    pub fn get_pages_for_version(
        &self,
        document_id: &str,
        version_hash: &str,
    ) -> Result<Vec<Page>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
      "SELECT id, document_id, page_number, width, height, text_content, created_at, provenance
       FROM pages WHERE document_id = ?1 AND version_hash = ?2 ORDER BY page_number ASC",
    ).map_err(|e| e.to_string())?;
        let pages = stmt
            .query_map(params![document_id, version_hash], |row| {
                Ok(Page {
                    id: row.get(0)?,
                    document_id: row.get(1)?,
                    page_number: row.get(2)?,
                    width: row.get(3)?,
                    height: row.get(4)?,
                    text_content: row.get(5)?,
                    created_at: row.get(6)?,
                    provenance: row.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();
        Ok(pages)
    }

    /// U20: drops all cached page text for one document version so indexing can
    /// rebuild from scratch (corrupt-cache recovery path).
    pub fn delete_pages_for_version(
        &self,
        document_id: &str,
        version_hash: &str,
    ) -> Result<usize, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let changed = tx
            .execute(
                "DELETE FROM pages WHERE document_id = ?1 AND version_hash = ?2",
                params![document_id, version_hash],
            )
            .map_err(|e| e.to_string())?;
        // The FTS table intentionally contains only the document's current
        // source version. Clear it with the active cache so a failed or
        // cancelled rebuild cannot keep serving stale text. Removing an older
        // cached version must not disturb the current search index.
        tx.execute(
            "DELETE FROM fts_document_text
             WHERE document_id = ?1
               AND EXISTS (
                 SELECT 1 FROM documents
                 WHERE id = ?1 AND sha256_hash = ?2
               )",
            params![document_id, version_hash],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(changed)
    }

    pub fn upsert_page_for_version(&self, page: Page, version_hash: &str) -> Result<(), String> {
        self.upsert_pages_for_version(vec![page], version_hash)
    }

    pub fn upsert_pages_for_version(
        &self,
        pages: Vec<Page>,
        version_hash: &str,
    ) -> Result<(), String> {
        if version_hash.trim().is_empty() {
            return Err("Version hash is required".into());
        }
        if pages.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        for page in pages {
            tx.execute(
        "INSERT INTO pages (id, document_id, page_number, width, height, text_content, created_at, provenance, version_hash)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(document_id, version_hash, page_number) DO UPDATE SET
           text_content = excluded.text_content, width = excluded.width, height = excluded.height,
           created_at = excluded.created_at, provenance = excluded.provenance",
        params![page.id, page.document_id, page.page_number, page.width, page.height,
          page.text_content, page.created_at, page.provenance, version_hash],
      ).map_err(|e| e.to_string())?;
            let is_current_version: bool = tx
                .query_row(
                    "SELECT EXISTS(
                       SELECT 1 FROM documents WHERE id = ?1 AND sha256_hash = ?2
                     )",
                    params![page.document_id, version_hash],
                    |row| row.get(0),
                )
                .map_err(|e| e.to_string())?;
            if is_current_version {
                tx.execute(
                    "DELETE FROM fts_document_text WHERE document_id = ?1 AND page_number = ?2",
                    params![page.document_id, page.page_number],
                )
                .map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO fts_document_text (document_id, page_number, text_content, provenance) VALUES (?1, ?2, ?3, ?4)",
                    params![page.document_id, page.page_number, page.text_content, page.provenance],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_page(&self, page: Page) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        // Insert the page row and its FTS index entry atomically: a failure between
        // the two would otherwise leave search silently missing the page until a
        // full index rebuild is triggered.
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
      "INSERT INTO pages (id, document_id, page_number, width, height, text_content, created_at, provenance, version_hash)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, (SELECT sha256_hash FROM documents WHERE id = ?2))",
      params![
        page.id,
        page.document_id,
        page.page_number,
        page.width,
        page.height,
        page.text_content,
        page.created_at,
        page.provenance
      ],
    )
    .map_err(|e| e.to_string())?;

        tx.execute(
            "INSERT INTO fts_document_text (document_id, page_number, text_content, provenance)
       VALUES (?1, ?2, ?3, ?4)",
            params![
                page.document_id,
                page.page_number,
                page.text_content,
                page.provenance
            ],
        )
        .map_err(|e| e.to_string())?;

        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_job(&self, job: Job) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO jobs (id, job_type, status, payload, error, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                job.id,
                job.job_type,
                job.status,
                job.payload,
                job.error,
                job.created_at,
                job.updated_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_jobs(&self) -> Result<Vec<Job>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT id, job_type, status, payload, error, created_at, updated_at FROM jobs",
            )
            .map_err(|e| e.to_string())?;

        let jobs = stmt
            .query_map([], |row| {
                Ok(Job {
                    id: row.get(0)?,
                    job_type: row.get(1)?,
                    status: row.get(2)?,
                    payload: row.get(3)?,
                    error: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(jobs)
    }

    /// Updates a job's status and error. `updated_at` is sourced from SQLite
    /// (`strftime('%Y-%m-%dT%H:%M:%SZ','now')`) so it always reflects the real
    /// wall clock at write time — never a frozen literal.
    pub fn update_job(&self, id: &str, status: &str, error: Option<String>) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn
      .execute(
        "UPDATE jobs SET status = ?1, error = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?3",
        params![status, error, id],
      )
      .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<Vec<Setting>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT key, value, updated_at FROM settings")
            .map_err(|e| e.to_string())?;

        let settings = stmt
            .query_map([], |row| {
                Ok(Setting {
                    key: row.get(0)?,
                    value: row.get(1)?,
                    updated_at: row.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(settings)
    }

    /// Upserts a setting. `updated_at` is sourced from SQLite at write time
    /// (`strftime('%Y-%m-%dT%H:%M:%SZ','now')`) — never a frozen literal.
    pub fn update_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO settings (key, value, updated_at)
         VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%SZ','now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn rebuild_fts_index(&self) -> Result<usize, String> {
        let mut conn = self.conn.lock().unwrap();
        // Wipe and refill the FTS index inside a single transaction so a mid-rebuild
        // failure rolls back to the pre-rebuild index instead of leaving it empty.
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        tx.execute("DELETE FROM fts_document_text", [])
            .map_err(|e| e.to_string())?;

        let count: usize = tx
            .execute(
                "INSERT INTO fts_document_text (document_id, page_number, text_content, provenance)
         SELECT p.document_id, p.page_number, p.text_content, p.provenance
         FROM pages p JOIN documents d ON d.id = p.document_id AND d.sha256_hash = p.version_hash",
                [],
            )
            .map_err(|e| e.to_string())?;

        tx.commit().map_err(|e| e.to_string())?;

        Ok(count)
    }

    pub fn search_fts(&self, query: &str) -> Result<Vec<(String, i32, String)>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT document_id, page_number, text_content
         FROM fts_document_text WHERE fts_document_text MATCH ?1",
            )
            .map_err(|e| e.to_string())?;

        let results = stmt
            .query_map(params![query], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(results)
    }

    pub fn get_cached_page_numbers_for_version(
        &self,
        document_id: &str,
        version_hash: &str,
    ) -> Result<Vec<i32>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT page_number
                 FROM pages
                 WHERE document_id = ?1 AND version_hash = ?2
                 ORDER BY page_number ASC",
            )
            .map_err(|e| e.to_string())?;

        let results = stmt
            .query_map(params![document_id, version_hash], |row| row.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        Ok(results)
    }

    pub fn search_document_text(
        &self,
        document_id: &str,
        version_hash: &str,
        query: &str,
    ) -> Result<Vec<(i32, String)>, String> {
        let raw_query = query.trim();
        if raw_query.is_empty() {
            return Ok(Vec::new());
        }

        let conn = self.conn.lock().unwrap();

        // Use FTS5 as an accelerator, but never as a completeness gate. FTS token
        // matching can miss valid substring results (for example, `tract` inside
        // `contract`), so merge it with the substring scan below.
        let mut matches = std::collections::BTreeMap::<i32, String>::new();
        let fts_query = format!("\"{}\"", raw_query.replace('"', "\"\""));
        if let Ok(mut stmt) = conn.prepare(
            "SELECT p.page_number, p.text_content
             FROM pages p
             JOIN fts_document_text fts ON fts.document_id = p.document_id AND fts.page_number = p.page_number
             WHERE p.document_id = ?1 AND p.version_hash = ?2 AND fts_document_text MATCH ?3
             ORDER BY p.page_number ASC",
        ) {
            if let Ok(rows) = stmt.query_map(params![document_id, version_hash, fts_query], |row| {
                Ok((row.get(0)?, row.get(1)?))
            }) {
                for (page_number, text_content) in rows.filter_map(Result::ok) {
                    matches.insert(page_number, text_content);
                }
            }
        }

        // The substring scan is strictly scoped to document_id AND version_hash.
        // Inserting into the same map deduplicates FTS hits and keeps page order.
        let mut fallback_stmt = conn
            .prepare(
                "SELECT page_number, text_content
                 FROM pages
                 WHERE document_id = ?1 AND version_hash = ?2 AND instr(lower(text_content), lower(?3)) > 0
                 ORDER BY page_number ASC",
            )
            .map_err(|e| e.to_string())?;

        let fallback_results = fallback_stmt
            .query_map(params![document_id, version_hash, raw_query], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .map_err(|e| e.to_string())?;

        for (page_number, text_content) in fallback_results.filter_map(Result::ok) {
            matches.insert(page_number, text_content);
        }

        Ok(matches.into_iter().collect())
    }

    pub fn save_reading_session(&self, session: &ReadingSession) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        let left_open_int = if session.left_pane_open { 1 } else { 0 };
        let right_open_int = if session.right_pane_open { 1 } else { 0 };

        conn.execute(
            "INSERT INTO reading_sessions (
          document_id, current_page, zoom_mode, zoom_scale, scroll_top_px,
          left_pane_open, left_pane_width_px, right_pane_open, right_pane_width_px,
          view_mode, rotation, updated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
        ON CONFLICT(document_id) DO UPDATE SET
          current_page = excluded.current_page,
          zoom_mode = excluded.zoom_mode,
          zoom_scale = excluded.zoom_scale,
          scroll_top_px = excluded.scroll_top_px,
          left_pane_open = excluded.left_pane_open,
          left_pane_width_px = excluded.left_pane_width_px,
          right_pane_open = excluded.right_pane_open,
          right_pane_width_px = excluded.right_pane_width_px,
          view_mode = excluded.view_mode,
          rotation = excluded.rotation,
          updated_at = excluded.updated_at",
            params![
                session.document_id,
                session.current_page,
                session.zoom_mode,
                session.zoom_scale,
                session.scroll_top_px,
                left_open_int,
                session.left_pane_width_px,
                right_open_int,
                session.right_pane_width_px,
                session.view_mode,
                session.rotation,
                session.updated_at,
            ],
        )
        .map_err(|e| e.to_string())?;

        Ok(())
    }

    pub fn get_reading_session(&self, document_id: &str) -> Result<Option<ReadingSession>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT document_id, current_page, zoom_mode, zoom_scale, scroll_top_px,
                left_pane_open, left_pane_width_px, right_pane_open, right_pane_width_px,
                view_mode, rotation, updated_at
         FROM reading_sessions WHERE document_id = ?1 LIMIT 1",
            )
            .map_err(|e| e.to_string())?;

        let mut rows = stmt
            .query_map(params![document_id], |row| {
                let left_open_int: i32 = row.get(5)?;
                let right_open_int: i32 = row.get(7)?;
                Ok(ReadingSession {
                    document_id: row.get(0)?,
                    current_page: row.get(1)?,
                    zoom_mode: row.get(2)?,
                    zoom_scale: row.get(3)?,
                    scroll_top_px: row.get(4)?,
                    left_pane_open: left_open_int != 0,
                    left_pane_width_px: row.get(6)?,
                    right_pane_open: right_open_int != 0,
                    right_pane_width_px: row.get(8)?,
                    view_mode: row.get(9)?,
                    rotation: row.get(10)?,
                    updated_at: row.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?;

        if let Some(row_res) = rows.next() {
            let session = row_res.map_err(|e| e.to_string())?;
            Ok(Some(session))
        } else {
            Ok(None)
        }
    }
}

#[cfg(test)]
mod library_removal_tests;
#[cfg(test)]
mod restore_drill_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use tempfile::tempdir;
    use uuid::Uuid;

    #[test]
    fn test_wal_mode_and_fts5_support() {
        let db = Database::in_memory().unwrap();
        let conn = db.conn.lock().unwrap();

        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        // In-memory databases use memory journal mode, but schema checks pass
        assert!(!journal_mode.is_empty());

        // Verify fts5 virtual table exists
        let fts_check: i32 = conn
      .query_row(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='fts_document_text'",
        [],
        |r| r.get(0),
      )
      .unwrap();
        assert_eq!(fts_check, 1);
    }

    #[test]
    fn test_provenance_constraint_enforcement() {
        let db = Database::in_memory().unwrap();

        // Valid provenance should succeed
        let valid_doc = Document {
            id: Uuid::new_v4().to_string(),
            title: "Test Legal Doc".into(),
            filepath: "/path/to/doc.pdf".into(),
            sha256_hash: "a".repeat(64),
            page_count: 5,
            created_at: "2026-08-04T13:52:57Z".into(),
            updated_at: "2026-08-04T13:52:57Z".into(),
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
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        };
        assert!(db.add_document(valid_doc).is_ok());

        // Invalid provenance should fail CHECK constraint
        let invalid_doc = Document {
            id: Uuid::new_v4().to_string(),
            title: "Bad Doc".into(),
            filepath: "/path/to/bad.pdf".into(),
            sha256_hash: "b".repeat(64),
            page_count: 1,
            created_at: "2026-08-04T13:52:57Z".into(),
            updated_at: "2026-08-04T13:52:57Z".into(),
            provenance: "unauthorized_origin".into(),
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
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        };
        assert!(db.add_document(invalid_doc).is_err());
    }

    #[test]
    fn test_fts5_indexing_and_rebuild() {
        let db = Database::in_memory().unwrap();

        let doc_id = Uuid::new_v4().to_string();

        // A page references documents(id) via a foreign key, so the parent document
        // must exist before the page is inserted (foreign-key enforcement is on).
        let doc = Document {
            id: doc_id.clone(),
            title: "FTS Test Document".into(),
            filepath: "/tmp/fts-test.pdf".into(),
            sha256_hash: "deadbeef".into(),
            page_count: 1,
            created_at: "2026-08-04T13:52:57Z".into(),
            updated_at: "2026-08-04T13:52:57Z".into(),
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
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        };
        db.add_document(doc).unwrap();

        let page = Page {
            id: Uuid::new_v4().to_string(),
            document_id: doc_id.clone(),
            page_number: 1,
            width: 612.0,
            height: 792.0,
            text_content: "Plaintiffs motion for summary judgment regarding breach of contract"
                .into(),
            created_at: "2026-08-04T13:52:57Z".into(),
            provenance: "source_extracted".into(),
        };

        db.add_page(page.clone()).unwrap();

        // Search FTS5
        let results = db.search_fts("summary").unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].0, doc_id);

        // Rebuild index
        let count = db.rebuild_fts_index().unwrap();
        assert_eq!(count, 1);

        // Verify search still works after rebuild
        let results_after = db.search_fts("breach").unwrap();
        assert_eq!(results_after.len(), 1);

        // A non-empty FTS result must not suppress other pages that only match
        // by substring. `tract` is a token on page 2, but is embedded in
        // `contract` on page 1.
        db.add_page(Page {
            id: Uuid::new_v4().to_string(),
            document_id: doc_id.clone(),
            page_number: 2,
            width: 612.0,
            height: 792.0,
            text_content: "A tract discussing property law".into(),
            created_at: "2026-08-04T13:52:57Z".into(),
            provenance: "source_extracted".into(),
        })
        .unwrap();

        let document_results = db
            .search_document_text(&doc_id, "deadbeef", "tract")
            .unwrap();
        assert_eq!(
            document_results
                .iter()
                .map(|(page_number, _)| *page_number)
                .collect::<Vec<_>>(),
            vec![1, 2]
        );
    }

    #[test]
    fn test_versioned_page_text_cache_isolated_and_upserted() {
        let db = Database::in_memory().unwrap();
        let doc_id = Uuid::new_v4().to_string();
        db.add_document(Document {
            id: doc_id.clone(),
            title: "Versioned cache".into(),
            filepath: "/tmp/cache.pdf".into(),
            sha256_hash: "hash-v2".into(),
            page_count: 1,
            created_at: "2026-08-24T00:00:00Z".into(),
            updated_at: "2026-08-24T00:00:00Z".into(),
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
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        })
        .unwrap();
        let make_page = |id: &str, text: &str| Page {
            id: id.into(),
            document_id: doc_id.clone(),
            page_number: 1,
            width: 0.0,
            height: 0.0,
            text_content: text.into(),
            created_at: "2026-08-24T00:00:00Z".into(),
            provenance: "source_extracted".into(),
        };
        db.upsert_page_for_version(make_page("v1-page", "old bytes"), "hash-v1")
            .unwrap();
        db.upsert_page_for_version(make_page("v2-page", "new bytes"), "hash-v2")
            .unwrap();
        db.upsert_page_for_version(make_page("v2-page-retry", "new bytes refreshed"), "hash-v2")
            .unwrap();

        assert_eq!(
            db.get_pages_for_version(&doc_id, "hash-v1").unwrap()[0].text_content,
            "old bytes"
        );
        let current = db.get_pages_for_version(&doc_id, "hash-v2").unwrap();
        assert_eq!(current.len(), 1);
        assert_eq!(current[0].text_content, "new bytes refreshed");
        db.rebuild_fts_index().unwrap();
        assert!(
            db.search_fts("old").unwrap().is_empty(),
            "rebuild must exclude stale source versions"
        );
        assert_eq!(db.search_fts("refreshed").unwrap().len(), 1);

        // Corrupt-cache recovery is tightly scoped: a request for a different
        // document cannot evict this document's old version, and evicting the
        // old version leaves the current version intact.
        assert_eq!(
            db.delete_pages_for_version("other-document", "hash-v1")
                .unwrap(),
            0
        );
        assert_eq!(
            db.get_pages_for_version(&doc_id, "hash-v1").unwrap().len(),
            1
        );
        assert_eq!(db.delete_pages_for_version(&doc_id, "hash-v1").unwrap(), 1);
        assert!(db
            .get_pages_for_version(&doc_id, "hash-v1")
            .unwrap()
            .is_empty());
        assert_eq!(
            db.get_pages_for_version(&doc_id, "hash-v2").unwrap().len(),
            1
        );
        assert_eq!(
            db.search_fts("refreshed").unwrap().len(),
            1,
            "clearing an old version must preserve the current FTS index"
        );

        assert_eq!(db.delete_pages_for_version(&doc_id, "hash-v2").unwrap(), 1);
        assert!(
            db.search_fts("refreshed").unwrap().is_empty(),
            "clearing the current version must clear stale FTS rows atomically"
        );
    }

    #[test]
    fn test_no_backup_when_no_migration_needed() {
        // Regression for the audit finding "the .bak backup is overwritten on every
        // open, not just before a migration." Re-opening a database that is already
        // at the current migration version must NOT create or overwrite the backup.
        let dir = tempdir().unwrap();
        // Task 3.1 relocated the database into app-data/db/ (PRD §15.4).
        let db_path = dir.path().join("db").join("mereth_reader.db");
        let backup_path = dir
            .path()
            .join("db")
            .join("mereth_reader.db.pre-upgrade-v0.bak");

        // First creation: brand-new database, nothing to back up.
        {
            let _db = Database::new(dir.path()).unwrap();
            assert!(db_path.exists());
        }
        assert!(!backup_path.exists());

        // Re-open at the current version: no migration runs, so no backup.
        {
            let _db2 = Database::new(dir.path()).unwrap();
        }
        let backups = fs::read_dir(dir.path().join("db"))
            .unwrap()
            .filter(|e| e.as_ref().unwrap().path().extension() == Some("bak".as_ref()))
            .count();
        assert_eq!(backups, 0, "backup must not be created on a plain re-open");
    }

    #[test]
    fn test_backup_created_before_migration_of_existing_db() {
        // A backup IS expected — but only when a migration actually runs against an
        // existing database. Simulate a pre-migration database by dropping the
        // migration metadata and all schema tables, then re-open so migration 1
        // re-runs against the existing file.
        let dir = tempdir().unwrap();
        // Task 3.1 relocated the database into app-data/db/ (PRD §15.4).
        let db_path = dir.path().join("db").join("mereth_reader.db");
        let backup_path = dir
            .path()
            .join("db")
            .join("mereth_reader.db.pre-upgrade-v0.bak");

        // Create a valid current-version database first.
        {
            let _db = Database::new(dir.path()).unwrap();
        }
        assert!(!backup_path.exists());

        // Roll it back to a "version 0" state so the next open re-runs all
        // migrations (1..8). Children are dropped before parents; with no rows in
        // any table order is safe either way, but the FK graph stays intact.
        {
            let conn = Connection::open(&db_path).unwrap();
            for table in [
                "note_source_anchors",
                "fts_document_text",
                "exports",
                "review_schedule",
                "review_events",
                "review_prompts",
                "evidence_blocks",
                "note_links",
                "note_revisions",
                "notes",
                "annotation_assets",
                "annotations",
                "reading_sessions",
                "pages",
                "document_versions",
                "documents",
                "collections",
                "jobs",
                "settings",
                "migration_metadata",
            ] {
                conn.execute(&format!("DROP TABLE IF EXISTS {table}"), [])
                    .unwrap();
            }
        }

        // Re-open: the file already exists and current_version is 0, so a backup of
        // the pre-migration file must be taken before migration 1 runs.
        {
            let _db = Database::new(dir.path()).unwrap();
        }
        assert!(
            backup_path.exists(),
            "backup must be created before a migration runs on an existing db"
        );
    }

    #[test]
    fn test_jobs_and_settings_workflow() {
        let db = Database::in_memory().unwrap();

        let job = Job {
            id: "job-1".into(),
            job_type: "ocr_page".into(),
            status: "pending".into(),
            payload: "{\"page\": 1}".into(),
            error: None,
            created_at: "2026-08-04T13:52:57Z".into(),
            updated_at: "2026-08-04T13:52:57Z".into(),
        };
        db.add_job(job).unwrap();

        db.update_job("job-1", "completed", None).unwrap();
        let jobs = db.get_jobs().unwrap();
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].status, "completed");
        // updated_at must be a real RFC3339-ish timestamp, not the frozen literal.
        assert!(jobs[0].updated_at.ends_with('Z'));
        assert_ne!(jobs[0].updated_at, "2026-08-04T13:52:57Z");

        db.update_setting("theme", "dark").unwrap();
        let settings = db.get_settings().unwrap();
        assert_eq!(settings.len(), 1);
        assert_eq!(settings[0].value, "dark");
        assert!(settings[0].updated_at.ends_with('Z'));
        assert_ne!(settings[0].updated_at, "2026-08-04T13:52:57Z");

        // Upsert path: updating the same key changes the value and timestamp.
        db.update_setting("theme", "light").unwrap();
        let settings_after = db.get_settings().unwrap();
        assert_eq!(settings_after.len(), 1);
        assert_eq!(settings_after[0].value, "light");
    }

    #[test]
    fn test_document_metadata_and_collections() {
        let db = Database::in_memory().unwrap();

        let doc_id = Uuid::new_v4().to_string();
        let mut doc = Document {
            id: doc_id.clone(),
            title: "Sample Legal Article".into(),
            filepath: "/docs/sample.pdf".into(),
            sha256_hash: "c".repeat(64),
            page_count: 10,
            created_at: "2026-08-06T05:39:01Z".into(),
            updated_at: "2026-08-06T05:39:01Z".into(),
            provenance: "source_extracted".into(),
            author: Some("Jane Doe".into()),
            subject: Some("Contract Law".into()),
            keywords: Some("legal, contract, summary".into()),
            creation_date: Some("2026-01-01".into()),
            doi: Some("10.1000/182".into()),
            isbn: Some("978-3-16-148410-0".into()),
            is_favourite: true,
            is_archived: false,
            last_opened_at: None,
            tags: vec!["Law".into(), "Reference".into()],
            collections: vec!["Legal Research".into()],
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        };

        db.add_document(doc.clone()).unwrap();

        let fetched = db.get_document_by_id(&doc_id).unwrap().unwrap();
        assert_eq!(fetched.author, Some("Jane Doe".into()));
        assert_eq!(fetched.doi, Some("10.1000/182".into()));
        assert!(fetched.is_favourite);
        assert_eq!(fetched.tags, vec!["Law", "Reference"]);

        // Update metadata
        doc.title = "Updated Legal Title".into();
        doc.author = Some("John Smith".into());
        doc.tags.push("Urgent".into());
        db.update_document_metadata(doc).unwrap();

        let updated = db.get_document_by_id(&doc_id).unwrap().unwrap();
        assert_eq!(updated.title, "Updated Legal Title");
        assert_eq!(updated.author, Some("John Smith".into()));
        assert_eq!(updated.tags, vec!["Law", "Reference", "Urgent"]);

        // Collection record CRUD
        let col_id = Uuid::new_v4().to_string();
        let collection = CollectionRecord {
            id: col_id.clone(),
            name: "Legal Research".into(),
            description: Some("Research papers on contract law".into()),
            created_at: "2026-08-06T05:39:01Z".into(),
        };
        db.add_collection(collection).unwrap();

        let collections = db.get_collections().unwrap();
        assert_eq!(collections.len(), 1);
        assert_eq!(collections[0].name, "Legal Research");

        db.rename_collection(&col_id, "Advanced Legal Research")
            .unwrap();
        let renamed = db.get_collections().unwrap();
        assert_eq!(renamed[0].name, "Advanced Legal Research");

        db.delete_collection(&col_id).unwrap();
        let after_del = db.get_collections().unwrap();
        assert_eq!(after_del.len(), 0);
    }

    #[test]
    fn test_rename_collection_renames_document_references() {
        let db = Database::in_memory().unwrap();
        for (id, name) in [("c1", "Old"), ("c2", "Other")] {
            db.add_collection(CollectionRecord {
                id: id.into(),
                name: name.into(),
                description: None,
                created_at: "2026-01-01T00:00:00Z".into(),
            })
            .unwrap();
        }
        let add = |id: &str, names: &[&str], archived: bool, removed: bool| {
            let doc: Document = serde_json::from_value(serde_json::json!({
                "id": id, "title": id, "filepath": format!("/{id}.pdf"),
                "sha256_hash": id, "page_count": 1,
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
                "provenance": "user_authored", "is_archived": archived,
                "collections": names,
                "removed_at": removed.then_some("2026-01-02T00:00:00Z"),
            }))
            .unwrap();
            db.add_document(doc).unwrap();
        };
        add("plain", &["Old", "Other"], false, false);
        add("archived", &["Old"], true, false);
        add("removed", &["Old"], false, true);
        // "New" can linger on a document after that collection was deleted.
        add("merged", &["New", "Other", "Old"], false, false);
        add("unrelated", &["Older"], false, false);
        let names = |id: &str| db.get_document_by_id(id).unwrap().unwrap().collections;

        // A duplicate name fails and changes nothing.
        assert!(db.rename_collection("c1", "Other").is_err());
        assert!(db.rename_collection("missing", "New").is_err());
        assert_eq!(names("plain"), vec!["Old", "Other"]);
        assert!(db
            .get_collections()
            .unwrap()
            .iter()
            .any(|c| c.name == "Old"));

        db.rename_collection("c1", "New").unwrap();
        assert_eq!(names("plain"), vec!["New", "Other"]);
        assert_eq!(names("archived"), vec!["New"]);
        assert_eq!(names("removed"), vec!["New"]);
        assert_eq!(names("merged"), vec!["New", "Other"]);
        assert_eq!(names("unrelated"), vec!["Older"]);
    }

    #[test]
    fn test_rename_collection_rolls_back_when_a_document_update_fails() {
        let db = Database::in_memory().unwrap();
        db.add_collection(CollectionRecord {
            id: "c1".into(),
            name: "Old".into(),
            description: None,
            created_at: "2026-01-01T00:00:00Z".into(),
        })
        .unwrap();
        let doc: Document = serde_json::from_value(serde_json::json!({
            "id": "d1", "title": "d1", "filepath": "/d1.pdf", "sha256_hash": "d1",
            "page_count": 1, "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z", "provenance": "user_authored",
            "collections": ["Old"],
        }))
        .unwrap();
        db.add_document(doc).unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "CREATE TRIGGER block_rename BEFORE UPDATE ON documents
                 BEGIN SELECT RAISE(ABORT, 'blocked'); END;",
            )
            .unwrap();

        assert!(db.rename_collection("c1", "New").is_err());
        assert_eq!(db.get_collections().unwrap()[0].name, "Old");
    }

    fn add_named_collection(db: &Database, id: &str, name: &str) {
        db.add_collection(CollectionRecord {
            id: id.into(),
            name: name.into(),
            description: None,
            created_at: "2026-01-01T00:00:00Z".into(),
        })
        .unwrap();
    }

    fn collection_name(db: &Database, id: &str) -> String {
        let all = db.get_collections().unwrap();
        all.into_iter().find(|c| c.id == id).unwrap().name
    }

    fn add_member(db: &Database, id: &str, names: &[&str], archived: bool, removed: bool) {
        let doc: Document = serde_json::from_value(serde_json::json!({
            "id": id, "title": id, "filepath": format!("/{id}.pdf"),
            "sha256_hash": id, "page_count": 1,
            "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
            "provenance": "user_authored", "is_archived": archived,
            "collections": names,
            "removed_at": removed.then_some("2026-01-02T00:00:00Z"),
        }))
        .unwrap();
        db.add_document(doc).unwrap();
    }

    #[test]
    fn test_rename_collection_rejects_case_duplicates() {
        let db = Database::in_memory().unwrap();
        add_named_collection(&db, "c1", "Bio");
        add_named_collection(&db, "c2", "Chem");
        add_named_collection(&db, "c3", "\u{c9}tude");

        for taken in ["bio", "  BIO  ", "\u{e9}TUDE"] {
            let error = db.rename_collection("c2", taken).unwrap_err();
            assert!(error.contains("already exists"), "{error}");
            assert_eq!(collection_name(&db, "c2"), "Chem");
        }

        db.rename_collection("c1", "BIO").unwrap();
        assert_eq!(collection_name(&db, "c1"), "BIO");
    }

    #[test]
    fn test_rename_collection_tolerates_existing_case_duplicates() {
        let db = Database::in_memory().unwrap();
        add_named_collection(&db, "c1", "Bio");
        add_named_collection(&db, "c2", "bio");

        db.rename_collection("c2", "bio").unwrap();
        db.rename_collection("c2", "BIO").unwrap();
        let error = db.rename_collection("c2", "Bio").unwrap_err();
        assert!(error.contains("already exists"), "{error}");
        db.rename_collection("c2", "Biology").unwrap();
        assert_eq!(collection_name(&db, "c1"), "Bio");
        assert_eq!(collection_name(&db, "c2"), "Biology");
    }

    #[test]
    fn test_delete_collection_removes_document_references() {
        let db = Database::in_memory().unwrap();
        add_named_collection(&db, "c1", "Bio");
        add_named_collection(&db, "c2", "bio");
        add_named_collection(&db, "c3", "Other");
        add_member(&db, "plain", &["Bio", "Other"], false, false);
        add_member(&db, "archived", &["Bio"], true, false);
        add_member(&db, "removed", &["Bio"], false, true);
        add_member(&db, "twin", &["bio"], false, false);
        let names = |id: &str| db.get_document_by_id(id).unwrap().unwrap().collections;

        db.delete_collection("missing").unwrap();
        db.delete_collection("c1").unwrap();
        assert_eq!(names("plain"), vec!["Other"]);
        assert!(names("archived").is_empty());
        assert!(names("removed").is_empty());
        assert_eq!(names("twin"), vec!["bio"]);

        // Renaming into the freed name picks up nothing from the deleted collection.
        db.rename_collection("c2", "Bio").unwrap();
        assert!(names("archived").is_empty());
        assert_eq!(names("twin"), vec!["Bio"]);
    }

    #[test]
    fn test_delete_collection_rolls_back_when_a_document_update_fails() {
        let db = Database::in_memory().unwrap();
        add_named_collection(&db, "c1", "Old");
        add_member(&db, "d1", &["Old"], false, false);
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "CREATE TRIGGER block_delete BEFORE UPDATE ON documents
                 BEGIN SELECT RAISE(ABORT, 'blocked'); END;",
            )
            .unwrap();

        assert!(db.delete_collection("c1").is_err());
        assert_eq!(collection_name(&db, "c1"), "Old");
        let doc = db.get_document_by_id("d1").unwrap().unwrap();
        assert_eq!(doc.collections, vec!["Old"]);
    }

    #[test]
    fn test_favourite_archive_last_opened() {
        let db = Database::in_memory().unwrap();

        let doc_id = Uuid::new_v4().to_string();
        let doc = Document {
            id: doc_id.clone(),
            title: "Test State Toggle".into(),
            filepath: "/docs/test.pdf".into(),
            sha256_hash: "d".repeat(64),
            page_count: 3,
            created_at: "2026-08-06T05:39:01Z".into(),
            updated_at: "2026-08-06T05:39:01Z".into(),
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
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        };

        db.add_document(doc).unwrap();

        db.toggle_favourite(&doc_id, true).unwrap();
        let f1 = db.get_document_by_id(&doc_id).unwrap().unwrap();
        assert!(f1.is_favourite);

        db.toggle_archive(&doc_id, true).unwrap();
        let a1 = db.get_document_by_id(&doc_id).unwrap().unwrap();
        assert!(a1.is_archived);

        db.update_last_opened(&doc_id).unwrap();
        let l1 = db.get_document_by_id(&doc_id).unwrap().unwrap();
        assert!(l1.last_opened_at.is_some());
    }

    #[test]
    fn test_reading_session_save_and_restore() {
        let db = Database::in_memory().unwrap();
        let doc_id = Uuid::new_v4().to_string();

        let doc = Document {
            id: doc_id.clone(),
            title: "Session Test Document".into(),
            filepath: "/docs/session_test.pdf".into(),
            sha256_hash: "e".repeat(64),
            page_count: 20,
            created_at: "2026-08-06T05:45:00Z".into(),
            updated_at: "2026-08-06T05:45:00Z".into(),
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
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        };
        db.add_document(doc).unwrap();

        let initial_session = db.get_reading_session(&doc_id).unwrap();
        assert!(initial_session.is_none());

        let session = ReadingSession {
            document_id: doc_id.clone(),
            current_page: 7,
            zoom_mode: "custom".into(),
            zoom_scale: 135.5,
            scroll_top_px: 240.0,
            left_pane_open: true,
            left_pane_width_px: 240.0,
            right_pane_open: false,
            right_pane_width_px: 280.0,
            view_mode: "facing".into(),
            rotation: 180,
            updated_at: "2026-08-06T05:46:00Z".into(),
        };

        db.save_reading_session(&session).unwrap();

        let fetched = db
            .get_reading_session(&doc_id)
            .unwrap()
            .expect("Session should be present");
        assert_eq!(fetched.document_id, doc_id);
        assert_eq!(fetched.current_page, 7);
        assert_eq!(fetched.zoom_mode, "custom");
        assert_eq!(fetched.zoom_scale, 135.5);
        assert_eq!(fetched.scroll_top_px, 240.0);
        assert_eq!(fetched.left_pane_open, true);
        assert_eq!(fetched.left_pane_width_px, 240.0);
        assert_eq!(fetched.right_pane_open, false);
        assert_eq!(fetched.right_pane_width_px, 280.0);
        assert_eq!(fetched.view_mode, "facing");
        assert_eq!(fetched.rotation, 180);

        // Test upsert / update existing session
        let updated_session = ReadingSession {
            current_page: 12,
            scroll_top_px: 512.0,
            ..session
        };
        db.save_reading_session(&updated_session).unwrap();

        let fetched_updated = db.get_reading_session(&doc_id).unwrap().unwrap();
        assert_eq!(fetched_updated.current_page, 12);
        assert_eq!(fetched_updated.scroll_top_px, 512.0);
    }

    #[test]
    fn test_delete_document_removes_record_and_cascades() {
        let db = Database::in_memory().unwrap();
        let doc_id = Uuid::new_v4().to_string();

        let doc = Document {
            id: doc_id.clone(),
            title: "Delete Test".into(),
            filepath: "/docs/delete_test.pdf".into(),
            sha256_hash: "f".repeat(64),
            page_count: 2,
            created_at: "2026-08-06T12:00:00Z".into(),
            updated_at: "2026-08-06T12:00:00Z".into(),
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
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        };
        db.add_document(doc).unwrap();

        // Add a page so we can verify CASCADE delete
        let page = Page {
            id: Uuid::new_v4().to_string(),
            document_id: doc_id.clone(),
            page_number: 1,
            width: 612.0,
            height: 792.0,
            text_content: "Deletable page content".into(),
            created_at: "2026-08-06T12:00:00Z".into(),
            provenance: "source_extracted".into(),
        };
        db.add_page(page).unwrap();

        // Save a reading session so we can verify CASCADE delete
        let session = ReadingSession {
            document_id: doc_id.clone(),
            current_page: 1,
            zoom_mode: "fit-width".into(),
            zoom_scale: 100.0,
            scroll_top_px: 0.0,
            left_pane_open: true,
            left_pane_width_px: 260.0,
            right_pane_open: false,
            right_pane_width_px: 300.0,
            view_mode: "single".into(),
            rotation: 0,
            updated_at: "2026-08-06T12:00:00Z".into(),
        };
        db.save_reading_session(&session).unwrap();

        // Verify document exists
        assert!(db.get_document_by_id(&doc_id).unwrap().is_some());
        assert_eq!(db.get_pages(&doc_id).unwrap().len(), 1);
        assert!(db.get_reading_session(&doc_id).unwrap().is_some());

        // Delete document
        db.delete_document(&doc_id).unwrap();

        // Verify document and cascaded children are gone
        assert!(db.get_document_by_id(&doc_id).unwrap().is_none());
        assert_eq!(db.get_pages(&doc_id).unwrap().len(), 0);
        assert!(db.get_reading_session(&doc_id).unwrap().is_none());

        // Deleting a non-existent document should error
        assert!(db.delete_document(&doc_id).is_err());
    }

    #[test]
    fn test_remove_restore_preserves_document_and_linked_rows() {
        let db = Database::in_memory().unwrap();
        let doc_id = Uuid::new_v4().to_string();
        db.add_document(Document {
            id: doc_id.clone(),
            title: "Recoverable".into(),
            filepath: "/docs/recoverable.pdf".into(),
            sha256_hash: "ab".repeat(32),
            page_count: 1,
            created_at: "2026-08-23T00:00:00Z".into(),
            updated_at: "2026-08-23T00:00:00Z".into(),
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
            ownership_mode: "managed_library".into(),
            original_filepath: Some("/source/recoverable.pdf".into()),
            removed_at: None,
        })
        .unwrap();
        db.add_page(Page {
            id: Uuid::new_v4().to_string(),
            document_id: doc_id.clone(),
            page_number: 1,
            width: 612.0,
            height: 792.0,
            text_content: "preserved".into(),
            created_at: "2026-08-23T00:00:00Z".into(),
            provenance: "source_extracted".into(),
        })
        .unwrap();

        db.remove_document(&doc_id).unwrap();
        assert!(db.get_documents().unwrap().is_empty());
        let removed = db.get_removed_documents().unwrap();
        assert_eq!(removed.len(), 1);
        assert_eq!(removed[0].ownership_mode, "managed_library");
        assert_eq!(
            removed[0].original_filepath.as_deref(),
            Some("/source/recoverable.pdf")
        );
        assert_eq!(db.get_pages(&doc_id).unwrap().len(), 1);

        db.restore_document(&doc_id).unwrap();
        assert_eq!(db.get_documents().unwrap().len(), 1);
        assert!(db.get_removed_documents().unwrap().is_empty());
        assert_eq!(db.get_pages(&doc_id).unwrap().len(), 1);
    }

    #[test]
    fn test_delete_document_can_keep_source_notes_detached() {
        use super::notes::Note;

        let db = Database::in_memory().unwrap();
        let doc_id = Uuid::new_v4().to_string();
        db.add_document(Document {
            id: doc_id.clone(),
            title: "Detach notes".into(),
            filepath: "/docs/detach-notes.pdf".into(),
            sha256_hash: "cd".repeat(32),
            page_count: 1,
            created_at: "2026-08-30T00:00:00Z".into(),
            updated_at: "2026-08-30T00:00:00Z".into(),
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
            ownership_mode: "open_in_place".into(),
            original_filepath: None,
            removed_at: None,
        })
        .unwrap();
        let note_id = Uuid::new_v4().to_string();
        db.add_note(&Note {
            id: note_id.clone(),
            note_type: "source".into(),
            title: "Retained thought".into(),
            body_markdown: "Keep this text.".into(),
            document_id: Some(doc_id.clone()),
            deleted_at: None,
            created_at: "2026-08-30T00:00:00Z".into(),
            updated_at: "2026-08-30T00:00:00Z".into(),
            provenance: "user_authored".into(),
            original_provenance: None,
        })
        .unwrap();

        db.delete_document_with_note_policy(&doc_id, true).unwrap();

        assert!(db.get_document_by_id(&doc_id).unwrap().is_none());
        let retained = db.get_note(&note_id).unwrap().expect("note should remain");
        assert_eq!(retained.document_id, None);
        assert_eq!(retained.body_markdown, "Keep this text.");
    }

    #[test]
    fn test_database_lives_in_db_subdirectory_and_relocates_legacy() {
        // A fresh database lands at app-data/db/mereth_reader.db (PRD §15.4,
        // task 3.1) and nothing appears at the app-data root.
        let dir = tempdir().unwrap();
        {
            let db = Database::new(dir.path()).unwrap();
            assert!(dir.path().join("db").join("mereth_reader.db").exists());
            assert!(!dir.path().join("mereth_reader.db").exists());
            drop(db);
        }

        // A legacy database at app-data/mereth_reader.db (pre-3.1 builds) is
        // moved into db/ on open and its data is preserved.
        let dir2 = tempdir().unwrap();
        let legacy_path = dir2.path().join("mereth_reader.db");
        {
            let conn = Connection::open(&legacy_path).unwrap();
            conn.execute(
                "CREATE TABLE legacy_probe (id INTEGER PRIMARY KEY, note TEXT)",
                [],
            )
            .unwrap();
            conn.execute("INSERT INTO legacy_probe (note) VALUES ('still here')", [])
                .unwrap();
            drop(conn);
        }
        {
            let db = Database::new(dir2.path()).unwrap();
            assert!(
                !legacy_path.exists(),
                "legacy file must be moved, not copied"
            );
            assert!(dir2.path().join("db").join("mereth_reader.db").exists());
            let conn = db.conn.lock().unwrap();
            // The pre-existing data survived the move…
            let note: String = conn
                .query_row("SELECT note FROM legacy_probe WHERE id = 1", [], |r| {
                    r.get(0)
                })
                .unwrap();
            assert_eq!(note, "still here");
            // …and the full migration set ran on top of it.
            let rows: i64 = conn
                .query_row("SELECT count(*) FROM migration_metadata", [], |r| r.get(0))
                .unwrap();
            assert_eq!(rows, 18);
        }
    }

    #[test]
    fn test_reopening_version3_database_runs_forward_migrations_with_backup() {
        // Simulate a database at migration version 3 (the state task 2.x left
        // behind): create a current db, drop every 3.1 table and its metadata
        // rows, then re-open. The re-open must (a) back up the pre-migration
        // file, (b) apply migrations 4-8 forward, and (c) preserve existing rows.
        let dir = tempdir().unwrap();
        let doc_id = Uuid::new_v4().to_string();
        {
            let db = Database::new(dir.path()).unwrap();
            let doc = Document {
                id: doc_id.clone(),
                title: "V3 Era Document".into(),
                filepath: "/docs/v3_era.pdf".into(),
                sha256_hash: "a1".repeat(32),
                page_count: 4,
                created_at: "2026-08-04T13:52:57Z".into(),
                updated_at: "2026-08-04T13:52:57Z".into(),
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
                ownership_mode: "open_in_place".into(),
                original_filepath: None,
                removed_at: None,
            };
            db.add_document(doc).unwrap();
            drop(db);
        }

        let db_path = dir.path().join("db").join("mereth_reader.db");
        {
            let conn = Connection::open(&db_path).unwrap();
            for table in [
                "note_source_anchors",
                "exports",
                "review_schedule",
                "review_events",
                "review_prompts",
                "evidence_blocks",
                "note_links",
                "note_revisions",
                "notes",
                "annotation_assets",
                "annotations",
            ] {
                conn.execute(&format!("DROP TABLE IF EXISTS {table}"), [])
                    .unwrap();
            }
            // Migration 17's trigger would otherwise outlive its dropped table.
            conn.execute("DROP TRIGGER evidence_blocks_keep_source_title", [])
                .unwrap();
            // Recreate document_versions in its genuine v3-era shape. Migrations
            // 1-3 do not re-run (current_version is 3), so the table must look like
            // a real v3-era table: no page_geometry_json (migration 10) and no
            // index. Migration 10 then ALTERs it forward exactly as it would for a
            // database that aged in the wild.
            conn.execute("DROP TABLE IF EXISTS document_versions", [])
                .unwrap();
            conn.execute(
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
          )",
                [],
            )
            .unwrap();
            conn.execute("DELETE FROM migration_metadata WHERE version > 3", [])
                .unwrap();
            drop(conn);
        }

        {
            let db = Database::new(dir.path()).unwrap();
            // The pre-migration file was backed up next to the database.
            assert!(dir
                .path()
                .join("db")
                .join("mereth_reader.db.pre-upgrade-v3.bak")
                .exists());
            // The full metadata is present again.
            let conn = db.conn.lock().unwrap();
            let rows: i64 = conn
                .query_row("SELECT count(*) FROM migration_metadata", [], |r| r.get(0))
                .unwrap();
            assert_eq!(rows, 18);
            drop(conn);
            // Pre-existing data survived the forward migration.
            let doc = db
                .get_document_by_id(&doc_id)
                .unwrap()
                .expect("document preserved");
            assert_eq!(doc.title, "V3 Era Document");
        }
    }

    #[test]
    fn test_schema_inventory_and_no_speculative_columns() {
        // Pins the 3.1 acceptance: every feature table exists with its required
        // columns, and no deferred AI/OCR behaviour leaked in as speculative
        // columns (a later additive migration is the mechanism for those).
        let db = Database::in_memory().unwrap();
        let conn = db.conn.lock().unwrap();

        let required_tables = [
            "documents",
            "document_versions",
            "pages",
            "jobs",
            "settings",
            "collections",
            "reading_sessions",
            "migration_metadata",
            "annotations",
            "annotation_assets",
            "notes",
            "note_revisions",
            "note_links",
            "evidence_blocks",
            "review_prompts",
            "review_events",
            "review_schedule",
            "exports",
            "fts_document_text",
        ];
        for table in required_tables {
            let count: i64 = conn
                .query_row(
                    "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?1",
                    [table],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(count, 1, "missing required table: {table}");
        }

        let table_columns = |conn: &Connection, table: &str| -> Vec<String> {
            let mut stmt = conn
                .prepare(&format!("PRAGMA table_info({table})"))
                .unwrap();
            stmt.query_map([], |r| r.get::<_, String>(1))
                .unwrap()
                .filter_map(|r| r.ok())
                .collect()
        };

        let required_columns: [(&str, &[&str]); 10] = [
            (
                "annotations",
                &[
                    "id",
                    "document_id",
                    "document_version_id",
                    "checksum",
                    "annotation_type",
                    "page_index",
                    "page_label",
                    "rects_json",
                    "quote",
                    "prefix_text",
                    "suffix_text",
                    "text_layer_checksum",
                    "comment",
                    "color",
                    "tags",
                    "deleted_at",
                    "created_at",
                    "updated_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
            (
                "annotation_assets",
                &[
                    "id",
                    "annotation_id",
                    "document_id",
                    "asset_kind",
                    "relative_path",
                    "content_type",
                    "width_px",
                    "height_px",
                    "caption",
                    "created_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
            (
                "notes",
                &[
                    "id",
                    "note_type",
                    "title",
                    "body_markdown",
                    "document_id",
                    "deleted_at",
                    "created_at",
                    "updated_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
            (
                "note_revisions",
                &[
                    "id",
                    "note_id",
                    "revision_number",
                    "title",
                    "body_markdown",
                    "created_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
            (
                "note_links",
                &[
                    "id",
                    "note_id",
                    "target_note_id",
                    "target_document_id",
                    "target_annotation_id",
                    "created_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
            (
                "evidence_blocks",
                &[
                    "id",
                    "note_id",
                    "source_kind",
                    "annotation_id",
                    "image_asset_id",
                    "document_id",
                    "page_index",
                    "page_label",
                    "quote",
                    "color",
                    "tags",
                    "user_comment",
                    "sort_order",
                    "created_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
            (
                "review_prompts",
                &[
                    "id",
                    "annotation_id",
                    "note_id",
                    "prompt_type",
                    "question",
                    "answer",
                    "status",
                    "adopted_at",
                    "cue",
                    "priority",
                    "paused_at",
                    "created_at",
                    "updated_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
            (
                "review_events",
                &[
                    "id",
                    "prompt_id",
                    "reviewed_at",
                    "outcome",
                    "duration_ms",
                    "user_response",
                    "provenance",
                    "original_provenance",
                    "cloze_index",
                ],
            ),
            (
                "review_schedule",
                &[
                    "prompt_id",
                    "cloze_index",
                    "desired_retention",
                    "state",
                    "stability",
                    "difficulty",
                    "due_at",
                    "last_reviewed_at",
                    "last_outcome",
                    "fsrs_version",
                    "updated_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
            (
                "exports",
                &[
                    "id",
                    "export_kind",
                    "destination_path",
                    "manifest_path",
                    "status",
                    "error",
                    "items_count",
                    "created_at",
                    "updated_at",
                    "provenance",
                    "original_provenance",
                ],
            ),
        ];

        for (table, cols) in required_columns {
            let actual = table_columns(&conn, table);
            for col in cols {
                assert!(
                    actual.iter().any(|c| c == col),
                    "{table}.{col} missing (got {actual:?})"
                );
            }
            // No speculative AI/OCR columns on any R2-R4 feature table.
            for col in actual {
                let lc = col.to_lowercase();
                assert!(
                    !lc.contains("embedding")
                        && !lc.contains("vector")
                        && !lc.contains("ocr")
                        && !lc.starts_with("ai_")
                        && lc != "model_id"
                        && lc != "model_key",
                    "speculative AI/OCR column {table}.{col}"
                );
            }
        }

        // The ten 3.1 tables are exactly the ones the migration adds — no
        // undocumented table appears in the schema.
        let known_tables: [&str; 20] = [
            "documents",
            "document_versions",
            "pages",
            "jobs",
            "settings",
            "collections",
            "reading_sessions",
            "migration_metadata",
            "annotations",
            "annotation_assets",
            "notes",
            "note_revisions",
            "note_source_anchors",
            "note_links",
            "evidence_blocks",
            "review_prompts",
            "review_events",
            "review_schedule",
            "exports",
            "fts_document_text",
        ];
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table'")
            .unwrap();
        let all: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .filter_map(|r| r.ok())
            .collect();
        for name in all {
            // `sqlite_*` are SQLite internals; `fts_document_text_*` are the FTS5
            // virtual table's own shadow tables (data/index/content/docsize/
            // config), not schema tables.
            if name.starts_with("sqlite_") || name.starts_with("fts_document_text_") {
                continue;
            }
            assert!(
                known_tables.contains(&name.as_str()),
                "undocumented table in schema: {name}"
            );
        }
    }

    #[test]
    fn test_provenance_checks_hold_schema_wide() {
        // Task 3.2 (PRD §16.1): every text-bearing feature record carries exactly
        // one of the six provenance values — enforced by a CHECK in the schema,
        // not by presentation. Introspect sqlite_master so the check cannot be
        // bypassed by a typed layer that forgets to validate.
        use crate::db::provenance::{
            ALLOWED_PROVENANCES, CORE_TEXT_BEARING_TABLES, TEXT_BEARING_FEATURE_TABLES,
        };

        let db = Database::in_memory().unwrap();
        let conn = db.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT name, sql FROM sqlite_master WHERE type='table'")
            .unwrap();
        let tables: Vec<(String, String)> = stmt
            .query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                ))
            })
            .unwrap()
            .filter_map(|r| r.ok())
            .collect();
        let sql_of = |name: &str| -> String {
            tables
                .iter()
                .find(|(n, _)| n == name)
                .unwrap_or_else(|| panic!("table {name} missing"))
                .1
                .clone()
        };

        for table in CORE_TEXT_BEARING_TABLES {
            let sql = sql_of(table);
            for value in ALLOWED_PROVENANCES {
                assert!(
                    sql.contains(value),
                    "{table} must allow provenance '{value}' in its CHECK"
                );
            }
        }

        for table in TEXT_BEARING_FEATURE_TABLES {
            let sql = sql_of(table);
            let sql_lower = sql.to_lowercase();
            // Six-value provenance CHECK (schema-level, exactly-one-of semantics
            // with NOT NULL provenance).
            for value in ALLOWED_PROVENANCES {
                assert!(
                    sql.contains(value),
                    "{table} must allow provenance '{value}' in its CHECK"
                );
            }
            // Migration 9: the original_provenance column with its adoption rule.
            assert!(
                sql.contains("original_provenance"),
                "{table} must carry original_provenance (adoption keeps history)"
            );
            assert!(
                sql_lower.contains("original_provenance is null or"),
                "{table} must allow NULL original_provenance (never adopted)"
            );
            assert!(
                sql_lower.contains("provenance <> 'user_adopted_ai'")
                    || sql_lower.contains("provenance != 'user_adopted_ai'"),
                "{table} must pair adoption with a preserved original"
            );
            assert!(
                sql_lower.contains("original_provenance is not null"),
                "{table} must require an original when adopted"
            );
        }

        // The three R0.3 extraction tables do NOT get adoption columns: adoption
        // does not apply to extraction records (documented scope decision 3.2).
        for table in CORE_TEXT_BEARING_TABLES {
            assert!(
                !sql_of(table).contains("original_provenance"),
                "{table} must not carry original_provenance (extraction record)"
            );
        }
    }

    #[test]
    fn test_adoption_never_erases_original_provenance_at_schema_level() {
        // FR-11.5 / FR-12.12 / §16.1, exercised against the real schema:
        // - a record can be `user_adopted_ai` only with a non-NULL original that
        //   is not itself an adoption;
        // - the adoption write keeps the pre-adoption value untouched as
        //   original_provenance, including through later edits.
        let db = Database::in_memory().unwrap();
        let conn = db.conn.lock().unwrap();

        // notes (representative #1).
        conn
      .execute(
        "INSERT INTO notes (id, note_type, title, body_markdown, created_at, updated_at, provenance)
         VALUES ('n1', 'concept', 'AI draft', 'draft body', 'now', 'now', 'ai_draft')",
        [],
      )
      .unwrap();

        // Adopt: original_provenance records exactly what the provenance was.
        conn
      .execute(
        "UPDATE notes SET provenance = 'user_adopted_ai', original_provenance = 'ai_draft', updated_at = 'now' WHERE id = 'n1'",
        [],
      )
      .unwrap();
        let (provenance, original): (String, String) = conn
            .query_row(
                "SELECT provenance, original_provenance FROM notes WHERE id = 'n1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(provenance, "user_adopted_ai");
        assert_eq!(original, "ai_draft");

        // A later edit keeps the original: history is never erased.
        conn.execute(
            "UPDATE notes SET body_markdown = 'edited after adoption' WHERE id = 'n1'",
            [],
        )
        .unwrap();
        let original_after_edit: String = conn
            .query_row(
                "SELECT original_provenance FROM notes WHERE id = 'n1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(original_after_edit, "ai_draft");

        // Adoption without an original is rejected by the schema CHECK.
        let res = conn.execute(
      "INSERT INTO notes (id, note_type, title, body_markdown, created_at, updated_at, provenance, original_provenance)
       VALUES ('n2', 'concept', 't', 'b', 'now', 'now', 'user_adopted_ai', NULL)",
      [],
    );
        assert!(
            res.is_err(),
            "user_adopted_ai without an original must fail the CHECK"
        );

        // Re-adoption (original == adopted) is rejected too.
        let res = conn.execute(
      "INSERT INTO notes (id, note_type, title, body_markdown, created_at, updated_at, provenance, original_provenance)
       VALUES ('n3', 'concept', 't', 'b', 'now', 'now', 'user_adopted_ai', 'user_adopted_ai')",
      [],
    );
        assert!(
            res.is_err(),
            "re-adoption that erases the first original must fail the CHECK"
        );

        // Original outside the six values is rejected even when not adopted.
        let res = conn.execute(
      "INSERT INTO notes (id, note_type, title, body_markdown, created_at, updated_at, provenance, original_provenance)
       VALUES ('n4', 'concept', 't', 'b', 'now', 'now', 'user_authored', 'mystery')",
      [],
    );
        assert!(
            res.is_err(),
            "original_provenance outside the six values must fail the CHECK"
        );

        // A valid pre-existing draft that was never adopted keeps NULL original.
        conn
      .execute(
        "INSERT INTO notes (id, note_type, title, body_markdown, created_at, updated_at, provenance)
         VALUES ('n5', 'concept', 't', 'b', 'now', 'now', 'ai_draft')",
        [],
      )
      .unwrap();
        let original_null: Option<String> = conn
            .query_row(
                "SELECT original_provenance FROM notes WHERE id = 'n5'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(original_null.is_none());

        // review_prompts (representative #2): the answer-adoption path (FR-11.5).
        conn
      .execute(
        "INSERT INTO review_prompts (id, note_id, prompt_type, question, answer, status, created_at, updated_at, provenance)
         VALUES ('p1', 'n1', 'focused_qa', 'What is the claim?', 'draft answer', 'draft', 'now', 'now', 'ai_draft')",
        [],
      )
      .unwrap();
        conn
      .execute(
        "UPDATE review_prompts SET provenance = 'user_adopted_ai', original_provenance = 'ai_draft', status = 'adopted', adopted_at = 'now' WHERE id = 'p1'",
        [],
      )
      .unwrap();
        let (provenance, original): (String, String) = conn
            .query_row(
                "SELECT provenance, original_provenance FROM review_prompts WHERE id = 'p1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(provenance, "user_adopted_ai");
        assert_eq!(original, "ai_draft");

        // The six-value vocabulary itself is enforced on review_prompts.
        let res = conn.execute(
      "INSERT INTO review_prompts (id, note_id, prompt_type, question, answer, status, created_at, updated_at, provenance)
       VALUES ('p2', 'n1', 'focused_qa', 'q', '', 'draft', 'now', 'now', 'fabricated')",
      [],
    );
        assert!(
            res.is_err(),
            "provenance outside the six values must fail the CHECK"
        );
    }
}
