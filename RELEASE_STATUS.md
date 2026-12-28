# Release status and evidence

**Status: v0.2.0 published for personal use; production readiness not established.** This file records what is supported by repository
evidence, not what an unrun build, workflow, or installed application might do.

## v0.2.0 personal-use release on 2026-12-28

Merged the v1 export, data-safety, import, library-removal, annotated-PDF copy,
export progress/cancel, and stylesheet-refactor PR stack (`#19`–`#27`), plus
local design-package alignment for U25.
Release commit: `05f3412b1897a147fbef7e1bab31b8eeefa978f5` (tag `v0.2.0`).
Release notes: [v0.2.0](docs/releases/v0.2.0.md).

- Local frontend verification passed: TypeScript checking, Vite production build, and all 700 frontend tests across 93 files.
- [Quality workflow](https://github.com/roshanmishra86/Mereth-Reader/actions/runs/52300769948) passed, including frontend build/tests, Rust formatting, compilation, and Rust unit tests.
- [Windows installer workflow](https://github.com/roshanmishra86/Mereth-Reader/actions/runs/52300770116) passed, including updater-asset validation.
- Downloaded installer (`Mereth-Reader_0.2.0_x64-setup.exe`, 6,704,105 bytes), signature, and `latest.json` SHA-256 digests matched GitHub's asset digests.
- Installer SHA-256: `dd1628d789dd21c0671998559a367d065ac641290864b0aba0f6a8b6e9158632`.
- Manifest version (`0.2.0`), installer API URL (asset `958555828`), and signature matched the release assets.
- [v0.2.0](https://github.com/roshanmishra86/Mereth-Reader/releases/tag/v0.2.0) published as latest on 2026-12-28 at 13:12:09 UTC.
- Manual Windows 11 validation (`docs/WINDOWS_VALIDATION.md`) has not yet been performed on this installer.

## v0.1.5 close-button fix on 2026-09-22

Granted the main window `core:window:allow-destroy`, required by the existing
save-before-close handler, and updated the security audit allowlist.
Release commit: `b18334b806d7e6c67df8e8f013c83b050c62d1b5` (tag `v0.1.5`).

- [Quality workflow](https://github.com/roshanmishra86/Mereth-Reader/actions/runs/35709539694) passed, including frontend build/tests, Rust formatting, compilation, and unit tests.
- [Windows installer workflow](https://github.com/roshanmishra86/Mereth-Reader/actions/runs/35709550313) passed, including updater-asset validation.
- Downloaded installer, signature, and manifest SHA-256 digests matched GitHub's asset digests.
- Installer SHA-256: `a4a8cfcafcdb1f1ec29e20055b5bb002de2e6c656d7558145763fa1b4a18b120`.
- Manifest version, installer API URL, and signature matched the release assets.
- [v0.1.5](https://github.com/roshanmishra86/Mereth-Reader/releases/tag/v0.1.5) published as latest on 2026-09-22 at 09:27:48 UTC.
- No manual Windows smoke test of this final installer was performed in this session.

## v0.1.4 review on 2026-09-11

The maintainer confirmed Windows testing of the changes since v0.1.3, including
saving/reopening notes, review scheduling, and backup restore, and authorized
the next personal-use release after automated checks. This is reported manual
evidence; a clean-machine test of the final installer has not been independently
observed here. Windows code signing remains unconfigured; updater signatures
are a separate mechanism.

Review found and reproduced an unhandled rejection from the internal completion
promise when a queued note save failed. The fix preserves the caller's error
while handling the internal promise; its regression test failed before the fix
and passed afterward. Rust formatting has been normalized, and CI now checks it.

Release notes: [v0.1.4](docs/releases/v0.1.4.md).

Automated verification on Linux/WSL with Node 24.18.1 and pnpm 12.3.4:

- Frozen-lockfile dependency installation passed.
- TypeScript checking and the Vite production build passed.
- All 651 frontend tests across 86 files passed, including the new regression.
- Rust formatting and the locked Rust compilation check passed.
- All 102 Rust library tests passed on v0.1.4.
- The two-process note recovery probe passed with a 262.53 ms median autosave
  latency for its atomic-file/fsync adapter. It does not measure Tauri/SQLite.

Release commit: `085cf589d1d23d38fc14ef5af1073ad97848b5e9` (tag `v0.1.4`).

- [Quality workflow](https://github.com/roshanmishra86/Mereth-Reader/actions/runs/34584190948) passed.
- [Windows installer workflow](https://github.com/roshanmishra86/Mereth-Reader/actions/runs/34584208115) passed, including draft updater-asset validation.
- Downloaded installer: `Mereth-Reader_0.1.4_x64-setup.exe`, 6,510,647 bytes.
- Installer SHA-256: `45d02c5f161405b3af1bc24fc3a2d7badc666c5ee80b68e221b34137139e8bb1`, matching GitHub's asset digest.
- The downloaded installer signature was cryptographically verified using
  `minisign-verify` 0.2.5 against the public key in `tauri.conf.json`. The manifest
  version and signature matched the installer assets.
- [v0.1.4 was published](https://github.com/roshanmishra86/Mereth-Reader/releases/tag/v0.1.4)
  on 2026-09-11 at 09:36:14 UTC as the latest personal-use release.

## Evidence available in the repository

- The application is configured as a Tauri 2 + React + Rust desktop app with
  SQLite-backed data, a local PDF reader, annotations, notes, review, and
  export/restore command paths.
- `package.json` defines frontend build/test and Tauri development/build scripts.
- `.github/workflows/quality.yml` defines build, frontend test, Rust check, and
  Rust unit-test jobs.
- `.github/workflows/windows-build.yml` is configured to build an NSIS installer
  and attach it to a GitHub Release when a matching `vMAJOR.MINOR.PATCH` tag is
  pushed.
- `src-tauri/tauri.conf.json` configures a per-user NSIS bundle and a PDF file
  association.

These are source and configuration facts. They do **not** establish that the
installed product behaves correctly on Windows.

## Local verification on 2026-08-29

- TypeScript typechecking and the Vite production build passed.
- The frontend suite passed 436/436 tests. Three corpus suites require Node
  subprocess execution and were rerun outside the restricted sandbox.
- `cargo check` and all 85 Rust library tests passed.
- The crate-wide `cargo fmt --check` gate remains red because older Rust files
  outside this change set do not match the current formatter. This is still a
  repository quality-gate blocker; it was not hidden behind a global formatting
  rewrite mixed into the functional changes.

## 2026-10-06 scoped audit and validation interim

Two bounded source audits are preserved in `docs/audits/2026-10-06/reader.md`
and `docs/audits/2026-10-06/knowledge-export.md`. They found substantial reader,
annotation, notes, review, backup, and export implementation in source, while
leaving installed/runtime behavior unknown. The Knowledge/export audit also
identified an overwrite risk when destination inspection fails, non-atomic
direct writes, incomplete native CSV/TSV source and event fields, and the
unavailable annotated-PDF writer. These are implementation findings, not
reproduced runtime failures.

The validation audit reports the direct TypeScript/Vite build, Rust formatting,
102 Rust library tests, installer configuration validator, and direct Node
performance/PDF probes passed. The full Vitest suite was interrupted (exit 130).
Three targeted probe tests failed parsing empty captured stdout, while both
underlying scripts passed directly; the wrapper discrepancy's cause is unknown.
`cargo check --locked` was interrupted during compilation with no final result.
Windows installer/runtime testing was not performed. `pnpm --version` failed
because Corepack could not write to a read-only cache (`EROFS`); no install was
attempted. Exact commands and results are in the separate
`docs/audits/2026-10-06/validation.md`. These outcomes do not replace the
release-specific evidence above or make the incomplete suite green.

## Evidence required for a future release

- All local quality gates pass on the release commit.
- The tag-driven release workflow produces a GitHub Release with a downloadable
  NSIS installer.
- That artifact installs, launches, opens PDFs through Windows Explorer in cold
  and warm activation paths, and survives uninstall/reinstall testing on clean
  Windows 11 x64.
- The PRD Appendix A offline journey passes end to end, including export and a
  clean-profile restore.
- Windows display scaling, accessibility, corpus stress, and performance checks
  are recorded with their environment and results.
- For a public production release, an organization-controlled certificate and
  successful CI signing verification are required. Personal-use releases have
  the documented signing waiver.

The manual checks and how to get a test installer are in
[`docs/WINDOWS_VALIDATION.md`](docs/WINDOWS_VALIDATION.md). It has not been run yet.

## Known product limitations

- This is pre-release software; maintain independent backups of source PDFs and
  research data.
- Review CSV/TSV are exposed through the native destination picker.
  Annotated-PDF copy is implemented in source after v0.1.5; it is untested in the
  installed app and refuses password-protected PDFs.
- Export cancel and progress are untested in the installed app. Atomic writes and confirmed overwrites are
  implemented in source after v0.1.5 and tested on Linux, not on Windows.
- OCR-dependent text search and text annotations are unavailable for scanned
  PDFs; viewing and area capture are the intended fallback.
- Optional local AI, macOS/Linux packaging, other document formats, sync, and
  collaboration are deferred and must not be represented as shipped v1 features.
- No validated production signing path exists. Unsigned Windows pre-release
  installers may trigger trust warnings.

## Updating this record

Change a claim from pending to verified only with a reproducible command result,
workflow URL/run identifier, or dated manual-test record tied to a commit and
environment. Do not infer Windows, signing, CI, or release success from source
configuration alone.
