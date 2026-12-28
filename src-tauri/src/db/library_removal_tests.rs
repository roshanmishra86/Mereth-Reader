//! Task 6.11 regression coverage: upgrade, soft removal, restore and purge.
//! Everything runs against temporary app-data directories.

use super::migrations::run_migrations_up_to;
use super::Database;
use crate::export::{create_json_backup, export_markdown_package, restore_from_backup};
use crate::purge_document;
use rusqlite::{types::Value, Connection};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::{tempdir, TempDir};

const NOW: &str = "2026-08-23T00:00:00Z";

/// Every table holding user data. `pages` / `fts_document_text` are a
/// rebuildable cache that migration 14 deliberately drops.
const USER_TABLES: &[&str] = &[
    "documents",
    "document_versions",
    "reading_sessions",
    "collections",
    "settings",
    "annotations",
    "annotation_assets",
    "notes",
    "note_revisions",
    "note_links",
    "evidence_blocks",
    "review_prompts",
    "review_events",
    "review_schedule",
];

type Rows = Vec<BTreeMap<String, Value>>;

pub(super) fn rows(conn: &Connection, table: &str) -> Rows {
    let mut stmt = conn
        .prepare(&format!("SELECT * FROM {table} ORDER BY 1, 2"))
        .unwrap();
    let names: Vec<String> = stmt.column_names().iter().map(|n| n.to_string()).collect();
    let mapped = stmt
        .query_map([], |row| {
            names
                .iter()
                .enumerate()
                .map(|(i, name)| Ok((name.clone(), row.get::<_, Value>(i)?)))
                .collect()
        })
        .unwrap();
    mapped.map(Result::unwrap).collect()
}

fn snapshot(conn: &Connection) -> BTreeMap<&'static str, Rows> {
    USER_TABLES.iter().map(|t| (*t, rows(conn, t))).collect()
}

fn db_snapshot(db: &Database) -> BTreeMap<&'static str, Rows> {
    snapshot(&db.conn.lock().unwrap())
}

fn count(db: &Database, sql: &str) -> i64 {
    let conn = db.conn.lock().unwrap();
    conn.query_row(&format!("SELECT COUNT(*) FROM {sql}"), [], |r| r.get(0))
        .unwrap()
}

fn exec(db: &Database, sql: &str) {
    db.conn.lock().unwrap().execute_batch(sql).unwrap();
}

