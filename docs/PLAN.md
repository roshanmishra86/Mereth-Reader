# Active documentation-derived work

This list records unresolved work from the bounded 2026-10-06 reader and Knowledge/export audits plus existing release evidence. No item is marked complete by source inspection alone.

## Export and data safety

Destination conflicts, atomic writers and CSV/TSV source references are done; see the [2026-12-28 evidence](audits/2026-12-28/export-import-launch.md).

1. Annotated-PDF copy is implemented (2026-12-28). Open: check the output in Acrobat, Edge and other readers from the installed app. Password-protected PDFs are refused.
2. Demonstrate backup creation and restore through the packaged UI in a clean profile, including assets and review due state; record recurring drill results. The native round trip is covered by an automated test; the packaged UI is not.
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

These unchecked ledger items remain visible for follow-up; their full acceptance details and dated notes are preserved in the [archived task ledger](archive/2026-10-06/planned-task-list.md). Their current pass/fail status was not re-audited in full. U5 (stylesheet split into `src/styles/`) and U11 (import fingerprint and paths) were closed on 2026-12-28:

- **U19:** complete/revalidate review queue, history, and session synthesis acceptance.
- **U20:** complete/revalidate document lifecycle and recovery acceptance.
- **U21:** complete export/backup/restore acceptance; see the remaining data-safety items above.
- **U23:** validate responsive layouts, scaling, keyboard reachability, and reduced motion.
- **U25:** keep mock-up AI defaults consistent with its copy and preserve the R5-only boundary. This concerns the prototype reference and does not authorize shipping AI in v1. The prototype is not in git (`mock-up/` is ignored), so this can only be changed on the design machine.

R5 AI, OCR, cross-platform packaging, and additional document formats remain deferred per the PRD; they are not active v1 work.

## Evidence

- [Export, import and launch fixes (2026-12-28)](audits/2026-12-28/export-import-launch.md)
- [Knowledge/review/export audit](audits/2026-10-06/knowledge-export.md)
- [Reader/import/annotation audit](audits/2026-10-06/reader.md)
- [Current status](STATUS.md)
- [Release evidence](../RELEASE_STATUS.md)

Keep this list limited to unresolved work. Add or close an item only with a concrete acceptance result and a link to evidence.
