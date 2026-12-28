//! Mereth Reader — Annotated PDF copy (PRD FR-14.3)
//!
//! The webview embeds the annotations; this module is the only thing that
//! touches files. It never writes over a library PDF, commits through
//! `destination::write_file`, and puts a sidecar manifest beside the copy.

use crate::db::{Database, Document};
use crate::export::destination::{inspect_destination, write_file};
use crate::export::markdown::record_export;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

const SIDECAR_SCHEMA: &str = "mereth.annotated-pdf";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    destination: String,
    approved_fingerprint: Option<String>,
    sidecar: serde_json::Map<String, serde_json::Value>,
}

fn library_documents(db: &Database) -> Result<Vec<Document>, String> {
    let mut documents = db.get_documents()?;
    documents.extend(db.get_removed_documents()?);
    Ok(documents)
}

/// The bytes to annotate, only if they are still the ones the library knows.
pub fn read_source_pdf(db: &Database, document_id: &str) -> Result<Vec<u8>, String> {
    let document = db
        .get_document_by_id(document_id)?
        .ok_or("Document not found")?;
    let bytes = fs::read(&document.filepath).map_err(|e| format!("Could not read the PDF: {e}"))?;
    if hex::encode(Sha256::digest(&bytes)) != document.sha256_hash {
        return Err(
            "The PDF has changed since it was last opened. Open it in Mereth, then export again."
                .into(),
        );
    }
    Ok(bytes)
}

fn refuse_library_files(db: &Database, app_dir: &Path, destination: &Path) -> Result<(), String> {
    let refused = || {
        Err::<(), String>(
            "Nothing was exported: choose a new file, not a PDF that Mereth reads from.".into(),
        )
    };
    let private = fs::canonicalize(app_dir).map_err(|e| e.to_string())?;
    let parent = destination.parent().and_then(|p| fs::canonicalize(p).ok());
    if parent.is_some_and(|p| p.starts_with(&private)) {
        return refused();
    }
    let Ok(target) = fs::canonicalize(destination) else {
        return Ok(());
    };
    // The content check also catches links and second spellings of a path.
    let content =
        hex::encode(Sha256::digest(fs::read(&target).map_err(|e| {
            format!("Could not inspect export destination: {e}")
        })?));
    for document in library_documents(db)? {
        let paths = [
            Some(&document.filepath),
            document.original_filepath.as_ref(),
        ];
        let same_path = paths
            .into_iter()
            .flatten()
            .any(|path| fs::canonicalize(path).is_ok_and(|found| found == target));
        if same_path || document.sha256_hash == content {
            return refused();
        }
    }
    Ok(())
}

