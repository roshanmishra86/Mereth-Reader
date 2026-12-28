# Active documentation-derived work

This list records unresolved work from the bounded 2026-10-06 reader and Knowledge/export audits plus existing release evidence. No item is marked complete by source inspection alone.

## v1 PRD gaps (source audit, 2026-12-28)

The gaps listed by the source audit are implemented in source, with automated tests, and are **not yet validated on Windows** or released: database open failure; prompt management; return to source; evidence blocks; session recall; review context; thumbnails; page labels and PDF metadata; Quick Copy; Markdown export selection and fields; note templates; `mereth://` registration; equations; fullscreen; application text size. Run the new rows in [WINDOWS_VALIDATION.md](WINDOWS_VALIDATION.md) before closing this.

Also found, not scheduled: more keyboard shortcuts and feedback when one is unavailable (FR-8.7); keyboard-only selection and area capture (8.3); anchored comments without selected text (FR-9.1); document wiki-links (FR-10.5); richer prompt lint (FR-11.4); contrast prompts from two sources (FR-11.2); open-in-place warning (FR-7.2); thumbnail jobs (FR-7.6); second library reference from Open (FR-7.7); backup file picker for restore (FR-14.4).

## Export and data safety

Destination conflicts, atomic writers, CSV/TSV source references and the automated restore drill (`.github/workflows/restore-drill.yml`) are done; see the [2026-12-28 evidence](audits/2026-12-28/export-import-launch.md).

1. Annotated-PDF copy is implemented (2026-12-28). Open: check the output in Acrobat, Edge and other readers from the installed app. Password-protected PDFs are refused.
2. Demonstrate backup creation and restore through the packaged UI in a clean profile, including assets and review due state. The native round trip is covered by the quarterly restore drill; the packaged UI is not.
3. Confirm export replacement on Windows (locked files, long and Unicode paths, OneDrive folders). The current evidence is from Linux.
4. **Open decision:** restoring an older backup overwrites newer local edits to notes, annotations, prompts and settings, and revives deleted records. Decide whether restore should keep the newer side, ask, or stay as it is. Note templates and reading positions already keep the newer one.

Known limits:

- JSON backups contain no PDF files and omit unsaved note drafts.
- A view rotation saved by someone who rotated by hand to work around the old page-rotation bug now adds to the page's own rotation.
- Area captures taken on rotated pages before that fix stay sideways.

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
