//! Mereth Reader — Safe export destinations (FR-14.6)
//!
//! Every native export writer commits through this module, which enforces:
//! - **No unapproved overwrite.** Existing output is replaced only when the
//!   caller passes the fingerprint of the exact content the user approved.
//! - **No partial output.** Content is staged beside the destination, flushed,
//!   then moved into place. A failed package export puts back what it replaced.
//!
//! Known limit: the fingerprint is re-checked immediately before the commit, but
//! filesystems offer no portable compare-and-swap, so another program writing in
//! that instant can still be replaced. A process kill during a package commit is
//! not rolled back either; `manifest.json` is moved last, so its absence marks
//! an incomplete package, and the previous files remain in the staging folder.

use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tempfile::{TempDir, TempPath};

pub const CANCELLED: &str = "Export cancelled. Nothing was changed.";

/// Lets a long export report progress and stop before it commits anything.
pub struct ExportControl<'a> {
    pub cancelled: &'a AtomicBool,
    pub progress: &'a dyn Fn(usize, usize),
}

impl ExportControl<'static> {
    /// For callers that neither cancel nor watch.
    pub fn none() -> Self {
        static NEVER: AtomicBool = AtomicBool::new(false);
        ExportControl {
            cancelled: &NEVER,
            progress: &|_, _| {},
        }
    }
}

impl ExportControl<'_> {
    pub fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(CANCELLED.into());
        }
        Ok(())
    }

    pub fn step(&self, done: usize, total: usize) -> Result<(), String> {
        self.check()?;
        (self.progress)(done, total);
        Ok(())
    }
}

const STAGING_PREFIX: &str = ".mereth-export-";
const PREVIEW_BYTES: usize = 400;
const PREVIEW_LINES: usize = 6;
const PREVIEW_ENTRIES: usize = 8;

/// The only top-level entries a Markdown package may create or replace. Nothing
/// else in a user-chosen folder is fingerprinted, moved, or deleted.
pub const PACKAGE_ENTRIES: [&str; 5] = ["notes", "sources", "assets", "reviews", MANIFEST_FILE];
pub const MANIFEST_FILE: &str = "manifest.json";

#[derive(Clone, Debug, serde::Serialize, PartialEq, Eq)]
pub struct DestinationSnapshot {
    pub path: String,
    pub exists: bool,
    /// Approval token for replacing this content. `None` means nothing is there
    /// to replace: the path is absent or an empty folder.
    pub fingerprint: Option<String>,
    pub current_preview: Option<String>,
}

fn inspect_error(error: io::Error) -> String {
    format!("Could not inspect export destination: {error}")
}

/// Inspect a destination without loading an unbounded file into memory.
pub fn inspect_destination(path: &str) -> Result<DestinationSnapshot, String> {
    let destination = Path::new(path);
    let metadata = match fs::metadata(destination) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(DestinationSnapshot {
                path: path.to_string(),
                exists: false,
                fingerprint: None,
                current_preview: None,
            });
        }
        Err(error) => return Err(inspect_error(error)),
    };

    let (fingerprint, current_preview) = if metadata.is_dir() {
        inspect_directory(destination)?
    } else if metadata.is_file() {
        let (hash, preview) = inspect_file(destination)?;
        (Some(hash), preview)
    } else {
        return Err("Export destination must be a regular file or directory".into());
    };

    Ok(DestinationSnapshot {
        path: path.to_string(),
        exists: true,
        fingerprint,
        current_preview,
    })
}

fn inspect_directory(directory: &Path) -> Result<(Option<String>, Option<String>), String> {
    let mut names = Vec::new();
    for entry in fs::read_dir(directory).map_err(inspect_error)? {
        let name = entry.map_err(inspect_error)?.file_name();
        let name = name.to_string_lossy().into_owned();
        if !name.starts_with(STAGING_PREFIX) {
            names.push(name);
        }
    }
    if names.is_empty() {
        return Ok((None, Some("(empty directory)".into())));
    }
    names.sort();
    names.truncate(PREVIEW_ENTRIES);

    let mut hasher = Sha256::new();
    for entry in PACKAGE_ENTRIES {
        hash_tree(directory, Path::new(entry), &mut hasher).map_err(inspect_error)?;
    }
    Ok((
        Some(hex::encode(hasher.finalize())),
        Some(format!("directory containing: {}", names.join(", "))),
    ))
}