/// `body` is a little-endian u32 length, that much JSON, then the PDF.
pub fn write_annotated_copy(db: &Database, app_dir: &Path, body: &[u8]) -> Result<String, String> {
    let invalid = || "Invalid annotated PDF request".to_string();
    let length = body.get(..4).ok_or_else(invalid)?;
    let length = u32::from_le_bytes(length.try_into().map_err(|_| invalid())?) as usize;
    let rest = &body[4..];
    let header = rest.get(..length).ok_or_else(invalid)?;
    let pdf = &rest[length..];
    let request: Request = serde_json::from_slice(header).map_err(|_| invalid())?;
    if !pdf.starts_with(b"%PDF-") {
        return Err(invalid());
    }

    let destination = PathBuf::from(&request.destination);
    if !destination
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
    {
        return Err("Nothing was exported: the copy must be a .pdf file.".into());
    }
    refuse_library_files(db, app_dir, &destination)?;

    // Only a sidecar Mereth wrote may be replaced.
    let sidecar_path = format!("{}.mereth.json", request.destination);
    let sidecar_approval = match fs::read(&sidecar_path) {
        Ok(bytes) => {
            let ours = serde_json::from_slice::<serde_json::Value>(&bytes)
                .is_ok_and(|v| v["schema"] == SIDECAR_SCHEMA);
            if !ours {
                return Err(format!(
                    "Nothing was exported: {sidecar_path} already exists."
                ));
            }
            inspect_destination(&sidecar_path)?.fingerprint
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(format!("Could not inspect export destination: {error}")),
    };

    let mut sidecar = request.sidecar;
    sidecar.insert("schema".into(), SIDECAR_SCHEMA.into());
    sidecar.insert("schema_version".into(), 1.into());
    sidecar.insert(
        "exported_sha256".into(),
        hex::encode(Sha256::digest(pdf)).into(),
    );
    let sidecar = serde_json::to_vec_pretty(&sidecar).map_err(|e| e.to_string())?;

    let existed = destination.exists();
    write_file(
        &request.destination,
        pdf,
        request.approved_fingerprint.as_deref(),
    )?;
    if let Err(error) = write_file(&sidecar_path, &sidecar, sidecar_approval.as_deref()) {
        if !existed {
            let _ = fs::remove_file(&destination);
        }
        return Err(error);
    }

    record_export(
        db,
        "annotated_pdf",
        &request.destination,
        Some(&sidecar_path),
        "completed",
        None,
        1,
    )?;
    Ok(sidecar_path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::{tempdir, TempDir};

    const ORIGINAL: &[u8] = b"%PDF-1.4 original";
    const COPY: &[u8] = b"%PDF-1.4 annotated";

    struct Fixture {
        app: TempDir,
        out: TempDir,
        db: Database,
        original: PathBuf,
    }

    fn fixture() -> Fixture {
        let app = tempdir().unwrap();
        let out = tempdir().unwrap();
        let db = Database::new(app.path()).unwrap();
        let original = out.path().join("book.pdf");
        fs::write(&original, ORIGINAL).unwrap();
        db.add_document(Document {
            id: "d1".into(),
            title: "Book".into(),
            filepath: original.to_string_lossy().into_owned(),
            sha256_hash: hex::encode(Sha256::digest(ORIGINAL)),
            page_count: 1,
            created_at: "2026-01-01T00:00:00Z".into(),
            updated_at: "2026-01-01T00:00:00Z".into(),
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
        Fixture {
            app,
            out,
            db,
            original,
        }
    }

    fn export(f: &Fixture, destination: &Path, approved: Option<&str>) -> Result<String, String> {
        let header = serde_json::json!({
            "destination": destination.to_string_lossy(),
            "approvedFingerprint": approved,
            "sidecar": { "source": { "title": "Bücher" } },
        })
        .to_string();
        let mut body = (header.len() as u32).to_le_bytes().to_vec();
        body.extend_from_slice(header.as_bytes());
        body.extend_from_slice(COPY);
        write_annotated_copy(&f.db, f.app.path(), &body)
    }

    #[test]
    fn writes_the_copy_and_its_sidecar() {
        let f = fixture();
        let target = f.out.path().join("copy.pdf");
        let sidecar = export(&f, &target, None).unwrap();
        assert_eq!(fs::read(&target).unwrap(), COPY);
        let json: serde_json::Value = serde_json::from_slice(&fs::read(sidecar).unwrap()).unwrap();
        assert_eq!(json["schema"], SIDECAR_SCHEMA);
        assert_eq!(json["source"]["title"], "Bücher");
        assert_eq!(json["exported_sha256"], hex::encode(Sha256::digest(COPY)));
        assert_eq!(fs::read(&f.original).unwrap(), ORIGINAL);
    }

    #[test]
    fn never_writes_over_a_library_pdf_even_when_approved() {
        let f = fixture();
        let approved = inspect_destination(&f.original.to_string_lossy())
            .unwrap()
            .fingerprint;
        assert!(export(&f, &f.original, approved.as_deref()).is_err());
        assert!(export(&f, &f.app.path().join("copy.pdf"), None).is_err());
        assert_eq!(fs::read(&f.original).unwrap(), ORIGINAL);
        assert!(!f.app.path().join("copy.pdf").exists());
    }

    #[test]
    fn replaces_existing_output_only_with_approval() {
        let f = fixture();
        let target = f.out.path().join("copy.pdf");
        fs::write(&target, b"mine").unwrap();
        assert!(export(&f, &target, None).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"mine");
        let approved = inspect_destination(&target.to_string_lossy())
            .unwrap()
            .fingerprint;
        export(&f, &target, approved.as_deref()).unwrap();
        assert_eq!(fs::read(&target).unwrap(), COPY);
    }

    #[test]
    fn leaves_a_foreign_sidecar_and_writes_nothing() {
        let f = fixture();
        let target = f.out.path().join("copy.pdf");
        let sidecar = f.out.path().join("copy.pdf.mereth.json");
        fs::write(&sidecar, b"{}").unwrap();
        assert!(export(&f, &target, None).is_err());
        assert!(!target.exists());
        assert_eq!(fs::read(sidecar).unwrap(), b"{}");
    }

    #[test]
    fn reads_the_source_only_while_it_is_unchanged() {
        let f = fixture();
        assert_eq!(read_source_pdf(&f.db, "d1").unwrap(), ORIGINAL);
        fs::write(&f.original, COPY).unwrap();
        assert!(read_source_pdf(&f.db, "d1")
            .unwrap_err()
            .contains("changed"));
    }
}
