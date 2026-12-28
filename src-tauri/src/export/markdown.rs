//! Mereth Reader — Standalone Markdown Package Exporter (Task 4.8, FR-14.1, FR-14.2)
//!
//! Generates a self-contained, human-readable directory package:
//! - `notes/`: Markdown note files with YAML frontmatter.
//! - `sources/`: Source documents summary with excerpted highlights.
//! - `assets/`: Area capture image files with relative paths.
//! - `reviews/`: Markdown review cards.
//! - `manifest.json`: Structured package manifest (schema: `mereth.markdown-package`).

use crate::db::annotations::validate_asset_relative_path;
use crate::db::Database;
use crate::export::destination::{ExportControl, PackageStaging, MANIFEST_FILE};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::Path;
use uuid::Uuid;

pub const MARKDOWN_PACKAGE_SCHEMA: &str = "mereth.markdown-package";
pub const EXPORT_SCHEMA_VERSION: i64 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ManifestEntry {
    pub id: String,
    pub path: String,
    pub kind: String,
    #[serde(default)]
    pub provenance: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MarkdownPackageManifest {
    pub schema: String,
    pub schema_version: i64,
    pub exported_at: String,
    pub directories: Vec<String>,
    pub notes: Vec<ManifestEntry>,
    pub sources: Vec<ManifestEntry>,
    pub assets: Vec<ManifestEntry>,
    pub reviews: Vec<ManifestEntry>,
}

/// Exports a complete standalone Markdown package to the specified destination directory.
pub fn export_markdown_package(
    db: &Database,
    app_dir: &Path,
    destination_dir: &str,
    approved_fingerprint: Option<&str>,
) -> Result<MarkdownPackageManifest, String> {
    export_markdown_package_with(
        db,
        app_dir,
        destination_dir,
        approved_fingerprint,
        &ExportControl::none(),
    )
}

pub fn export_markdown_package_with(
    db: &Database,
    app_dir: &Path,
    destination_dir: &str,
    approved_fingerprint: Option<&str>,
    control: &ExportControl,
) -> Result<MarkdownPackageManifest, String> {
    let mut package = PackageStaging::begin(destination_dir, approved_fingerprint)?;

    let mut note_entries: Vec<ManifestEntry> = Vec::new();
    let mut source_entries: Vec<ManifestEntry> = Vec::new();
    let mut asset_entries: Vec<ManifestEntry> = Vec::new();
    let mut review_entries: Vec<ManifestEntry> = Vec::new();

    let notes: Vec<_> = db
        .list_notes(false, None, None)?
        .into_iter()
        .filter(|note| note.note_type != "scratch")
        .collect();

    let documents = db.get_documents()?;
    let total = notes.len() + documents.len() + 1;

    // 1. Export Notes
    for (done, note) in notes.iter().enumerate() {
        control.step(done, total)?;
        let filename = format!("{}.md", note.id);
        let rel_path = format!("notes/{filename}");

        let frontmatter = format!(
      "---\ntitle: {:?}\nid: {:?}\ntype: {:?}\ncreated_at: {:?}\nupdated_at: {:?}\nprovenance: {:?}\n---\n\n",
      note.title, note.id, note.note_type, note.created_at, note.updated_at, note.provenance
    );

        let mut content = format!("{frontmatter}# {}\n\n{}\n", note.title, note.body_markdown);
        let evidence_blocks = db.list_evidence_blocks(&note.id).unwrap_or_default();
        if !evidence_blocks.is_empty() {
            content.push_str("\n\n## Attached Evidence\n\n");
            for block in evidence_blocks {
                let picture = app_dir.join(&block.image_path);
                let has_picture = !block.image_path.is_empty()
                    && validate_asset_relative_path(&block.image_path).is_ok()
                    && picture.is_file();
                if has_picture {
                    let rel_path = format!("assets/evidence_{}.png", block.id);
                    package.copy(&picture, &rel_path)?;
                    content.push_str(&format!("![Area excerpt](../{rel_path})\n\n"));
                    asset_entries.push(ManifestEntry {
                        id: block.id.clone(),
                        path: rel_path,
                        kind: "asset".to_string(),
                        provenance: None,
                    });
                }
                if !has_picture || !block.quote.is_empty() {
                    content.push_str(&format!("> {}\n\n", block.quote));
                }
                content.push_str(&format!(
                    "— Page {} ({})\n\n",
                    block.page_label, block.document_title
                ));
                if !block.user_comment.is_empty() {
                    content.push_str(&format!("**Comment:** {}\n\n", block.user_comment));
                }
            }
        }
        package.write(&rel_path, content.as_bytes())?;

        note_entries.push(ManifestEntry {
            id: note.id.clone(),
            path: rel_path,
            kind: "markdown".to_string(),
            provenance: Some(note.provenance.clone()),
        });
    }

    // 2. Export Sources & Document Annotations
    for (done, doc) in documents.iter().enumerate() {
        control.step(notes.len() + done, total)?;
        let filename = format!("source_{}.md", doc.id);
        let rel_path = format!("sources/{filename}");

        let annotations = db.get_annotations_for_document(&doc.id, false)?;

        let author_yaml = yaml_opt_str(doc.author.as_deref());
        let doi_yaml = yaml_opt_str(doc.doi.as_deref());
        let mut doc_content = format!(
      "---\nid: {:?}\ntitle: {:?}\nauthor: {}\nsha256_hash: {:?}\ndoi: {}\ncreated_at: {:?}\nprovenance: {:?}\n---\n\n# {}\n\n",
      doc.id, doc.title, author_yaml, doc.sha256_hash, doi_yaml, doc.created_at, doc.provenance, doc.title
    );

        if let Some(author) = &doc.author {
            doc_content.push_str(&format!("**Author:** {author}\n\n"));
        }
        doc_content.push_str(&format!("**SHA-256:** `{}`\n\n", doc.sha256_hash));
        doc_content.push_str("## Annotations\n\n");

        if annotations.is_empty() {
            doc_content.push_str("_No annotations recorded for this source._\n");
        } else {
            for ann in annotations {
                if !ann.quote.is_empty() {
                    doc_content.push_str(&format!(
                        "> {}\n\n— Page {}\n\n",
                        ann.quote,
                        ann.page_index + 1
                    ));
                }
                if !ann.comment.is_empty() {
                    doc_content.push_str(&format!("**Comment:** {}\n\n", ann.comment));
                }
            }
        }

        package.write(&rel_path, doc_content.as_bytes())?;

        source_entries.push(ManifestEntry {
            id: doc.id.clone(),
            path: rel_path,
            kind: "markdown".to_string(),
            provenance: Some(doc.provenance.clone()),
        });
    }

    // 3. Export Assets (Area Captures)
    // Fetch assets across annotations
    for doc in &documents {
        let annotations = db.get_annotations_for_document(&doc.id, false)?;
        for ann in annotations {
            let assets = db.get_annotation_assets(&ann.id)?;
            for asset in assets {
                let src_file = app_dir.join(&asset.relative_path);
                if src_file.exists() {
                    let asset_filename = format!("{}.png", asset.id);
                    let rel_path = format!("assets/{asset_filename}");

                    package.copy(&src_file, &rel_path)?;

                    asset_entries.push(ManifestEntry {
                        id: asset.id.clone(),
                        path: rel_path,
                        kind: "asset".to_string(),
                        provenance: Some(asset.provenance.clone()),
                    });
                }
            }
        }
    }

    // 4. Export Reviews
    let prompts = db.list_review_prompts(Some("adopted"))?;
    if !prompts.is_empty() {
        let rel_path = "reviews/review_prompts.md".to_string();

        let mut review_content = "# Review Prompts\n\n".to_string();
        for p in &prompts {
            review_content.push_str(&format!(
                "### {}\n\n**Type:** {}\n\n**Answer:**\n{}\n\n---\n\n",
                p.question, p.prompt_type, p.answer
            ));
        }
        package.write(&rel_path, review_content.as_bytes())?;

        review_entries.push(ManifestEntry {
            id: "adopted_prompts".to_string(),
            path: rel_path,
            kind: "review".to_string(),
            provenance: Some("user_authored".to_string()),
        });
    }

    // 5. Build and serialize manifest.json
    let manifest = MarkdownPackageManifest {
        schema: MARKDOWN_PACKAGE_SCHEMA.to_string(),
        schema_version: EXPORT_SCHEMA_VERSION,
        exported_at: current_utc_timestamp(),
        directories: vec![
            "notes".to_string(),
            "sources".to_string(),
            "assets".to_string(),
            "reviews".to_string(),
        ],
        notes: note_entries,
        sources: source_entries,
        assets: asset_entries,
        reviews: review_entries,
    };

    let manifest_json = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
    package.write(MANIFEST_FILE, format!("{manifest_json}\n").as_bytes())?;
    control.step(total - 1, total)?;
    package.commit()?;
    (control.progress)(total, total);
    let manifest_path = Path::new(destination_dir).join(MANIFEST_FILE);

    // 6. Record export in database
    let total_items = (manifest.notes.len()
        + manifest.sources.len()
        + manifest.assets.len()
        + manifest.reviews.len()) as i64;
    record_export(
        db,
        "markdown",
        destination_dir,
        Some(&manifest_path.to_string_lossy()),
        "completed",
        None,
        total_items,
    )?;

    Ok(manifest)
}

fn current_utc_timestamp() -> String {
    let now = std::time::SystemTime::now();
    let datetime: ChronoFreeTs = now.into();
    datetime.to_rfc3339()
}

// Minimal RFC 3339 formatting without external chrono dependency
struct ChronoFreeTs {
    secs: u64,
}

impl From<std::time::SystemTime> for ChronoFreeTs {
    fn from(time: std::time::SystemTime) -> Self {
        let secs = time
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        Self { secs }
    }
}

impl ChronoFreeTs {
    fn to_rfc3339(&self) -> String {
        // Days since Jan 1 1970
        let mut days = self.secs / 86400;
        let rem_secs = self.secs % 86400;
        let hour = rem_secs / 3600;
        let min = (rem_secs % 3600) / 60;
        let sec = rem_secs % 60;

        let mut year = 1970;
        loop {
            let is_leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
            let ydays = if is_leap { 366 } else { 365 };
            if days < ydays {
                break;
            }
            days -= ydays;
            year += 1;
        }

        let is_leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
        let mdays = [
            31,
            if is_leap { 29 } else { 28 },
            31,
            30,
            31,
            30,
            31,
            31,
            30,
            31,
            30,
            31,
        ];

        let mut month = 1;
        for &d in &mdays {
            if days < d {
                break;
            }
            days -= d;
            month += 1;
        }
        let day = days + 1;

        format!("{year:04}-{month:02}-{day:02}T{hour:02}:{min:02}:{sec:02}Z")
    }
}

pub fn record_export(
    db: &Database,
    export_kind: &str,
    destination_path: &str,
    manifest_path: Option<&str>,
    status: &str,
    error: Option<&str>,
    items_count: i64,
) -> Result<(), String> {
    let export_id = Uuid::new_v4().to_string();
    let now = current_utc_timestamp();

    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn
    .execute(
      "INSERT INTO exports (id, export_kind, destination_path, manifest_path, status, error, items_count, created_at, updated_at, provenance)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'deterministic_transform')",
      params![
        export_id,
        export_kind,
        destination_path,
        manifest_path,
        status,
        error,
        items_count,
        now,
        now,
      ],
    )
    .map_err(|e| {
        format!("The export was written to {destination_path}, but Mereth could not add it to the export history: {e}")
    })?;

    Ok(())
}

fn yaml_opt_str(value: Option<&str>) -> String {
    match value {
        Some(v) => serde_json::to_string(v).unwrap_or_else(|_| format!("{v:?}")),
        None => "null".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::yaml_opt_str;

    #[test]
    fn yaml_opt_str_formats_options_without_rust_debug_syntax() {
        assert_eq!(yaml_opt_str(None), "null");
        assert_eq!(yaml_opt_str(Some("Jane Doe")), "\"Jane Doe\"");
        assert_eq!(yaml_opt_str(Some("10.1000/xyz")), "\"10.1000/xyz\"");
    }
}
