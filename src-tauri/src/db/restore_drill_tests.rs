//! PRD §17.3 restore drill: back up a representative library, restore it into an
//! empty profile, and check note links, annotation image assets, provenance and
//! review due state. When `MERETH_DRILL_RESULT` names a file, the outcome of
//! every check is written there as JSON, pass or fail.

use super::library_removal_tests::{rows, seed_graph};
use super::Database;
use crate::export::{create_json_backup, restore_from_backup};
use rusqlite::types::Value;
use serde_json::json;
use std::fs;
use std::path::Path;
use tempfile::tempdir;

const PNG: &[u8] = b"restore drill picture";

/// Columns that identify a record and say where its content came from.
const PROVENANCE_TABLES: &[&str] = &[
    "documents",
    "document_versions",
    "annotations",
    "annotation_assets",
    "notes",
    "note_revisions",
    "note_links",
    "note_source_anchors",
    "evidence_blocks",
    "review_prompts",
    "review_events",
    "review_schedule",
];

fn table(db: &Database, name: &str) -> Vec<std::collections::BTreeMap<String, Value>> {
    rows(&db.conn.lock().unwrap(), name)
}

fn due(db: &Database) -> Vec<(String, i64)> {
    db.get_due_review_prompts(999)
        .unwrap()
        .into_iter()
        .map(|card| (card.prompt.id, card.cloze_index))
        .collect()
}

/// Adds to the shared fixture what a real library also holds. `clean` is the
/// profile to be restored into: `d2`'s private copy lives there, as after a
/// reinstall; `d3`'s lives in a profile that is gone.
fn seed(db: &Database, app: &Path, clean: &Path) {
    fs::create_dir_all(app.join("annotations")).unwrap();
    fs::write(app.join("annotations").join("as1.png"), PNG).unwrap();
    let conn = db.conn.lock().unwrap();
    seed_graph(&conn, "d1", &app.join("original.pdf"));
    let same = clean.join("documents").join("copy.pdf");
    let gone = app.join("documents").join("elsewhere.pdf");
    let quoted = |p: &Path| p.to_string_lossy().replace('\'', "''");
    conn.execute_batch(&format!(
        "UPDATE annotations SET rects_json = '[{{\"x\":0.1,\"y\":0.2,\"width\":0.3,\"height\":0.4}}]';
         UPDATE review_prompts SET status = 'adopted', adopted_at = '2026-08-23T00:00:00Z' WHERE id = 'p1';
         INSERT INTO documents (id,title,filepath,sha256_hash,page_count,created_at,updated_at,provenance,ownership_mode,original_filepath,removed_at)
           VALUES ('d2','Removed copy','{same}','h2',2,'2026-08-23T00:00:00Z','2026-08-23T00:00:00Z','source_extracted','managed_library','/home/me/two.pdf','2026-09-01T00:00:00Z'),
                  ('d3','Copy elsewhere','{gone}','h3',3,'2026-08-23T00:00:00Z','2026-08-23T00:00:00Z','source_ocr','managed_library','/home/me/three.pdf',NULL);
         INSERT INTO note_source_anchors (id,note_id,document_id,document_version_id,page_index,created_at,provenance)
           VALUES ('s1','n2','d1','v1',0,'2026-08-23T00:00:00Z','user_authored');
         INSERT INTO note_links (id,note_id,target_note_id,created_at,provenance)
           VALUES ('l2','n1','n2','2026-08-23T00:00:00Z','user_authored');
         UPDATE evidence_blocks SET provenance = 'user_adopted_ai', original_provenance = 'ai_draft' WHERE id = 'e1';
         INSERT INTO review_prompts (id,note_id,prompt_type,question,answer,status,adopted_at,paused_at,created_at,updated_at,provenance)
           VALUES ('later','n2','focused_qa','q','a','adopted','2026-08-23T00:00:00Z',NULL,'2026-08-23T00:00:00Z','2026-08-23T00:00:00Z','user_authored'),
                  ('paused','n2','focused_qa','q','a','adopted','2026-08-23T00:00:00Z','2026-08-24T00:00:00Z','2026-08-23T00:00:00Z','2026-08-23T00:00:00Z','user_authored');
         INSERT INTO review_schedule (prompt_id,state,due_at,updated_at,provenance)
           VALUES ('later','review','2999-01-01T00:00:00Z','2026-08-23T00:00:00Z','deterministic_transform');",
        same = quoted(&same),
        gone = quoted(&gone),
    ))
    .unwrap();
}