/// Folds names, sizes and modification times into `hasher`. Contents are not
/// read: packages may hold many large captures, and an edit changes the mtime.
fn hash_tree(root: &Path, relative: &Path, hasher: &mut Sha256) -> io::Result<()> {
    let path = root.join(relative);
    let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    let name = relative.to_string_lossy();
    hasher.update((name.len() as u64).to_le_bytes());
    hasher.update(name.as_bytes());

    if metadata.is_dir() {
        hasher.update(b"d");
        let mut children = fs::read_dir(&path)?
            .map(|entry| entry.map(|entry| entry.file_name()))
            .collect::<io::Result<Vec<_>>>()?;
        children.sort();
        for child in children {
            hash_tree(root, &relative.join(child), hasher)?;
        }
    } else {
        let modified = metadata
            .modified()?
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        hasher.update(if metadata.is_file() { b"f" } else { b"l" });
        hasher.update(metadata.len().to_le_bytes());
        hasher.update(modified.as_nanos().to_le_bytes());
    }
    Ok(())
}

/// Hashes the whole file; the preview is capped and omitted for binary data.
fn inspect_file(path: &Path) -> Result<(String, Option<String>), String> {
    let mut reader = BufReader::new(fs::File::open(path).map_err(inspect_error)?);
    let mut hasher = Sha256::new();
    let mut preview = Vec::with_capacity(PREVIEW_BYTES);
    let mut buffer = [0_u8; 64 * 1024];
    let mut truncated = false;
    loop {
        let read = reader.read(&mut buffer).map_err(inspect_error)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        let taken = read.min(PREVIEW_BYTES - preview.len());
        preview.extend_from_slice(&buffer[..taken]);
        truncated |= taken < read;
    }
    Ok((
        hex::encode(hasher.finalize()),
        text_preview(&preview, truncated),
    ))
}

fn text_preview(bytes: &[u8], truncated: bool) -> Option<String> {
    let text = match std::str::from_utf8(bytes) {
        Ok(text) => text,
        // The byte cap can split the final character of otherwise valid text.
        Err(error) if truncated && error.error_len().is_none() => {
            std::str::from_utf8(&bytes[..error.valid_up_to()]).ok()?
        }
        Err(_) => return None,
    };
    if text
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return None;
    }
    Some(
        text.lines()
            .take(PREVIEW_LINES)
            .collect::<Vec<_>>()
            .join("\n"),
    )
}

/// Fails unless the destination is still exactly what the user approved.
fn ensure_approved(path: &str, approved: Option<&str>) -> Result<(), String> {
    let current = inspect_destination(path)?.fingerprint;
    match (current.as_deref(), approved) {
        (None, None) => Ok(()),
        (Some(current), Some(approved)) if current == approved => Ok(()),
        (Some(_), None) => Err(format!(
            "Nothing was exported: {path} already has content and replacing it was not confirmed."
        )),
        _ => Err(format!(
            "Nothing was exported: {path} changed after you confirmed it. Export again to review the current content."
        )),
    }
}

fn sync_directory(path: &Path) {
    // Directories cannot be opened for syncing on Windows; this is best effort.
    if let Ok(directory) = fs::File::open(path) {
        let _ = directory.sync_all();
    }
}