/// A document with every kind of linked record. Uses only columns that exist
/// both at schema version 12 and at the latest version.
///
/// `d1` owns: annotations `a1` (highlight) and `a2` (area capture, with asset
/// `as1`), source note `n1`, evidence on `n1` and on the unrelated concept note
/// `n2`, and prompt `p1`, which is linked to both `a1` and `n2`.
pub(super) fn seed_graph(conn: &Connection, id: &str, filepath: &Path) {
    let path = filepath.to_string_lossy().replace('\'', "''");
    conn.execute_batch(&format!(
        "INSERT INTO documents (id,title,filepath,sha256_hash,page_count,created_at,updated_at,provenance,tags,collections)
           VALUES ('{id}','Book','{path}','hash-{id}',1,'{NOW}','{NOW}','source_extracted','[\"t\"]','[\"c\"]');
         INSERT INTO document_versions (id,document_id,version_number,sha256_hash,page_count,created_at,provenance)
           VALUES ('v1','{id}',1,'hash-{id}',1,'{NOW}','source_extracted');
         INSERT INTO reading_sessions (document_id,current_page,updated_at) VALUES ('{id}',7,'{NOW}');
         INSERT INTO collections (id,name,created_at) VALUES ('c1','c','{NOW}');
         INSERT INTO settings (key,value,updated_at) VALUES ('k','v','{NOW}');
         INSERT INTO annotations (id,document_id,document_version_id,annotation_type,page_index,rects_json,quote,comment,created_at,updated_at,provenance)
           VALUES ('a1','{id}','v1','highlight',0,'[]','quoted','mine','{NOW}','{NOW}','user_authored'),
                  ('a2','{id}','v1','area',0,'[1]','','','{NOW}','{NOW}','user_authored');
         INSERT INTO annotation_assets (id,annotation_id,document_id,asset_kind,relative_path,width_px,height_px,created_at,provenance)
           VALUES ('as1','a2','{id}','area_capture','annotations/as1.png',1,1,'{NOW}','user_authored');
         INSERT INTO notes (id,note_type,title,body_markdown,document_id,created_at,updated_at,provenance)
           VALUES ('n1','source','Source','source body','{id}','{NOW}','{NOW}','user_authored'),
                  ('n2','concept','Concept','concept body',NULL,'{NOW}','{NOW}','user_authored');
         INSERT INTO note_revisions (id,note_id,revision_number,body_markdown,created_at,provenance)
           VALUES ('r1','n1',1,'source body','{NOW}','user_authored');
         INSERT INTO note_links (id,note_id,target_annotation_id,created_at,provenance)
           VALUES ('l1','n2','a1','{NOW}','user_authored');
         INSERT INTO evidence_blocks (id,note_id,source_kind,annotation_id,image_asset_id,document_id,page_index,quote,user_comment,created_at,provenance)
           VALUES ('e1','n1','quote','a1',NULL,'{id}',0,'quoted','why','{NOW}','source_extracted'),
                  ('e2','n2','area_image','a2','as1','{id}',0,'','see figure','{NOW}','source_extracted');
         INSERT INTO review_prompts (id,annotation_id,note_id,prompt_type,question,answer,created_at,updated_at,provenance)
           VALUES ('p1','a1','n2','focused_qa','q','a','{NOW}','{NOW}','user_authored');
         INSERT INTO review_events (id,prompt_id,reviewed_at,outcome,user_response,provenance)
           VALUES ('ev1','p1','{NOW}','good','typed','user_authored');
         INSERT INTO review_schedule (prompt_id,state,due_at,updated_at,provenance)
           VALUES ('p1','review','{NOW}','{NOW}','user_authored');"
    ))
    .unwrap();
}

struct Library {
    app: TempDir,
    _external: TempDir,
    db: Database,
    pdf: PathBuf,
    source: PathBuf,
    asset: PathBuf,
}

/// A current-schema library holding document `d1`. For a managed copy, `source`
/// is the user's original and `pdf` is Mereth's copy; otherwise they are equal.
fn library(ownership: &str) -> Library {
    let app = tempdir().unwrap();
    let external = tempdir().unwrap();
    let db = Database::new(app.path()).unwrap();
    let source = external.path().join("original.pdf");
    fs::write(&source, b"%PDF-1.4 original").unwrap();
    let pdf = if ownership == "managed_library" {
        fs::create_dir_all(app.path().join("documents")).unwrap();
        let copy = app.path().join("documents").join("copy.pdf");
        fs::copy(&source, &copy).unwrap();
        copy
    } else {
        source.clone()
    };
    fs::create_dir_all(app.path().join("annotations")).unwrap();
    let asset = app.path().join("annotations").join("as1.png");
    fs::write(&asset, b"png").unwrap();
    seed_graph(&db.conn.lock().unwrap(), "d1", &pdf);
    db.conn
        .lock()
        .unwrap()
        .execute(
            "UPDATE documents SET ownership_mode = ?1, original_filepath = ?2 WHERE id = 'd1'",
            [ownership, &source.to_string_lossy()],
        )
        .unwrap();
    Library {
        app,
        _external: external,
        db,
        pdf,
        source,
        asset,
    }
}

