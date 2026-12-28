# Active documentation-derived work

This list records unresolved work from the bounded 2026-10-06 reader and Knowledge/export audits plus existing release evidence. No item is marked complete by source inspection alone.

## Remaining v1 PRD gaps (source audit, 2026-12-28)

Found by reading the source; nothing was run. Confirm each with a failing test before fixing.

Order: data safety first (released as v0.2.1 with the core loop), then the rest.

1. Data safety: database open failure shows an empty library (17.6).
2. Core loop: prompt management (FR-11.11); return to source (FR-10.2); evidence blocks (FR-10.1, 10.3); session recall (11.4); review context (FR-11.6–11.8).
3. Reading: thumbnails (FR-8.1); page labels and PDF metadata (FR-8.1, FR-7.4).
4. Export and integration: Quick Copy beyond notes (FR-14.1); Markdown export selection and fields (FR-14.2); note templates (FR-10.7); `mereth://` registration (14.2).
5. Smaller: equations (FR-10.10); fullscreen (FR-8.2); application text size (17.4).

Also found, not scheduled: more keyboard shortcuts and feedback when one is unavailable (FR-8.7); keyboard-only selection and area capture (8.3); anchored comments without selected text (FR-9.1); document wiki-links (FR-10.5); richer prompt lint (FR-11.4); contrast prompts from two sources (FR-11.2); open-in-place warning (FR-7.2); thumbnail jobs (FR-7.6); second library reference from Open (FR-7.7); backup file picker for restore (FR-14.4).

## Export and data safety

Destination conflicts, atomic writers, CSV/TSV source references and the automated restore drill (`.github/workflows/restore-drill.yml`) are done; see the [2026-12-28 evidence](audits/2026-12-28/export-import-launch.md).

1. Annotated-PDF copy is implemented (2026-12-28). Open: check the output in Acrobat, Edge and other readers from the installed app. Password-protected PDFs are refused.
2. Demonstrate backup creation and restore through the packaged UI in a clean profile, including assets and review due state. The native round trip is covered by the quarterly restore drill; the packaged UI is not. JSON backups omit collections and reading positions.
3. Confirm export replacement on Windows (locked files, long and Unicode paths, OneDrive folders). The current evidence is from Linux.

## Release and renderer gates

- **6.4 Windows installer end-to-end:** installed Windows 11 cold/warm launch, PDF association, and user journey remain untested.
- **6.5 Performance on reference hardware:** Windows hardware measurements remain outstanding; Linux probe pass is not a Windows result.
- **6.9 Opening pipeline:** the dialog and direct paths now share one registration step, and a failed managed import removes its copy. The dialog, drop and launch routes now share inspection and duplicate handling, and a PDF can be dropped anywhere in the window (2026-12-28). Open: installed Windows behaviour.
- **6.10 Explorer Open with:** missing and invalid paths are now reported and the launch listener is registered once. Testing spaces/Unicode/long/UNC paths on Windows remains.
- **6.11 Library removal:** migration, restore and purge tests added, purge data-loss bugs fixed, and Library "Remove" is now recoverable (2026-12-28). Single note and highlight purges now handle review prompts too. Collection delete and re-anchoring now wait for an in-app confirmation (2026-12-28). A surviving image excerpt keeps its picture, and note cards now show it. Pictures lost to a purge before this change cannot be recovered. Open: installed-app behaviour is untested.
- **6.12 Renderer and annotation readiness:** first-paint and installed corpus stress gates remain open.
- Record reproducible results for clean-profile restore, display/accessibility checks, and the PRD Appendix A journey. Current release evidence is date-bound in `RELEASE_STATUS.md`.

## Carried-forward UI/UX backlog

These unchecked ledger items remain visible for follow-up; their full acceptance details and dated notes are preserved in the [archived task ledger](archive/2026-10-06/planned-task-list.md). Their current pass/fail status was not re-audited in full. U5 (stylesheet split into `src/styles/`), U11 (import fingerprint and paths), and U25 (mockup `aiOn` default aligned to `false` in the local gitignored design archive and verified with `scripts/verify_design_package.sh` and `designPackage.test.ts`) were closed on 2026-12-28:

- **U19:** complete/revalidate review queue, history, and session synthesis acceptance.
- **U20:** complete/revalidate document lifecycle and recovery acceptance.
- **U21:** complete export/backup/restore acceptance; see the remaining data-safety items above.
- **U23:** validate responsive layouts, scaling, keyboard reachability, and reduced motion.

R5 AI, OCR, cross-platform packaging, and additional document formats remain deferred per the PRD; they are not active v1 work.

## Evidence

- [Export, import and launch fixes (2026-12-28)](audits/2026-12-28/export-import-launch.md)
- [Knowledge/review/export audit](audits/2026-10-06/knowledge-export.md)
- [Reader/import/annotation audit](audits/2026-10-06/reader.md)
- [Current status](STATUS.md)
- [Release evidence](../RELEASE_STATUS.md)

Keep this list limited to unresolved work. Add or close an item only with a concrete acceptance result and a link to evidence.