#[test]
fn restore_drill() {
    let app = tempdir().unwrap();
    let clean = tempdir().unwrap();
    let source = Database::new(app.path()).unwrap();
    seed(&source, app.path(), clean.path());

    let file = app.path().join("backup.json");
    create_json_backup(&source, app.path(), Some(&file.to_string_lossy()), None).unwrap();
    let backup = fs::read_to_string(&file).unwrap();

    let restored = Database::new(clean.path()).unwrap();
    let outcome = restore_from_backup(&restored, clean.path(), &backup);
    // Startup cleanup must not undo anything, so check after a restart.
    drop(restored);
    let restored = Database::new(clean.path()).unwrap();

    let mut checks: Vec<(&str, Result<(), String>)> = Vec::new();
    let mut check = |name, ok: bool, detail: String| {
        checks.push((name, if ok { Ok(()) } else { Err(detail) }));
    };
    check("restore_completed", outcome.is_ok(), format!("{outcome:?}"));

    let (before, after) = (table(&source, "note_links"), table(&restored, "note_links"));
    check(
        "note_links",
        !before.is_empty() && before == after,
        format!("expected {before:?}, got {after:?}"),
    );

    let picture = fs::read(clean.path().join("annotations").join("as1.png"));
    let excerpt = restored.read_evidence_image(clean.path(), "e2");
    let (before, after) = (
        table(&source, "annotation_assets"),
        table(&restored, "annotation_assets"),
    );
    check(
        "annotation_image_assets",
        before == after
            && picture.as_deref().is_ok_and(|b| b == PNG)
            && excerpt.as_deref() == Ok(PNG),
        format!(
            "rows equal: {}, file: {picture:?}, excerpt: {excerpt:?}",
            before == after
        ),
    );

    let mut wrong = Vec::new();
    for name in PROVENANCE_TABLES {
        let project = |db: &Database| -> Vec<_> {
            table(db, name)
                .into_iter()
                .map(|mut row| {
                    row.retain(|column, _| {
                        matches!(
                            column.as_str(),
                            "id" | "prompt_id"
                                | "cloze_index"
                                | "provenance"
                                | "original_provenance"
                                | "original_filepath"
                        )
                    });
                    row
                })
                .collect()
        };
        let (before, after) = (project(&source), project(&restored));
        if before.is_empty() || before != after {
            wrong.push(format!("{name}: expected {before:?}, got {after:?}"));
        }
    }
    check("provenance", wrong.is_empty(), wrong.join("; "));

    let (before, after) = (due(&source), due(&restored));
    let schedules = table(&source, "review_schedule") == table(&restored, "review_schedule");
    check(
        "review_due_state",
        before == [("p1".to_string(), 0)] && before == after && schedules,
        format!("due before {before:?}, after {after:?}; schedules equal: {schedules}"),
    );

    // Every other column of every backed-up record. A private copy recorded
    // outside this profile is deliberately restored as open-in-place, so that
    // removing the book can never delete a file Mereth does not own.
    let mut wrong = Vec::new();
    for name in PROVENANCE_TABLES.iter().chain(&["settings"]) {
        let (mut before, mut after) = (table(&source, name), table(&restored, name));
        if *name == "documents" {
            for row in &mut before {
                if row["id"] == Value::Text("d3".into()) {
                    row.insert("ownership_mode".into(), Value::Text("open_in_place".into()));
                }
            }
        }
        if *name == "settings" {
            for row in before.iter_mut().chain(&mut after) {
                row.remove("updated_at");
            }
        }
        if before != after {
            wrong.push(format!("{name}: expected {before:?}, got {after:?}"));
        }
    }
    check("records", wrong.is_empty(), wrong.join("; "));

    let passed = checks.iter().all(|(_, result)| result.is_ok());
    let ran_at: String = restored
        .conn
        .lock()
        .unwrap()
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now')", [], |r| {
            r.get(0)
        })
        .unwrap();
    let report = json!({
        "drill": "backup-restore",
        "ran_at": ran_at,
        "app_version": env!("CARGO_PKG_VERSION"),
        "passed": passed,
        "checks": checks.iter().map(|(name, result)| json!({
            "name": name,
            "passed": result.is_ok(),
            "detail": result.as_ref().err(),
        })).collect::<Vec<_>>(),
        "not_in_backup": ["PDF files", "collections table", "reading_sessions"],
    });
    if let Some(path) = std::env::var_os("MERETH_DRILL_RESULT") {
        fs::write(path, format!("{report:#}\n")).unwrap();
    }
    assert!(passed, "{report:#}");
}