#[test]
fn upgrade_from_pre_ownership_schema_keeps_every_document_and_annotation() {
    let app = tempdir().unwrap();
    let db_dir = app.path().join("db");
    fs::create_dir_all(&db_dir).unwrap();
    fs::create_dir_all(app.path().join("annotations")).unwrap();
    let asset = app.path().join("annotations").join("as1.png");
    fs::write(&asset, b"png").unwrap();
    let managed = app.path().join("documents").join("copy.pdf");

    let before = {
        let mut conn = Connection::open(db_dir.join("mereth_reader.db")).unwrap();
        run_migrations_up_to(&mut conn, &db_dir, false, 12).unwrap();
        assert!(conn
            .prepare("SELECT ownership_mode FROM documents")
            .is_err());
        assert!(conn.prepare("SELECT removed_at FROM documents").is_err());
        seed_graph(&conn, "d1", &managed);
        conn.execute_batch(&format!(
            "INSERT INTO documents (id,title,filepath,sha256_hash,page_count,created_at,updated_at,provenance)
             VALUES ('d2','External','/elsewhere/book.pdf','h2',3,'{NOW}','{NOW}','source_extracted')"
        ))
        .unwrap();
        snapshot(&conn)
    };

    let db = Database::new(app.path()).unwrap();
    let after = db_snapshot(&db);
    for table in USER_TABLES {
        assert_eq!(before[table].len(), after[table].len(), "{table} row count");
        for (old, new) in before[table].iter().zip(&after[table]) {
            for (column, value) in old {
                assert_eq!(&new[column], value, "{table}.{column}");
            }
        }
    }
    assert!(asset.exists());
    assert!(db_dir.join("mereth_reader.db.pre-upgrade-v12.bak").exists());

    let docs = db.get_documents().unwrap();
    assert_eq!(docs.len(), 2, "no upgraded document may be hidden");
    let doc = |id: &str| docs.iter().find(|d| d.id == id).unwrap();
    assert_eq!(doc("d1").ownership_mode, "managed_library");
    assert_eq!(doc("d2").ownership_mode, "open_in_place");
    assert!(docs
        .iter()
        .all(|d| d.removed_at.is_none() && d.original_filepath.is_none()));
    assert!(db.get_removed_documents().unwrap().is_empty());
}

#[test]
fn remove_then_restore_loses_nothing() {
    for ownership in ["managed_library", "open_in_place"] {
        let lib = library(ownership);
        let before = db_snapshot(&lib.db);

        lib.db.remove_document("d1").unwrap();
        assert!(lib.db.get_documents().unwrap().is_empty());
        let mut removed = db_snapshot(&lib.db);

        // Removal survives a restart, including startup orphan-asset cleanup.
        let Library {
            app,
            db,
            pdf,
            source,
            asset,
            _external,
        } = lib;
        drop(db);
        let db = Database::new(app.path()).unwrap();
        assert_eq!(db.get_removed_documents().unwrap()[0].id, "d1");
        assert!(pdf.exists() && source.exists() && asset.exists());

        db.restore_document("d1").unwrap();
        let mut restored = db_snapshot(&db);
        assert_eq!(db.get_documents().unwrap()[0].id, "d1");

        // Only the removal marker and timestamp on the document may differ.
        let mut before = before;
        for state in [&mut before, &mut removed, &mut restored] {
            let doc = &mut state.get_mut("documents").unwrap()[0];
            doc.remove("removed_at");
            doc.remove("updated_at");
        }
        assert_eq!(before, removed);
        assert_eq!(before, restored);
        assert!(pdf.exists() && source.exists() && asset.exists());
    }
}

#[test]
fn purge_never_deletes_an_open_in_place_original() {
    for keep_notes in [true, false] {
        let lib = library("open_in_place");
        purge_document(lib.app.path(), &lib.db, "d1", keep_notes).unwrap();
        assert_eq!(fs::read(&lib.source).unwrap(), b"%PDF-1.4 original");
        assert_eq!(count(&lib.db, "documents"), 0);
    }
}

#[test]
fn purge_deletes_the_managed_copy_only() {
    let lib = library("managed_library");
    let other = lib.app.path().join("documents").join("other.pdf");
    fs::write(&other, b"%PDF-1.4 other").unwrap();
    lib.db.remove_document("d1").unwrap();

    purge_document(lib.app.path(), &lib.db, "d1", true).unwrap();

    assert!(!lib.pdf.exists());
    assert!(lib.source.exists() && other.exists());
    let left: Vec<_> = fs::read_dir(lib.app.path().join("documents"))
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(left, ["other.pdf"], "no staged file may be left behind");
    assert!(lib.db.get_removed_documents().unwrap().is_empty());
}

