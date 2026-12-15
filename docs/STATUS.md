# Current implementation and validation status

**Audit date:** 2026-10-06. The reader and Knowledge audits were source inspections and did not run tests or the packaged application. A separate validation audit ran bounded build, test, formatting, probe, and configuration checks; it did not complete the frontend suite or `cargo check`, and did not test Windows runtime.

## Release

The latest recorded release is v0.1.5, published for personal use on 2026-09-22. Its automated quality and Windows installer workflows passed, but the final installer was not manually smoke-tested on Windows. Production readiness is not established. Historical release facts and dated evidence remain in [RELEASE_STATUS.md](../RELEASE_STATUS.md).

## Implemented in source

The reader audit found PDF rendering, library/import paths, annotation layers, and parts of launch handling implemented in source. The Knowledge/export audit found native paths for SQLite-backed notes, links/backlinks, revisions, prompts, review scheduling/history, Markdown package export, JSON backup, review CSV/TSV, and restore. These are source-inspection findings; neither audit executed commands or established packaged behavior. See the [reader audit](audits/2026-10-06/reader.md) and [Knowledge/export audit](audits/2026-10-06/knowledge-export.md).

## Partial or known gaps

- Annotated-PDF export is unavailable.
- Active Markdown/JSON/CSV/TSV writers write directly to destination paths. Progress, cancellation, and atomic commit are not implemented in the active path.
- The export UI continues writing if destination inspection rejects. Native writers do not independently enforce a no-clobber/confirmed-overwrite decision. This is an unresolved potential overwrite/data-loss issue.
- Native CSV/TSV lacks source references required by PRD FR-14.5 and the user-facing export contract. It also omits the latest typed response expected by the task/UI contract. Full review event history is required in the JSON backup and is present there; it is not claimed as a CSV requirement. The frontend formatter has a richer schema, but the active UI routes to the native writer.
- Restore has native transactional/filesystem recovery code and source-level round-trip tests. Packaged UI clean-profile restore and recurring drill evidence remain unknown.
- Reader import follows multiple paths rather than one typed controller; managed copies can remain orphaned if registration fails. Missing/invalid launch paths can be dropped, and the launch-listener lifecycle has a source-level race risk.
- Windows installed activation, first-paint/corpus stress, migration/purge recovery, accessibility/scaling, performance, and the full offline acceptance journey are not established; see the date-bound evidence in `RELEASE_STATUS.md`.

## Validation (2026-10-06)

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
