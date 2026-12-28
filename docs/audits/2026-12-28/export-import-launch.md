# Export safety, managed import and launch errors (2026-12-28)

Environment: Ubuntu 24.04 under WSL2, Node 24.18, Rust 1.101, WebKitGTK 2.52. No Windows run and no manual run of the app.

## What changed

| Area | Behaviour now | Where |
| --- | --- | --- |
| Overwrite approval | Native writers refuse existing content unless given the fingerprint the user approved, and check it again just before committing. A failed inspection stops the export. | `src-tauri/src/export/destination.rs` |
| Atomic writes | Files are staged beside the destination, flushed, then moved into place. A failed package export puts replaced files back. | same |
| CSV/TSV | Adds `cloze_index`, `source_reference` and `last_response` after the existing columns. | `review_csv.rs` |
| Export conflict UI | The preview of existing content now appears, "Rename copy" adds one suffix and rechecks the new name, and native errors are shown. | `src/main.tsx`, `destinationSafety.ts` |
| Managed import | Copy and registration are one native command; a failed registration deletes the copy. | `lib.rs`, `src/utils/pdfRegistration.ts` |
| Launch | Missing files and invalid links show an error. The launch listener is registered once. | `launch.rs`, `src/main.tsx` |

## Follow-up after review

- File exports were blocked in the desktop app because `dialog:allow-save` was not granted. It is now, and a test ties dialog calls to the capability file.
- Managed import no longer holds the database lock while copying.
- `manifest.json` is now the last write of a Markdown package.
- Confirming Overwrite or Rename copy shows "Exporting…" and disables the Export button.
- Opening an existing non-PDF file shows an error. A relative path sent from a second instance in another folder may still be ignored.

## Validation

| Check | Result |
| --- | --- |
| `cargo test --locked --lib` | 112 passed, 0 failed |
| `cargo check --locked` | exit 0 |
| `cargo fmt --check` | exit 0 |
| `tsc --noEmit` and `vite build` | exit 0 |
| Full Vitest suite, run as three shards | 662 passed, 0 failed |

The three probe-wrapper failures recorded on 2026-10-06 did not recur, before or after these changes. Their cause was not determined. Without Rust installed, `r2RecoveryGate.test.ts` fails with `spawn cargo ENOENT`.

## Known limits

- Another program writing in the instant between the last check and the move can still be overwritten.
- Killing the process during a package commit is not rolled back. A new package then has no `manifest.json`; replaced files stay in a `.mereth-export-*` folder inside the destination.
- Exports cannot be cancelled and report no percentage.
- The launch listener change has no automated test.