#[test]
fn failed_database_delete_keeps_the_file_and_every_record() {
    for ownership in ["managed_library", "open_in_place"] {
        for keep_notes in [true, false] {
            let lib = library(ownership);
            lib.db.remove_document("d1").unwrap();
            exec(
                &lib.db,
                "CREATE TRIGGER fail_purge BEFORE DELETE ON documents
                 BEGIN SELECT RAISE(ABORT, 'injected failure'); END",
            );
            let before = db_snapshot(&lib.db);

            let error = purge_document(lib.app.path(), &lib.db, "d1", keep_notes).unwrap_err();

            assert!(error.contains("injected failure"), "{error}");
            assert_eq!(db_snapshot(&lib.db), before);
            assert_eq!(fs::read(&lib.pdf).unwrap(), b"%PDF-1.4 original");
            assert!(lib.asset.exists());
            assert_eq!(lib.db.get_removed_documents().unwrap().len(), 1);
        }
    }
}

#[test]
fn refused_or_unknown_purge_changes_nothing() {
    let lib = library("open_in_place");
    // A record claiming ownership of a file outside Mereth's directory.
    fs::create_dir_all(lib.app.path().join("documents")).unwrap();
    exec(
        &lib.db,
        "UPDATE documents SET ownership_mode = 'managed_library'",
    );
    let before = db_snapshot(&lib.db);

    assert!(purge_document(lib.app.path(), &lib.db, "d1", false).is_err());
    assert!(purge_document(lib.app.path(), &lib.db, "missing", false).is_err());

    assert_eq!(db_snapshot(&lib.db), before);
    assert!(lib.source.exists());
}

#[test]
fn purge_cascades_owned_records_and_honours_the_note_policy() {
    for keep_notes in [true, false] {
        let lib = library("open_in_place");
        purge_document(lib.app.path(), &lib.db, "d1", keep_notes).unwrap();

        for table in [
            "documents",
            "document_versions",
            "reading_sessions",
            "annotations",
            "annotation_assets",
            "note_links WHERE target_annotation_id IS NOT NULL",
        ] {
            assert_eq!(count(&lib.db, table), 0, "{table}");
        }
        let kept = lib.db.get_note("n1").unwrap();
        if keep_notes {
            let kept = kept.expect("source note kept");
            assert_eq!(kept.document_id, None);
            assert_eq!(kept.body_markdown, "source body");
            assert_eq!(count(&lib.db, "note_revisions"), 1);
        } else {
            assert!(kept.is_none());
            assert_eq!(count(&lib.db, "note_revisions"), 0);
        }
        assert!(lib.db.get_note("n2").unwrap().is_some());

        // A prompt that also has a surviving note source keeps its history.
        assert_eq!(
            count(
                &lib.db,
                "review_prompts WHERE annotation_id IS NULL AND note_id = 'n2'"
            ),
            1
        );
        assert_eq!(count(&lib.db, "review_events"), 1);
        assert_eq!(count(&lib.db, "review_schedule"), 1);

        // The surviving excerpt in n2 still needs the bitmap after a restart.
        let Library { app, db, asset, .. } = lib;
        drop(db);
        drop(Database::new(app.path()).unwrap());
        assert!(asset.exists());
    }
}

// --- Purge must not fail on, or destroy, records that depend on the book. ---

#[test]
fn purge_succeeds_when_a_prompt_has_only_an_annotation_source() {
    let lib = library("open_in_place");
    exec(&lib.db, "UPDATE review_prompts SET note_id = NULL");
    purge_document(lib.app.path(), &lib.db, "d1", true).unwrap();
}

#[test]
fn purge_succeeds_when_a_prompt_has_only_a_deleted_note_source() {
    let lib = library("open_in_place");
    exec(
        &lib.db,
        "UPDATE review_prompts SET annotation_id = NULL, note_id = 'n1'",
    );
    purge_document(lib.app.path(), &lib.db, "d1", false).unwrap();
}

