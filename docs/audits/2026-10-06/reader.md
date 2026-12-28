# Mereth Reader scoped status audit

Scope: reader/library/import/annotation frontend and native import/launch wiring; selective main.tsx, scoped components/utilities, Rust commands, docs/archive/2026-10-06/planned-task-list.md, and docs/archive/2026-10-06/pending-implementation-plan-2026-08-29.md. Source inspection only; no tests/builds run. Existing .gitignore modification preserved; no repository files altered by this audit. No AGENTS.md found beneath the repository parent.

## Findings

- **Reader: implemented in source; runtime gates incomplete.** PDF canvas and text layer render through ReaderCanvas/PdfPageCanvas (ReaderCanvas.tsx:79–105, 342–404; PdfPageCanvas.tsx:230–270). Annotation layers are passed into pages (PdfPageCanvas.tsx:238–249). Opening clears version/annotation/selection state before hydration and rejects stale opens (main.tsx:844–880, 892–925). The old claim that there is no PDF rendering (docs/archive/2026-10-06/planned-task-list.md:58–64) is superseded by its own C8 and 2.1/2.4 updates (lines 78–88, 181–193). First-paint and installed corpus stress gates remain open per 6.12 (lines 391–393).
- **Library: implemented; recovery verification remains partial.** Library has real category/search/sort/layout, removed-items, restore and purge controls (LibraryView.tsx:51–61, 100–191, 344–375). DB soft-remove/restore/list operations exist (src-tauri/src/db/mod.rs:549–573), and ownership/removal fields have migration code (src-tauri/src/db/migrations.rs:895–928). 6.11 appropriately remains open for migration and purge regression evidence (docs/archive/2026-10-06/planned-task-list.md:387–389).
- **Import: implemented, but multiple paths remain.** ImportModal supports native picker, file inspection, duplicate handling, managed-copy selection and drag/drop while the modal is open (ImportModal.tsx:60–112, 127–203, 210–254). A second direct path exists in main.tsx:1034–1070; Library and reader controls still open the modal (main.tsx:1626–1653, 3237). Thus 6.9’s “one typed controller” is partial. Drag/drop registration is modal-scoped, not app-wide. Both managed-copy flows create the copy before db_add_document and show no compensating cleanup in the inspected path (main.tsx:1045–1055; ImportModal.tsx:210–237), so DB failure can leave an orphaned managed PDF.
- **Annotations: implemented in source; runtime readiness unproven.** Editor separates read-only quotation and editable comment, with save/trash/remember/evidence actions (AnnotationEditor.tsx:45–59, 77–133). Page overlays and embedded-PDF preview/import are wired (PageAnnotationLayer.tsx:63–193; EmbeddedAnnotationLayer.tsx:38–109; EmbeddedImportModal.tsx). Typed persistence commands exist (src-tauri/src/lib.rs:590–620). These findings do not establish installed behavior or performance; 6.12 remains open.
- **Native launch/open-with: partial, with a concrete missing-path defect.** Native File menu and shortcuts exist (src-tauri/src/lib.rs:1641–1651); second-instance argv is emitted as launch-route (lib.rs:1676–1690). Frontend subscribes before asking for the initial route (main.tsx:764–775). But Rust route_launch_args only returns a document route for valid existing PDFs; invalid/missing paths fall through to an empty route, losing the error (src-tauri/src/launch.rs:30–88, 159–199). Therefore Explorer missing-file activations cannot be surfaced through that route.
- **Launch listener lifecycle risk.** main.tsx:761–784 re-registers launch-route whenever documents changes. listen() is async, but cleanup has no cancellation guard if setup resolves after cleanup; re-subscription also leaves an event gap. The app-menu listener uses the race-safe pattern (main.tsx:1073–1092). Treat as a source-level reliability defect/risk; Windows runtime reproduction was not attempted.
- **Stale plan claim.** docs/archive/2026-10-06/pending-implementation-plan-2026-08-29.md:57–58 says current Rust lib.rs contains truncated expressions and does not compile. The cited command region is intact now (src-tauri/src/lib.rs:527–620). The same plan’s dirty-tree/tooling claims (lines 63–65) conflict with the earlier audit-time git status, which showed only .gitignore modified. Current status has concurrent documentation changes; those were not made by this audit. No build was run, so current compilation status remains unknown.

## Planning-doc disposition

docs/archive/2026-10-06/planned-task-list.md:58–64 is a stale 2026-08-01 snapshot claiming no rendering, annotations, or real import. Keep only as clearly marked history or archive it after the owner’s documentation pass. Tasks 6.9–6.12 (lines 379–393) correctly remain unchecked, but 6.9 should name the parallel direct/modal routes and modal-only drag/drop; 6.10 should record missing-path route loss and listener lifecycle risk. docs/archive/2026-10-06/pending-implementation-plan-2026-08-29.md should be refreshed: its compile-corruption and dirty-tree statements are stale. Its Windows installed acceptance, renderer stress/first-paint, and migration/purge regression blockers remain valid.

## Unknowns / limits

No build, tests, installed launch, Windows Explorer path matrix, or manual UI run was performed. Source inspection cannot certify runtime correctness. I did not inspect every reader effect, database transaction, or annotation helper. Feature tests existing in the repository are not treated as proof that the integrated product behaves correctly.

## Recommended remaining work

1. Converge picker, modal, drag/drop, menu and launch on one typed controller; clean up managed copies if registration fails.
2. Carry invalid/missing launch paths as visible error payloads and stabilize listener registration.
3. Complete installed Windows activation matrix, first-paint/corpus gate, and migration/purge recovery evidence.
4. Refresh/retire stale implementation-status documentation after review; retain historical audit material only with explicit historical labeling.

## Documentation disposition update (2026-10-06)

The historical task ledger and 2026-08-29 plan were moved to `docs/archive/2026-10-06/` after carrying forward unresolved requirements. Current status and active work are in `docs/STATUS.md` and `docs/PLAN.md`. This report remains limited to reader/library/import/annotation and launch/open wiring; validation results are documented separately.
