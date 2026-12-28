# Current implementation and validation status

**Audit date:** 2026-10-06. The reader and Knowledge audits were source inspections and did not run tests or the packaged application. A separate validation audit ran bounded build, test, formatting, probe, and configuration checks; it did not complete the frontend suite or `cargo check`, and did not test Windows runtime.

**Update 2026-12-28:** export safety, managed-import cleanup, launch errors, annotated-PDF copy, export progress/cancel, app-wide drag-and-drop, and stylesheet cleanup were merged into `master` and published in personal-use release v0.2.0. See the [evidence](audits/2026-12-28/export-import-launch.md) and [RELEASE_STATUS.md](../RELEASE_STATUS.md).

**Update 2026-12-28 (later):** the v1 PRD gaps listed in [PLAN.md](PLAN.md) are implemented in source and covered by automated tests. They are not in a published release and have not been validated on Windows.

## Release

The latest recorded release is v0.2.0, published for personal use on 2026-12-28. Its automated quality and Windows installer workflows passed, but the final installer has not yet been manually smoke-tested on Windows (`docs/WINDOWS_VALIDATION.md`). Production readiness is not established. Historical release facts and dated evidence remain in [RELEASE_STATUS.md](../RELEASE_STATUS.md).

## Implemented in source

The reader audit found PDF rendering, library/import paths, annotation layers, and parts of launch handling implemented in source. The Knowledge/export audit found native paths for SQLite-backed notes, links/backlinks, revisions, prompts, review scheduling/history, Markdown package export, JSON backup, review CSV/TSV, and restore. These are source-inspection findings; neither audit executed commands or established packaged behavior. See the [reader audit](audits/2026-10-06/reader.md) and [Knowledge/export audit](audits/2026-10-06/knowledge-export.md).

## Partial or known gaps

- Annotated-PDF copy is implemented for the open book, with a `.mereth.json` manifest beside it. Password-protected PDFs are refused. Not yet checked in other PDF readers or the installed app.
- Exports can be cancelled before they commit, and package and backup exports report progress. Not yet tried in the installed app.
- Export replacement has been tested on Linux only, not on Windows filesystems.
- Restore has native transactional/filesystem recovery code and source-level round-trip tests. A quarterly [restore drill](../.github/workflows/restore-drill.yml) restores into an empty profile; packaged UI clean-profile restore remains unknown.
- Every open route now shares inspection, duplicate handling and registration, and drag-and-drop works app-wide. Not yet tried in the installed Windows app.
- Added since v0.2.0, in source only: a blocking screen when the database cannot be opened; a complete pre-upgrade database backup; refusal of newer databases; collections and reading positions in JSON backups; prompt list; source centring and return; evidence cards in the note editor; session recall; source page on the review screen; thumbnails; page labels and PDF metadata; Quick Copy beyond notes; selectable, fuller Markdown export; note templates; `mereth://` registration; typeset equations; real fullscreen; text size for all interface text; correct display of rotated pages. None has been tried on Windows.
- Restoring an older backup overwrites newer local edits and revives deleted records (open decision, see [PLAN.md](PLAN.md)).
- Windows installed activation, first-paint/corpus stress, migration/purge recovery, accessibility/scaling, performance, and the full offline acceptance journey are not established; see the date-bound evidence in `RELEASE_STATUS.md`.

## Validation (2026-10-06, superseded for the frontend suite and Rust compilation by the 2026-12-28 run)

The validation audit reports:

- **Passed:** direct frontend TypeScript/Vite build; Rust formatting; 102 Rust library tests; installer configuration validator; both direct Node performance/PDF corpus probes.
- **Incomplete/unknown:** full Vitest suite was interrupted (exit 130); three targeted probe tests each failed with empty captured stdout and JSON parse errors, although the underlying scripts passed when run directly. Root cause of the wrapper discrepancy is unknown. `cargo check --locked` was interrupted during compilation and has no final result.
- **Not run:** Windows installer build/install/runtime, Explorer activation, updater round trip, clean-machine checks.
- `pnpm --version` failed because Corepack could not write to a read-only cache (`EROFS`); no install was attempted. The audit used the existing local `node_modules/.bin` tools directly.

Exact commands, per-probe timings/results, and scope are in the separate [validation report](audits/2026-10-06/validation.md). These results do not make the incomplete suite green, establish `cargo check`, or certify Windows runtime behavior. The independent source findings remain in the [reader](audits/2026-10-06/reader.md) and [Knowledge/export](audits/2026-10-06/knowledge-export.md) reports.

## Audits

- [Reader/import/annotation audit (2026-10-06)](audits/2026-10-06/reader.md)
- [Knowledge/review/export audit (2026-10-06)](audits/2026-10-06/knowledge-export.md)
- [Build/test/release validation audit (2026-10-06)](audits/2026-10-06/validation.md)

The audit scope is bounded. Uninspected product paths and platform behavior remain unknown.
