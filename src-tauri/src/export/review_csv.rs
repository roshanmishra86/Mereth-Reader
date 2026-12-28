//! Mereth Reader — RFC 4180 CSV / TSV Review Prompt Exporter (Task 4.10, FR-14.5)
//!
//! Generates compliant CSV / TSV files containing review cards, answers, cues, and scheduling parameters.

use crate::db::Database;
use crate::export::destination::{write_file, ExportControl};
use crate::export::markdown::record_export;

/// Escapes a CSV / TSV field per RFC 4180 rules.
pub fn escape_csv_field(field: &str, delimiter: char) -> String {
    let needs_quoting = field.contains(delimiter)
        || field.contains('"')
        || field.contains('\n')
        || field.contains('\r');

    if needs_quoting {
        let escaped = field.replace('"', "\"\"");
        format!("\"{escaped}\"")
    } else {
        field.to_string()
    }
}

/// Human-readable origin of a prompt, e.g. `Book, p. 4; note: Key ideas`.
fn source_reference(document_title: &str, page_label: &str, note_title: &str) -> String {
    let mut parts = Vec::new();
    if !document_title.is_empty() {
        parts.push(if page_label.is_empty() {
            document_title.to_string()
        } else {
            format!("{document_title}, p. {page_label}")
        });
    }
    if !note_title.is_empty() {
        parts.push(format!("note: {note_title}"));
    }
    parts.join("; ")
}

/// Exports review prompts to an RFC 4180 CSV or TSV file.
pub fn export_review_csv(
    db: &Database,
    destination_file: &str,
    delimiter: Option<&str>,
    approved_fingerprint: Option<&str>,
) -> Result<usize, String> {
    export_review_csv_with(
        db,
        destination_file,
        delimiter,
        approved_fingerprint,
        &ExportControl::none(),
    )
}

pub fn export_review_csv_with(
    db: &Database,
    destination_file: &str,
    delimiter: Option<&str>,
    approved_fingerprint: Option<&str>,
    control: &ExportControl,
) -> Result<usize, String> {
    let delim_char = match delimiter {
        Some("\t") => '\t',
        Some(s) if s.starts_with('\t') => '\t',
        Some(",") => ',',
        _ => {
            if destination_file.ends_with(".tsv") {
                '\t'
            } else {
                ','
            }
        }
    };

    let rows_data = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;

        let mut stmt = conn
            .prepare(
                "SELECT
          p.id, p.prompt_type, p.question, p.answer, p.cue, p.priority, p.status,
          COALESCE(s.desired_retention, 0.9),
          COALESCE(s.stability, 0.0),
          COALESCE(s.difficulty, 0.0),
          COALESCE(s.due_at, ''),
          COALESCE(s.last_reviewed_at, ''),
          COALESCE(s.last_outcome, ''),
          p.created_at,
          p.provenance,
          COALESCE(s.cloze_index, 0),
          COALESCE(d.title, ''),
          COALESCE(NULLIF(a.page_label, ''), CAST(a.page_index + 1 AS TEXT), ''),
          COALESCE(n.title, ''),
          COALESCE((
            SELECT e.user_response FROM review_events e
            WHERE e.prompt_id = p.id AND e.cloze_index = COALESCE(s.cloze_index, 0)
            ORDER BY e.reviewed_at DESC, e.rowid DESC LIMIT 1
          ), ''),
          COALESCE(p.annotation_id, ''),
          COALESCE(p.note_id, '')
         FROM review_prompts p
         LEFT JOIN review_schedule s ON p.id = s.prompt_id
         LEFT JOIN annotations a ON a.id = p.annotation_id
         LEFT JOIN notes n ON n.id = p.note_id
         LEFT JOIN documents d ON d.id = COALESCE(a.document_id, n.document_id)
         ORDER BY p.created_at ASC, p.id ASC, s.cloze_index ASC",
            )
            .map_err(|e| e.to_string())?;

        let mapped = stmt
            .query_map([], |row| {
                let id: String = row.get(0)?;
                let prompt_type: String = row.get(1)?;
                let question: String = row.get(2)?;
                let answer: String = row.get(3)?;
                let cue: String = row.get(4)?;
                let priority: i64 = row.get(5)?;
                let status: String = row.get(6)?;
                let desired_retention: f64 = row.get(7)?;
                let stability: f64 = row.get(8)?;
                let difficulty: f64 = row.get(9)?;
                let due_at: String = row.get(10)?;
                let last_reviewed_at: String = row.get(11)?;
                let last_outcome: String = row.get(12)?;
                let created_at: String = row.get(13)?;
                let provenance: String = row.get(14)?;
                let cloze_index: i64 = row.get(15)?;
                let document_title: String = row.get(16)?;
                let page_label: String = row.get(17)?;
                let note_title: String = row.get(18)?;
                let last_response: String = row.get(19)?;
                let annotation_id: String = row.get(20)?;
                let note_id: String = row.get(21)?;

                Ok(vec![
                    id,
                    prompt_type,
                    question,
                    answer,
                    cue,
                    priority.to_string(),
                    status,
                    desired_retention.to_string(),
                    stability.to_string(),
                    difficulty.to_string(),
                    due_at,
                    last_reviewed_at,
                    last_outcome,
                    created_at,
                    annotation_id,
                    note_id,
                    provenance,
                    cloze_index.to_string(),
                    source_reference(&document_title, &page_label, &note_title),
                    last_response,
                ])
            })
            .map_err(|e| e.to_string())?;

        let mut collected = Vec::new();
        for r in mapped {
            collected.push(r.map_err(|e| e.to_string())?);
        }
        collected
    };

    let headers = [
        "id",
        "prompt_type",
        "question",
        "answer",
        "cue",
        "priority",
        "status",
        "desired_retention",
        "stability",
        "difficulty",
        "due_at",
        "last_reviewed_at",
        "last_outcome",
        "created_at",
        "annotation_id",
        "note_id",
        "provenance",
        "cloze_index",
        "source_reference",
        "last_response",
    ];

    let mut csv_output = headers
        .iter()
        .map(|h| escape_csv_field(h, delim_char))
        .collect::<Vec<String>>()
        .join(&delim_char.to_string());
    csv_output.push('\n');

    let count = rows_data.len();
    for fields in rows_data {
        let line = fields
            .iter()
            .map(|f| escape_csv_field(f, delim_char))
            .collect::<Vec<String>>()
            .join(&delim_char.to_string());
        csv_output.push_str(&line);
        csv_output.push('\n');
    }

    control.check()?;
    write_file(
        destination_file,
        csv_output.as_bytes(),
        approved_fingerprint,
    )?;

    let export_kind = if delim_char == '\t' {
        "review_tsv"
    } else {
        "review_csv"
    };
    record_export(
        db,
        export_kind,
        destination_file,
        None,
        "completed",
        None,
        count as i64,
    )?;

    Ok(count)
}
