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

/// What to put in a package (FR-14.2). `None` means everything of that kind.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExportSelection {
    #[serde(default)]
    pub document_ids: Option<Vec<String>>,
    #[serde(default)]
    pub note_ids: Option<Vec<String>>,
}

impl ExportSelection {
    fn is_everything(&self) -> bool {
        self.document_ids.is_none() && self.note_ids.is_none()
    }
}

fn selected(ids: &Option<Vec<String>>, id: &str) -> bool {
    ids.as_ref().map_or(true, |ids| ids.iter().any(|x| x == id))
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
    export_markdown_selection_with(
        db,
        app_dir,
        destination_dir,
        approved_fingerprint,
        &ExportSelection::default(),
        control,
    )
}

pub fn export_markdown_selection_with(
    db: &Database,
    app_dir: &Path,
    destination_dir: &str,
    approved_fingerprint: Option<&str>,
    selection: &ExportSelection,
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
        .filter(|note| note.note_type != "scratch" && selected(&selection.note_ids, &note.id))
        .collect();
    let documents: Vec<_> = db
        .get_documents()?
        .into_iter()
        .filter(|doc| selected(&selection.document_ids, &doc.id))
        .collect();
    let palette = load_palette(db)?;
    let total = notes.len() + documents.len() + 1;

    // 1. Export Notes
    for (done, note) in notes.iter().enumerate() {
        control.step(done, total)?;
        let rel_path = format!("notes/{}.md", note.id);
        let evidence = db.get_note_evidence_blocks(&note.id)?;
        let attached = db.list_evidence_blocks(&note.id)?;

        let mut tags: Vec<String> = evidence.iter().flat_map(|b| b.tags.clone()).collect();
        tags.sort();
        tags.dedup();
        let mut content = format!(
            "---\ntitle: {}\nid: {}\ntype: {}\ncreated_at: {}\nupdated_at: {}\nprovenance: {}\ntags: {}\n---\n\n# {}\n\n{}\n\n[Open in Mereth Reader](mereth://note/{})\n",
            quoted(&note.title),
            quoted(&note.id),
            quoted(&note.note_type),
            quoted(&note.created_at),
            quoted(&note.updated_at),
            quoted(&note.provenance),
            serde_json::to_string(&tags).map_err(|e| e.to_string())?,
            note.title,
            note.body_markdown,
            note.id,
        );
        if !evidence.is_empty() {
            content.push_str("\n## Attached Evidence\n\n");
        }
        for block in &evidence {
            let Some(extra) = attached.iter().find(|a| a.id == block.id) else {
                continue;
            };
            let picture = app_dir.join(&extra.image_path);
            let has_picture = !extra.image_path.is_empty()
                && validate_asset_relative_path(&extra.image_path).is_ok()
                && picture.is_file();
            if has_picture {
                let asset_path = format!("assets/evidence_{}.png", block.id);
                package.copy(&picture, &asset_path)?;
                content.push_str(&format!("![Area excerpt](../{asset_path})\n\n"));
                asset_entries.push(ManifestEntry {
                    id: block.id.clone(),
                    path: asset_path,
                    kind: "asset".to_string(),
                    provenance: None,
                });
            }
            if !has_picture || !block.quote.is_empty() {
                content.push_str(&blockquote(&block.quote));
            }
            content.push_str(&format!(
                "— Page {} ({})\n\n",
                block.page_label, extra.document_title
            ));
            if !block.user_comment.is_empty() {
                content.push_str(&format!("**Comment:** {}\n\n", block.user_comment));
            }
            content.push_str(&metadata_lines(&palette, &block.color, &block.tags));
            content.push_str(&format!("**Evidence ID:** `{}`", block.id));
            if let Some(annotation_id) = &block.annotation_id {
                content.push_str(&format!(" · **Annotation ID:** `{annotation_id}`"));
            }
            content.push('\n');
            if let Some(document_id) = &block.document_id {
                content.push_str(&format!(
                    "\n[Open in Mereth Reader]({})",
                    document_link(
                        document_id,
                        block.page_index,
                        block.annotation_id.as_deref()
                    )
                ));
                if documents.iter().any(|doc| &doc.id == document_id) {
                    let anchor = block
                        .annotation_id
                        .as_ref()
                        .map(|id| format!("#ann-{id}"))
                        .unwrap_or_default();
                    content.push_str(&format!(
                        " · [Source in this export](../sources/source_{document_id}.md{anchor})"
                    ));
                }
                content.push('\n');
            }
            content.push('\n');
        }
        package.write(&rel_path, content.as_bytes())?;

        note_entries.push(ManifestEntry {
            id: note.id.clone(),
            path: rel_path,
            kind: "markdown".to_string(),
            provenance: Some(note.provenance.clone()),
        });
    }

    // 2. Export Sources, their annotations and area captures
    for (done, doc) in documents.iter().enumerate() {
        control.step(notes.len() + done, total)?;
        let rel_path = format!("sources/source_{}.md", doc.id);
        let annotations = db.get_annotations_for_document(&doc.id, false)?;

        let mut content = format!(
            "---\nid: {}\ntitle: {}\nauthor: {}\nsha256_hash: {}\ndoi: {}\ntags: {}\ncreated_at: {}\nprovenance: {}\n---\n\n# {}\n\n",
            quoted(&doc.id),
            quoted(&doc.title),
            yaml_opt_str(doc.author.as_deref()),
            quoted(&doc.sha256_hash),
            yaml_opt_str(doc.doi.as_deref()),
            serde_json::to_string(&doc.tags).map_err(|e| e.to_string())?,
            quoted(&doc.created_at),
            quoted(&doc.provenance),
            doc.title
        );

        if let Some(author) = &doc.author {
            content.push_str(&format!("**Author:** {author}\n\n"));
        }
        content.push_str(&format!("**SHA-256:** `{}`\n\n", doc.sha256_hash));
        content.push_str("## Annotations\n\n");

        if annotations.is_empty() {
            content.push_str("_No annotations recorded for this source._\n");
        }
        for ann in &annotations {
            let page = page_label(&ann.page_label, ann.page_index);
            content.push_str(&format!(
                "<a id=\"ann-{}\"></a>\n\n### Page {page} · {}\n\n",
                ann.id, ann.annotation_type
            ));
            for asset in db.get_annotation_assets(&ann.id)? {
                let source = app_dir.join(&asset.relative_path);
                if validate_asset_relative_path(&asset.relative_path).is_err() || !source.is_file()
                {
                    continue;
                }
                let asset_path = format!("assets/{}.png", asset.id);
                package.copy(&source, &asset_path)?;
                content.push_str(&format!("![Area capture](../{asset_path})\n\n"));
                asset_entries.push(ManifestEntry {
                    id: asset.id.clone(),
                    path: asset_path,
                    kind: "asset".to_string(),
                    provenance: Some(asset.provenance.clone()),
                });
            }
            if !ann.quote.is_empty() {
                content.push_str(&blockquote(&ann.quote));
                content.push_str(&format!("— Page {page} ({})\n\n", doc.title));
            }
            if !ann.comment.is_empty() {
                content.push_str(&format!("**Comment:** {}\n\n", ann.comment));
            }
            content.push_str(&metadata_lines(&palette, &ann.color, &ann.tags));
            content.push_str(&format!(
                "**Annotation ID:** `{}`\n\n[Open in Mereth Reader]({})\n\n",
                ann.id,
                document_link(&doc.id, ann.page_index, Some(&ann.id))
            ));
        }

        package.write(&rel_path, content.as_bytes())?;

        source_entries.push(ManifestEntry {
            id: doc.id.clone(),
            path: rel_path,
            kind: "markdown".to_string(),
            provenance: Some(doc.provenance.clone()),
        });
    }

    // 3. Export Reviews: every status, so drafts are not silently lost.
    let mut review_content = String::new();
    for prompt in db.list_review_prompts(None)? {
        let annotation = match &prompt.annotation_id {
            Some(id) => db.get_annotation_by_id(id)?,
            None => None,
        };
        let note = match &prompt.note_id {
            Some(id) => db.get_note(id)?,
            None => None,
        };
        let note_included = note
            .as_ref()
            .is_some_and(|n| notes.iter().any(|x| x.id == n.id));
        let book_included = annotation
            .as_ref()
            .is_some_and(|a| documents.iter().any(|d| d.id == a.document_id));
        if !(selection.is_everything() || note_included || book_included) {
            continue;
        }

        let mark = match prompt.status.as_str() {
            "draft" => "**DRAFT — not adopted for review**\n\n",
            "retired" => "**RETIRED — no longer reviewed**\n\n",
            _ => "",
        };
        review_content.push_str(&format!(
            "### {}\n\n{mark}**Type:** {}\n\n**Answer:**\n{}\n\n",
            prompt.question, prompt.prompt_type, prompt.answer
        ));
        if !prompt.cue.is_empty() {
            review_content.push_str(&format!("**Cue:** {}\n\n", prompt.cue));
        }
        if let Some(ann) = &annotation {
            let title = document_title(db, &ann.document_id)?;
            review_content.push_str(&format!(
                "**Source:** {title}, p. {} · [Open in Mereth Reader]({})",
                page_label(&ann.page_label, ann.page_index),
                document_link(&ann.document_id, ann.page_index, Some(&ann.id))
            ));
            if book_included {
                review_content.push_str(&format!(
                    " · [Source in this export](../sources/source_{}.md#ann-{})",
                    ann.document_id, ann.id
                ));
            }
            review_content.push_str("\n\n");
        }
        if let Some(note) = &note {
            review_content.push_str(&format!(
                "**Source note:** {} · [Open in Mereth Reader](mereth://note/{})",
                note.title, note.id
            ));
            if note_included {
                review_content.push_str(&format!(
                    " · [Note in this export](../notes/{}.md)",
                    note.id
                ));
            }
            review_content.push_str("\n\n");
        }
        if annotation.is_none() && note.is_none() {
            review_content.push_str("**Source:** removed\n\n");
        }
        review_content.push_str(&format!(
            "**Prompt ID:** `{}` · [Open in Mereth Reader](mereth://review/{})\n\n---\n\n",
            prompt.id, prompt.id
        ));
    }
    if !review_content.is_empty() {
        let rel_path = "reviews/review_prompts.md".to_string();
        package.write(
            &rel_path,
            format!("# Review Prompts\n\n{review_content}").as_bytes(),
        )?;
        review_entries.push(ManifestEntry {
            id: "review_prompts".to_string(),
            path: rel_path,
            kind: "review".to_string(),
            provenance: Some("user_authored".to_string()),
        });
    }

    // 4. Build and serialize manifest.json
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

    // 5. Record export in database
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

#[derive(Deserialize)]
struct PaletteEntry {
    key: String,
    color: String,
    label: String,
}

/// The user's colour labels, or the shipped ones (mirrors `annotationTypes.ts`).
fn load_palette(db: &Database) -> Result<Vec<PaletteEntry>, String> {
    let stored = db
        .get_settings()?
        .into_iter()
        .find(|s| s.key == "annotation_palette")
        .and_then(|s| serde_json::from_str::<Vec<PaletteEntry>>(&s.value).ok())
        .filter(|palette| !palette.is_empty());
    Ok(stored.unwrap_or_else(|| {
        [
            ("claim", "#d9bd3a", "Claim"),
            ("evidence", "#8fb583", "Evidence"),
            ("question", "#7ea3c6", "Question"),
            ("disagree", "#ec3013", "Disagree"),
            ("support", "#9b9797", "Support"),
        ]
        .into_iter()
        .map(|(key, color, label)| PaletteEntry {
            key: key.to_string(),
            color: color.to_string(),
            label: label.to_string(),
        })
        .collect()
    }))
}

/// Colour, colour label and tags of an annotation or evidence block.
fn metadata_lines(palette: &[PaletteEntry], color: &str, tags: &[String]) -> String {
    let mut lines = String::new();
    if !color.is_empty() {
        match palette.iter().find(|entry| entry.key == color) {
            Some(entry) => lines.push_str(&format!(
                "**Colour:** {} ({})\n\n",
                entry.label, entry.color
            )),
            None => lines.push_str(&format!("**Colour:** {color}\n\n")),
        }
    }
    if !tags.is_empty() {
        let tags: Vec<String> = tags.iter().map(|tag| format!("#{tag}")).collect();
        lines.push_str(&format!("**Tags:** {}\n\n", tags.join(" ")));
    }
    lines
}

fn blockquote(text: &str) -> String {
    let lines: Vec<String> = text.lines().map(|line| format!("> {line}")).collect();
    if lines.is_empty() {
        "> \n\n".to_string()
    } else {
        format!("{}\n\n", lines.join("\n"))
    }
}

fn page_label(label: &str, page_index: i64) -> String {
    if label.is_empty() {
        (page_index + 1).to_string()
    } else {
        label.to_string()
    }
}

fn document_link(document_id: &str, page_index: i64, annotation_id: Option<&str>) -> String {
    let annotation = annotation_id
        .map(|id| format!("&annotation={id}"))
        .unwrap_or_default();
    // Links carry the 1-based physical page.
    format!(
        "mereth://document/{document_id}?page={}{annotation}",
        page_index + 1
    )
}

/// Includes books removed from the library, which keep their annotations.
fn document_title(db: &Database, document_id: &str) -> Result<String, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT title FROM documents WHERE id = ?1",
        params![document_id],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

fn quoted(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| format!("{value:?}"))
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