#[test]
fn purge_keeps_evidence_in_surviving_notes() {
    let lib = library("open_in_place");
    purge_document(lib.app.path(), &lib.db, "d1", true).unwrap();
    assert_eq!(count(&lib.db, "evidence_blocks"), 2);
}

#[test]
fn purge_clears_the_search_cache() {
    let lib = library("open_in_place");
    exec(
        &lib.db,
        "INSERT INTO fts_document_text (document_id, page_number, text_content, provenance)
         VALUES ('d1', 1, 'secret', 'source_extracted')",
    );
    purge_document(lib.app.path(), &lib.db, "d1", true).unwrap();
    assert_eq!(count(&lib.db, "fts_document_text"), 0);
}

#[test]
fn purge_succeeds_when_the_managed_copy_is_already_missing() {
    let lib = library("managed_library");
    fs::remove_file(&lib.pdf).unwrap();
    purge_document(lib.app.path(), &lib.db, "d1", true).unwrap();
}

const PROMPTS: &str = "DELETE FROM review_prompts;
  INSERT INTO review_prompts (id,annotation_id,note_id,prompt_type,question,answer,created_at,updated_at,provenance)
  SELECT column1, column2, column3, 'focused_qa','q','a','2026-08-23T00:00:00Z','2026-08-23T00:00:00Z','user_authored'
  FROM (VALUES ('annotation','a1',NULL), ('source_note',NULL,'n1'), ('both_doomed','a1','n1'),
               ('other_note','a1','n2'), ('unrelated',NULL,'n2'));
  INSERT INTO review_events (id,prompt_id,reviewed_at,outcome,provenance)
  SELECT 'ev-' || id, id, created_at, 'good', 'user_authored' FROM review_prompts;
  INSERT INTO review_schedule (prompt_id,state,due_at,updated_at,provenance)
  SELECT id, 'review', created_at, created_at, 'user_authored' FROM review_prompts;";

fn ids(db: &Database, table: &str, column: &str) -> Vec<String> {
    let conn = db.conn.lock().unwrap();
    let mut stmt = conn
        .prepare(&format!("SELECT {column} FROM {table} ORDER BY 1"))
        .unwrap();
    let found = stmt.query_map([], |r| r.get(0)).unwrap();
    found.map(Result::unwrap).collect()
}

#[test]
fn purge_deletes_only_prompts_left_without_a_source() {
    let cases: [(bool, &[&str]); 2] = [
        // The source note n1 survives when notes are kept.
        (
            true,
            &["both_doomed", "other_note", "source_note", "unrelated"],
        ),
        (false, &["other_note", "unrelated"]),
    ];
    for (keep_notes, survivors) in cases {
        let lib = library("open_in_place");
        exec(&lib.db, PROMPTS);

        purge_document(lib.app.path(), &lib.db, "d1", keep_notes).unwrap();

        assert_eq!(ids(&lib.db, "review_prompts", "id"), survivors);
        assert_eq!(ids(&lib.db, "review_events", "prompt_id"), survivors);
        assert_eq!(ids(&lib.db, "review_schedule", "prompt_id"), survivors);
    }
}

#[test]
fn failed_purge_keeps_prompts_without_another_source() {
    for keep_notes in [true, false] {
        let lib = library("open_in_place");
        exec(&lib.db, PROMPTS);
        exec(
            &lib.db,
            "CREATE TRIGGER fail_purge BEFORE DELETE ON documents
             BEGIN SELECT RAISE(ABORT, 'injected failure'); END",
        );
        let before = db_snapshot(&lib.db);
        assert!(purge_document(lib.app.path(), &lib.db, "d1", keep_notes).is_err());
        assert_eq!(db_snapshot(&lib.db), before);
    }
}

fn assert_prompts(db: &Database, survivors: &[&str]) {
    assert_eq!(ids(db, "review_prompts", "id"), survivors);
    assert_eq!(ids(db, "review_events", "prompt_id"), survivors);
    assert_eq!(ids(db, "review_schedule", "prompt_id"), survivors);
}