/// Atomically writes one export file. `approved` is the fingerprint the user
/// agreed to replace, or `None` when the destination must not exist yet.
pub fn write_file(
    destination: &str,
    contents: &[u8],
    approved: Option<&str>,
) -> Result<(), String> {
    ensure_approved(destination, approved)?;

    // Replace what a symlink points at, as a plain write would, not the link.
    let target = if approved.is_some() {
        fs::canonicalize(destination).map_err(inspect_error)?
    } else {
        PathBuf::from(destination)
    };
    if target.is_dir() {
        return Err(format!("Nothing was exported: {destination} is a folder."));
    }
    let parent = match target.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => return Err("Export destination must be a full file path".into()),
    };
    fs::create_dir_all(parent).map_err(|e| format!("Could not create export folder: {e}"))?;

    let failed = |e: io::Error| format!("Export failed; {destination} was not changed: {e}");
    let mut builder = tempfile::Builder::new();
    builder.prefix(STAGING_PREFIX).suffix(".tmp");
    #[cfg(unix)]
    {
        // Temp files default to owner-only; exports should follow the umask.
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o666));
    }
    let mut staged = builder.tempfile_in(parent).map_err(failed)?;
    staged.write_all(contents).map_err(failed)?;
    if approved.is_some() {
        let permissions = fs::metadata(&target).map_err(failed)?.permissions();
        staged
            .as_file()
            .set_permissions(permissions)
            .map_err(failed)?;
    }
    staged.as_file().sync_all().map_err(failed)?;

    if approved.is_some() {
        ensure_approved(destination, approved)?;
        staged.persist(&target).map_err(|e| failed(e.error))?;
    } else {
        staged
            .persist_noclobber(&target)
            .map_err(|e| failed(e.error))?;
    }
    sync_directory(parent);
    Ok(())
}

/// A Markdown package being assembled inside its destination folder.
///
/// Files are merged into the chosen folder rather than swapping the folder
/// itself, because users may pick one that also holds unrelated files.
pub struct PackageStaging {
    root: PathBuf,
    destination: String,
    approved: Option<String>,
    staging: Option<TempDir>,
    files: Vec<PathBuf>,
    created_root: bool,
}

impl PackageStaging {
    pub fn begin(destination: &str, approved: Option<&str>) -> Result<Self, String> {
        ensure_approved(destination, approved)?;
        let root = PathBuf::from(destination);
        let created_root = !root.exists();
        fs::create_dir_all(&root).map_err(|e| format!("Could not create export folder: {e}"))?;
        if !root.is_dir() {
            return Err(format!(
                "Nothing was exported: {destination} is not a folder."
            ));
        }
        let mut package = Self {
            root,
            destination: destination.to_string(),
            approved: approved.map(str::to_string),
            staging: None,
            files: Vec::new(),
            created_root,
        };
        let staging = tempfile::Builder::new()
            .prefix(STAGING_PREFIX)
            .tempdir_in(&package.root)
            .map_err(|e| format!("Could not stage the export: {e}"))?;
        for area in ["new", "previous"] {
            fs::create_dir(staging.path().join(area))
                .map_err(|e| format!("Could not stage the export: {e}"))?;
        }
        package.staging = Some(staging);
        Ok(package)
    }

    fn area(&self, name: &str) -> PathBuf {
        self.staging
            .as_ref()
            .expect("staging folder exists until the package is dropped")
            .path()
            .join(name)
    }

