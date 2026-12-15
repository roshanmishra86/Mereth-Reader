# Active documentation-derived work

This list records unresolved work from the bounded 2026-10-06 reader and Knowledge/export audits plus existing release evidence. No item is marked complete by source inspection alone.

## Export and data safety

1. Make destination conflict handling fail closed when inspection is unavailable; enforce overwrite approval at the native write boundary and account for destination changes between inspection and write.
2. Make active Markdown, JSON, and CSV/TSV writers atomic and define cancellation/progress behavior, or remove unsupported guarantees from the UI and contract.
3. Bring native CSV/TSV output into line with the source references required by PRD FR-14.5 and the latest typed response expected by the task/UI contract. Full review event history belongs to the JSON backup and is already included there; do not describe its absence from CSV/TSV as a PRD violation. Verify the active native route, not only the frontend formatter.
4. Implement annotated-PDF copy with original preservation, sidecar provenance, and partial-output cleanup, or keep the feature clearly unavailable and acceptance open.
5. Demonstrate backup creation and restore through the packaged UI in a clean profile, including assets and review due state; record recurring drill results.

## Release and renderer gates

- **Frontend test suite:** complete `./node_modules/.bin/vitest run` with exit 0. Acceptance: all suites finish and the final pass/fail totals are recorded. The previous full run was interrupted (exit 130), so its result is unknown.
- **Probe wrapper failures:** diagnose the empty-stdout discrepancy using the exact targeted Vitest failures and successful direct Node controls recorded in `audits/2026-10-06/validation.md`; do not repeat unchanged commands as the next step. After a fix, rerun the three targeted tests and both direct controls, then run the full frontend suite. Acceptance: wrappers return valid JSON, targeted tests pass, direct controls remain green, and the full suite exits 0 with totals recorded. If the cause remains unresolved, document evidence without attributing it to environment or product behavior.
- **Rust compilation:** complete `cargo check --manifest-path src-tauri/Cargo.toml --locked` to a final exit status. Acceptance: record exit code and environment; interruption is not a pass or failure.

- **6.4 Windows installer end-to-end:** installed Windows 11 cold/warm launch, PDF association, and user journey remain untested.
- **6.5 Performance on reference hardware:** Windows hardware measurements remain outstanding; Linux probe pass is not a Windows result.
- **6.9 Opening pipeline:** converge modal/direct/menu/drag-drop/launch paths on one typed controller; clean up managed copies if DB registration fails.
- **6.10 Explorer Open with:** preserve invalid/missing paths as errors, stabilize launch listener lifecycle, and test spaces/Unicode/long/UNC paths on Windows.
- **6.11 Library removal:** migration and purge regression tests remain required.
- **6.12 Renderer and annotation readiness:** first-paint and installed corpus stress gates remain open.
- Record reproducible results for clean-profile restore, display/accessibility checks, and the PRD Appendix A journey. Current release evidence is date-bound in `RELEASE_STATUS.md`.

## Carried-forward UI/UX backlog

These unchecked ledger items remain visible for follow-up; their full acceptance details and dated notes are preserved in the [archived task ledger](archive/2026-10-06/planned-task-list.md). Their current pass/fail status was not re-audited in full:

- **U5:** split the accumulated stylesheet by concern.
- **U11:** expose import fingerprint and source/destination paths clearly.
- **U19:** complete/revalidate review queue, history, and session synthesis acceptance.
- **U20:** complete/revalidate document lifecycle and recovery acceptance.
- **U21:** complete export/backup/restore acceptance; see the data-safety blockers above.
- **U23:** validate responsive layouts, scaling, keyboard reachability, and reduced motion.
- **U25:** keep mock-up AI defaults consistent with its copy and preserve the R5-only boundary. This concerns the prototype reference and does not authorize shipping AI in v1.

R5 AI, OCR, cross-platform packaging, and additional document formats remain deferred per the PRD; they are not active v1 work.

## Evidence

- [Knowledge/review/export audit](audits/2026-10-06/knowledge-export.md)
- [Reader/import/annotation audit](audits/2026-10-06/reader.md)
- [Current status](STATUS.md)
- [Release evidence](../RELEASE_STATUS.md)

Keep this list limited to unresolved work. Add or close an item only with a concrete acceptance result and a link to evidence.