#[test]
fn purging_a_note_deletes_only_prompts_left_without_a_source() {
    let lib = library("open_in_place");
    exec(&lib.db, PROMPTS);

    lib.db.purge_note("n1").unwrap();

    assert_prompts(
        &lib.db,
        &["annotation", "both_doomed", "other_note", "unrelated"],
    );
}

#[test]
fn purging_an_annotation_deletes_only_prompts_left_without_a_source() {
    let lib = library("open_in_place");
    exec(&lib.db, PROMPTS);

    lib.db.purge_annotation(lib.app.path(), "a1").unwrap();

    assert_prompts(
        &lib.db,
        &["both_doomed", "other_note", "source_note", "unrelated"],
    );
}

#[test]
fn failed_note_or_annotation_purge_keeps_rows_and_files() {
    let lib = library("open_in_place");
    exec(&lib.db, PROMPTS);
    // a2 owns the asset file; give it a prompt with no other source.
    exec(
        &lib.db,
        "UPDATE review_prompts SET annotation_id = 'a2' WHERE id = 'annotation';
         CREATE TRIGGER fail_annotation BEFORE DELETE ON annotations
           BEGIN SELECT RAISE(ABORT, 'injected failure'); END;
         CREATE TRIGGER fail_note BEFORE DELETE ON notes
           BEGIN SELECT RAISE(ABORT, 'injected failure'); END;",
    );
    let asset = lib.app.path().join("annotations").join("as1.png");
    let before = db_snapshot(&lib.db);

    let annotation = lib.db.purge_annotation(lib.app.path(), "a2").unwrap_err();
    let note = lib.db.purge_note("n1").unwrap_err();

    assert!(annotation.contains("injected failure"), "{annotation}");
    assert!(note.contains("injected failure"), "{note}");
    assert_eq!(db_snapshot(&lib.db), before);
    assert!(asset.exists());

    // With no excerpt left showing the bitmap, the purge removes the file too.
    exec(
        &lib.db,
        "DROP TRIGGER fail_annotation;
         DELETE FROM evidence_blocks WHERE id = 'e2';",
    );
    lib.db.purge_annotation(lib.app.path(), "a2").unwrap();
    assert!(!asset.exists());
    assert_eq!(count(&lib.db, "review_prompts WHERE id = 'annotation'"), 0);
}

#[test]
fn surviving_evidence_keeps_its_text_and_source_title_through_export_and_backup() {
    let lib = library("open_in_place");
    purge_document(lib.app.path(), &lib.db, "d1", true).unwrap();

    let check = |db: &Database| {
        let kept = &db.get_note_evidence_blocks("n1").unwrap()[0];
        assert_eq!(
            (kept.quote.as_str(), kept.user_comment.as_str()),
            ("quoted", "why")
        );
        assert_eq!(kept.source_title, "Book");
        assert_eq!(kept.document_id, None);
        assert_eq!(kept.annotation_id, None);
        let area = &db.get_note_evidence_blocks("n2").unwrap()[0];
        assert_eq!(area.user_comment, "see figure");
        assert_eq!(area.image_asset_id, None);
    };
    check(&lib.db);

    let out = lib.app.path().join("export");
    export_markdown_package(&lib.db, lib.app.path(), &out.to_string_lossy(), None).unwrap();
    let note = fs::read_to_string(out.join("notes/n1.md")).unwrap();
    assert!(note.contains("> quoted"), "{note}");
    assert!(note.contains("(Book — source book deleted)"), "{note}");

    let file = lib.app.path().join("backup.json");
    create_json_backup(&lib.db, lib.app.path(), Some(&file.to_string_lossy()), None).unwrap();
    let clean = tempdir().unwrap();
    let restored = Database::new(clean.path()).unwrap();
    restore_from_backup(&restored, clean.path(), &fs::read_to_string(file).unwrap()).unwrap();
    check(&restored);
}