    /// Reserves `relative` in the staging area. Record IDs become file names,
    /// so anything that could leave the package is refused.
    fn reserve(&mut self, relative: &str) -> Result<PathBuf, String> {
        let path = PathBuf::from(relative);
        let mut components = path.components();
        let owned = matches!(
            components.next(),
            Some(Component::Normal(first))
                if PACKAGE_ENTRIES.iter().any(|entry| first == *entry)
        );
        if !owned || !components.all(|part| matches!(part, Component::Normal(_))) {
            return Err(format!("Refusing unsafe export path: {relative}"));
        }
        let staged = self.area("new").join(&path);
        if let Some(parent) = staged.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Could not stage {relative}: {e}"))?;
        }
        self.files.push(path);
        Ok(staged)
    }

    pub fn write(&mut self, relative: &str, contents: &[u8]) -> Result<(), String> {
        let staged = self.reserve(relative)?;
        fs::File::create(staged)
            .and_then(|mut file| {
                file.write_all(contents)?;
                file.sync_all()
            })
            .map_err(|e| format!("Could not stage {relative}: {e}"))
    }

    pub fn copy(&mut self, source: &Path, relative: &str) -> Result<(), String> {
        let staged = self.reserve(relative)?;
        let mut source = fs::File::open(source)
            .map_err(|e| format!("Could not read the source of {relative}: {e}"))?;
        fs::File::create(staged)
            .and_then(|mut file| {
                io::copy(&mut source, &mut file)?;
                file.sync_all()
            })
            .map_err(|e| format!("Could not stage {relative}: {e}"))
    }

    /// Moves staged files into place, restoring the previous files on failure.
    pub fn commit(mut self) -> Result<(), String> {
        ensure_approved(&self.destination, self.approved.as_deref())?;
        // Writing through a linked folder would touch files outside the package.
        for entry in PACKAGE_ENTRIES {
            let path = self.root.join(entry);
            if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
                return Err(format!(
                    "Nothing was exported: {} is a link to another location.",
                    path.display()
                ));
            }
        }

        // The manifest marks a complete package, so it always lands last.
        self.files
            .sort_by_key(|path| path == Path::new(MANIFEST_FILE));
        let manifest_at = self
            .files
            .partition_point(|path| path != Path::new(MANIFEST_FILE));
        let (files, manifest) = self.files.split_at(manifest_at);
        let (new, previous) = (self.area("new"), self.area("previous"));
        let mut replaced = Vec::new();
        let mut installed = Vec::new();
        let mut created = Vec::new();
        let mut install = |relative: &PathBuf| -> io::Result<()> {
            let target = self.root.join(relative);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
            }
            if fs::symlink_metadata(&target).is_ok() {
                if self.approved.is_none() {
                    return Err(io::ErrorKind::AlreadyExists.into());
                }
                let backup = previous.join(relative);
                if let Some(parent) = backup.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::rename(&target, backup)?;
                replaced.push(relative.clone());
            }
            TempPath::try_from_path(new.join(relative))?
                .persist_noclobber(&target)
                .map_err(|e| e.error)?;
            installed.push(relative.clone());
            Ok(())
        };
        let result = files
            .iter()
            .try_for_each(&mut install)
            .and_then(|()| {
                // The layout is fixed, so areas with nothing to export still get a folder.
                PACKAGE_ENTRIES
                    .iter()
                    .filter(|entry| **entry != MANIFEST_FILE)
                    .try_for_each(|entry| {
                        let path = self.root.join(entry);
                        let missing = !path.exists();
                        fs::create_dir_all(&path)?;
                        if missing {
                            created.push(path);
                        }
                        Ok(())
                    })
            })
            .and_then(|()| manifest.iter().try_for_each(&mut install));

        let Err(error) = result else {
            for directory in PACKAGE_ENTRIES {
                sync_directory(&self.root.join(directory));
            }
            sync_directory(&self.root);
            return Ok(());
        };

        let mut restored = true;
        for relative in installed {
            restored &= fs::remove_file(self.root.join(relative)).is_ok();
        }
        for relative in replaced {
            let target = self.root.join(&relative);
            restored &= !target.exists() && fs::rename(previous.join(relative), target).is_ok();
        }
        // Removes only empty folders that this commit added.
        for directory in created {
            let _ = fs::remove_dir(directory);
        }
        if restored {
            return Err(format!(
                "Export failed; the previous files in {} were kept: {error}",
                self.destination
            ));
        }
        // Dropping the staging folder now would delete the user's only copy.
        let kept = self.staging.take().map(TempDir::keep).unwrap_or_default();
        Err(format!(
            "Export failed and some previous files could not be put back. They are saved in {}: {error}",
            kept.join("previous").display()
        ))
    }
}