#[test]
fn backup_written_before_nullable_sources_still_restores() {
    let lib = library("open_in_place");
    // The shared fixture's placeholder rect is not valid to restore.
    exec(
        &lib.db,
        "UPDATE annotations SET rects_json = '[{\"x\":0,\"y\":0,\"width\":1,\"height\":1}]'
         WHERE id = 'a2'",
    );
    let file = lib.app.path().join("backup.json");
    create_json_backup(&lib.db, lib.app.path(), Some(&file.to_string_lossy()), None).unwrap();
    let mut json: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
    for block in json["evidence_blocks"].as_array_mut().unwrap() {
        assert!(block
            .as_object_mut()
            .unwrap()
            .remove("source_title")
            .is_some());
        assert_eq!(block["document_id"], "d1");
    }

    let clean = tempdir().unwrap();
    let restored = Database::new(clean.path()).unwrap();
    restore_from_backup(&restored, clean.path(), &json.to_string()).unwrap();
    let block = &restored.get_note_evidence_blocks("n1").unwrap()[0];
    assert_eq!(block.document_id.as_deref(), Some("d1"));
    assert_eq!(block.source_title, "");
}

#[test]
fn evidence_table_rebuild_preserves_rows_indexes_and_constraints() {
    let app = tempdir().unwrap();
    let db_dir = app.path().join("db");
    fs::create_dir_all(&db_dir).unwrap();
    fs::create_dir_all(app.path().join("annotations")).unwrap();
    fs::write(app.path().join("annotations").join("as1.png"), b"png").unwrap();

    let before = {
        let mut conn = Connection::open(db_dir.join("mereth_reader.db")).unwrap();
        run_migrations_up_to(&mut conn, &db_dir, false, 16).unwrap();
        seed_graph(&conn, "d1", Path::new("/elsewhere/book.pdf"));
        conn.execute_batch(
            "UPDATE evidence_blocks SET provenance = 'user_adopted_ai',
               original_provenance = 'ai_draft', tags = '[\"x\"]', color = 'red',
               page_label = 'iv', sort_order = 3 WHERE id = 'e1'",
        )
        .unwrap();
        rows(&conn, "evidence_blocks")
    };

    let db = Database::new(app.path()).unwrap();
    let mut after = rows(&db.conn.lock().unwrap(), "evidence_blocks");
    for row in &mut after {
        assert_eq!(row.remove("source_title"), Some(Value::Text(String::new())));
        assert!(row.remove("image_path").is_some());
    }
    assert_eq!(before, after);

    assert_eq!(
        count(
            &db,
            "sqlite_master WHERE tbl_name = 'evidence_blocks' AND name IN
               ('idx_evidence_blocks_note', 'idx_evidence_blocks_annotation')"
        ),
        2
    );
    let conn = db.conn.lock().unwrap();
    for bad in [
        "source_kind = 'other'",
        "page_index = -1",
        "provenance = 'other'",
        "original_provenance = NULL",
        "note_id = 'missing'",
        "document_id = 'missing'",
    ] {
        let sql = format!("UPDATE evidence_blocks SET {bad} WHERE id = 'e1'");
        assert!(conn.execute(&sql, []).is_err(), "{bad} must be rejected");
    }
    let enabled: i64 = conn
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(enabled, 1);
    let broken = conn
        .prepare("PRAGMA foreign_key_check")
        .unwrap()
        .exists([])
        .unwrap();
    assert!(!broken);
}

#[test]
fn an_expired_trashed_note_behind_a_prompt_does_not_stop_the_database_opening() {
    let dir = tempfile::tempdir().unwrap();
    {
        let db = crate::db::Database::new(dir.path()).unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "INSERT INTO notes (id, note_type, title, body_markdown, deleted_at, created_at, updated_at, provenance)
                 VALUES ('n', 'concept', 't', 'b', '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z', 'user_authored'),
                        ('unused', 'concept', 't', 'b', '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z', 'user_authored');
                 INSERT INTO review_prompts (id, note_id, prompt_type, question, created_at, updated_at, provenance)
                 VALUES ('p', 'n', 'focused_qa', 'q', '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z', 'user_authored');",
            )
            .unwrap();
    }
    let db = crate::db::Database::new(dir.path()).unwrap();
    let ids: String = db
        .conn
        .lock()
        .unwrap()
        .query_row("SELECT group_concat(id) FROM notes", [], |row| row.get(0))
        .unwrap();
    assert_eq!(ids, "n");
}

// --- Surviving image excerpts keep their picture. ---

/// The app captures an area excerpt with only the annotation id, never an asset id.
const APP_CAPTURE: &str = "INSERT INTO evidence_blocks
    (id,note_id,source_kind,annotation_id,document_id,page_index,created_at,provenance)
  VALUES ('e3','n2','area_image','a2','d1',0,'2026-08-23T00:00:00Z','source_extracted')";

fn reopen(app: &TempDir, db: Database) -> Database {
    drop(db);
    Database::new(app.path()).unwrap()
}

fn assert_picture(db: &Database, app: &Path, block: &str) {
    assert_eq!(
        db.read_evidence_image(app, block),
        Ok(b"png".to_vec()),
        "{block}"
    );
}

#[test]
fn purged_book_leaves_surviving_image_excerpts_their_picture() {
    let Library { app, db, .. } = library("open_in_place");
    exec(&db, APP_CAPTURE);
    purge_document(app.path(), &db, "d1", true).unwrap();
    let db = reopen(&app, db);
    assert_picture(&db, app.path(), "e2");
    assert_picture(&db, app.path(), "e3");
}

#[test]
fn purged_annotation_leaves_image_excerpts_their_picture() {
    let Library { app, db, .. } = library("open_in_place");
    exec(&db, APP_CAPTURE);
    db.purge_annotation(app.path(), "a2").unwrap();
    assert_picture(&db, app.path(), "e3");
    let db = reopen(&app, db);
    assert_picture(&db, app.path(), "e2");
}

#[test]
fn excerpt_picture_is_reclaimed_once_nothing_uses_it() {
    let Library { app, db, asset, .. } = library("open_in_place");
    purge_document(app.path(), &db, "d1", true).unwrap();
    let db = reopen(&app, db);
    assert!(asset.exists());
    db.purge_note("n2").unwrap();
    drop(reopen(&app, db));
    assert!(!asset.exists());
}

#[test]
fn surviving_image_excerpt_keeps_its_picture_through_export_and_backup() {
    let lib = library("open_in_place");
    purge_document(lib.app.path(), &lib.db, "d1", true).unwrap();

    let out = lib.app.path().join("export");
    export_markdown_package(&lib.db, lib.app.path(), &out.to_string_lossy(), None).unwrap();
    let note = fs::read_to_string(out.join("notes/n2.md")).unwrap();
    assert!(note.contains("](../assets/evidence_e2.png)"), "{note}");
    assert_eq!(
        fs::read(out.join("assets/evidence_e2.png")).unwrap(),
        b"png"
    );

    let file = lib.app.path().join("backup.json");
    create_json_backup(&lib.db, lib.app.path(), Some(&file.to_string_lossy()), None).unwrap();
    let clean = tempdir().unwrap();
    let restored = Database::new(clean.path()).unwrap();
    restore_from_backup(&restored, clean.path(), &fs::read_to_string(file).unwrap()).unwrap();
    assert_picture(&restored, clean.path(), "e2");
}

#[test]
fn upgrade_records_the_picture_of_existing_image_excerpts() {
    let app = tempdir().unwrap();
    let db_dir = app.path().join("db");
    fs::create_dir_all(&db_dir).unwrap();
    fs::create_dir_all(app.path().join("annotations")).unwrap();
    fs::write(app.path().join("annotations").join("as1.png"), b"png").unwrap();
    {
        let mut conn = Connection::open(db_dir.join("mereth_reader.db")).unwrap();
        run_migrations_up_to(&mut conn, &db_dir, false, 17).unwrap();
        seed_graph(&conn, "d1", Path::new("/elsewhere/book.pdf"));
        conn.execute_batch(APP_CAPTURE).unwrap();
    }
    let db = Database::new(app.path()).unwrap();
    purge_document(app.path(), &db, "d1", true).unwrap();
    assert_picture(&db, app.path(), "e2");
    assert_picture(&db, app.path(), "e3");
}