impl Drop for PackageStaging {
    fn drop(&mut self) {
        self.staging.take();
        if self.created_root && !self.root.join(MANIFEST_FILE).exists() {
            // Removes only empty folders, so real content is never deleted.
            for entry in PACKAGE_ENTRIES {
                let _ = fs::remove_dir(self.root.join(entry));
            }
            let _ = fs::remove_dir(&self.root);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn fingerprint(path: &Path) -> Option<String> {
        inspect_destination(path.to_str().unwrap())
            .unwrap()
            .fingerprint
    }

    fn leftovers(directory: &Path) -> usize {
        fs::read_dir(directory)
            .unwrap()
            .filter(|entry| {
                let name = entry.as_ref().unwrap().file_name();
                name.to_string_lossy().starts_with(STAGING_PREFIX)
            })
            .count()
    }

    #[test]
    fn inspection_covers_missing_directories_binary_and_large_files() {
        let dir = tempdir().unwrap();
        let missing = dir.path().join("missing.csv");
        let absent = inspect_destination(missing.to_str().unwrap()).unwrap();
        assert!(!absent.exists);
        assert_eq!(absent.fingerprint, None);

        let package = dir.path().join("package");
        fs::create_dir(&package).unwrap();
        let empty = inspect_destination(package.to_str().unwrap()).unwrap();
        assert!(empty.exists);
        assert_eq!(empty.fingerprint, None);

        fs::write(package.join("zeta.md"), b"z").unwrap();
        fs::write(package.join("alpha.md"), b"a").unwrap();
        let directory = inspect_destination(package.to_str().unwrap()).unwrap();
        assert!(directory.fingerprint.is_some());
        assert_eq!(
            directory.current_preview.as_deref(),
            Some("directory containing: alpha.md, zeta.md")
        );

        let binary = dir.path().join("export.bin");
        fs::write(&binary, [0_u8, 0xff, 1]).unwrap();
        let snapshot = inspect_destination(binary.to_str().unwrap()).unwrap();
        assert!(snapshot.fingerprint.is_some());
        assert_eq!(snapshot.current_preview, None);

        let large = dir.path().join("large.txt");
        let contents = "x".repeat(2 * 1024 * 1024);
        fs::write(&large, &contents).unwrap();
        let snapshot = inspect_destination(large.to_str().unwrap()).unwrap();
        assert_eq!(
            snapshot.fingerprint,
            Some(hex::encode(Sha256::digest(contents.as_bytes())))
        );
        assert_eq!(snapshot.current_preview, Some("x".repeat(PREVIEW_BYTES)));

        // The cap lands inside a two-byte character.
        fs::write(&large, format!("x{}", "é".repeat(400))).unwrap();
        let snapshot = inspect_destination(large.to_str().unwrap()).unwrap();
        assert!(snapshot.current_preview.unwrap().starts_with("xé"));
    }

    #[test]
    fn file_is_replaced_only_with_a_current_approval() {
        let dir = tempdir().unwrap();
        let file = dir.path().join("out.csv");
        let path = file.to_str().unwrap();

        write_file(path, b"one", None).unwrap();
        assert!(write_file(path, b"two", None)
            .unwrap_err()
            .contains("not confirmed"));
        assert_eq!(fs::read(&file).unwrap(), b"one");

        let approved = fingerprint(&file);
        fs::write(&file, b"edited elsewhere").unwrap();
        assert!(write_file(path, b"two", approved.as_deref())
            .unwrap_err()
            .contains("changed after"));
        assert_eq!(fs::read(&file).unwrap(), b"edited elsewhere");

        write_file(path, b"two", fingerprint(&file).as_deref()).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");

        // An approved file that has since vanished is a change too.
        let approved = fingerprint(&file);
        fs::remove_file(&file).unwrap();
        assert!(write_file(path, b"three", approved.as_deref()).is_err());
        assert!(!file.exists());
        assert_eq!(leftovers(dir.path()), 0);
    }

    #[test]
    fn package_merges_without_touching_unrelated_files() {
        let dir = tempdir().unwrap();
        let path = dir.path().to_str().unwrap();
        fs::write(dir.path().join("mine.txt"), b"mine").unwrap();
        fs::create_dir(dir.path().join("notes")).unwrap();
        fs::write(dir.path().join("notes/a.md"), b"old").unwrap();
        fs::write(dir.path().join("notes/mine.md"), b"mine").unwrap();

        assert!(PackageStaging::begin(path, None).is_err());

        let approved = fingerprint(dir.path());
        let mut package = PackageStaging::begin(path, approved.as_deref()).unwrap();
        package.write(MANIFEST_FILE, b"{}").unwrap();
        package.write("notes/a.md", b"new").unwrap();
        assert_eq!(fs::read(dir.path().join("notes/a.md")).unwrap(), b"old");
        package.commit().unwrap();

        assert_eq!(fs::read(dir.path().join("notes/a.md")).unwrap(), b"new");
        assert_eq!(fs::read(dir.path().join("notes/mine.md")).unwrap(), b"mine");
        assert_eq!(fs::read(dir.path().join("mine.txt")).unwrap(), b"mine");
        assert_eq!(leftovers(dir.path()), 0);
    }

    #[test]
    fn package_commit_failure_restores_previous_files() {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("notes")).unwrap();
        fs::write(dir.path().join("notes/a.md"), b"old").unwrap();
        // A file where a folder is needed makes the second install fail.
        fs::write(dir.path().join("sources"), b"in the way").unwrap();

        let approved = fingerprint(dir.path());
        let mut package =
            PackageStaging::begin(dir.path().to_str().unwrap(), approved.as_deref()).unwrap();
        package.write("notes/a.md", b"new").unwrap();
        package.write("sources/s.md", b"new").unwrap();
        package.write(MANIFEST_FILE, b"{}").unwrap();
        assert!(package.commit().unwrap_err().contains("were kept"));

        assert_eq!(fs::read(dir.path().join("notes/a.md")).unwrap(), b"old");
        assert_eq!(fs::read(dir.path().join("sources")).unwrap(), b"in the way");
        assert!(!dir.path().join(MANIFEST_FILE).exists());
        assert_eq!(leftovers(dir.path()), 0);
    }

    #[test]
    fn package_folder_failure_happens_before_the_manifest_is_written() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join(MANIFEST_FILE), b"old manifest").unwrap();
        // Nothing is exported to `reviews`, so only creating its folder fails.
        fs::write(dir.path().join("reviews"), b"in the way").unwrap();

        let approved = fingerprint(dir.path());
        let mut package =
            PackageStaging::begin(dir.path().to_str().unwrap(), approved.as_deref()).unwrap();
        package.write("notes/a.md", b"new").unwrap();
        package.write(MANIFEST_FILE, b"{}").unwrap();
        assert!(package.commit().unwrap_err().contains("were kept"));

        assert_eq!(
            fs::read(dir.path().join(MANIFEST_FILE)).unwrap(),
            b"old manifest"
        );
        assert!(!dir.path().join("notes/a.md").exists());
        assert!(!dir.path().join("sources").exists());
        assert_eq!(leftovers(dir.path()), 0);
    }

    #[test]
    fn package_rejects_changes_made_while_staging_and_unsafe_names() {
        let dir = tempdir().unwrap();
        let root = dir.path().join("export");
        let path = root.to_str().unwrap();

        let mut package = PackageStaging::begin(path, None).unwrap();
        for unsafe_path in ["notes/../../x.md", "/etc/x", "other/x.md", "../x"] {
            assert!(package.write(unsafe_path, b"x").is_err(), "{unsafe_path}");
        }
        package.write("notes/a.md", b"new").unwrap();
        fs::create_dir(root.join("notes")).unwrap();
        fs::write(root.join("notes/a.md"), b"theirs").unwrap();
        assert!(package.commit().is_err());
        assert_eq!(fs::read(root.join("notes/a.md")).unwrap(), b"theirs");

        // Abandoning an export into a new folder leaves nothing behind.
        let fresh = dir.path().join("fresh");
        drop(PackageStaging::begin(fresh.to_str().unwrap(), None).unwrap());
        assert!(!fresh.exists());
    }

    #[cfg(unix)]
    #[test]
    fn links_are_followed_for_files_and_refused_for_package_folders() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = tempdir().unwrap();
        let real = dir.path().join("real.csv");
        let link = dir.path().join("link.csv");
        fs::write(&real, b"old").unwrap();
        fs::set_permissions(&real, fs::Permissions::from_mode(0o640)).unwrap();
        symlink(&real, &link).unwrap();
        write_file(
            link.to_str().unwrap(),
            b"new",
            fingerprint(&link).as_deref(),
        )
        .unwrap();
        assert_eq!(fs::read(&real).unwrap(), b"new");
        assert_eq!(
            fs::metadata(&real).unwrap().permissions().mode() & 0o777,
            0o640
        );
        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());

        let package_dir = dir.path().join("package");
        let outside = dir.path().join("outside");
        fs::create_dir(&package_dir).unwrap();
        fs::create_dir(&outside).unwrap();
        symlink(&outside, package_dir.join("notes")).unwrap();
        let mut package = PackageStaging::begin(
            package_dir.to_str().unwrap(),
            fingerprint(&package_dir).as_deref(),
        )
        .unwrap();
        package.write("notes/a.md", b"new").unwrap();
        assert!(package.commit().unwrap_err().contains("is a link"));
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    }
}
