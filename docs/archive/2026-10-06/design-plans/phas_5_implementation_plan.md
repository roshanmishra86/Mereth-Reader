# Implementation Plan: Phase 5 — Security and Accessibility                                                                                                                                                                                                               ## Goal Description                                                                                                                                                                                                                                                       Implement and verify all requirements of **Phase 5: Security and accessibility** in [`planned-task-list.md`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/planned-task-list.md), consisting of three production-ready, thoroughly tested tasks:
                                                                                                                                     1. **Task 5.1 — Lock down PDF and webview security** (PRD §15.3, FR-8.8, FR-12.14, RK-11, RK-12)
2. **Task 5.2 — Accessibility and keyboard coverage** (PRD §8.3, §17.4, FR-8.7)                                                      3. **Task 5.3 — Complete the resilient-state matrix** (PRD §17.6, Appendix A)                                                                                                                                                                                             Every task will be executed on the newly created branch `feature/phase-5-security-accessibility`, backed by unit and integration tests (strict TypeScript, zero `any` types), verified against the hostile/malformed test corpus and WCAG AA criteria, and committed as an atomic, production-ready milestone.

---

## User Review Required
                                                                                                                                     > [!IMPORTANT]
> **Commit and Task Execution Strategy:**                                                                                            > Each of the 3 subtasks will be implemented, verified with automated tests, and committed individually:                             > - **Commit 1 (`task 5.1`)**: PDF/webview lockdown, `ExternalLinkModal`, OS-browser handoff command, CSP/capability audit, and security regression suite.                                                                                                                > - **Commit 2 (`task 5.2`)**: Focus trap & focus restoration across all modals, accessible rail/settings semantic controls, keyboard paths for canvas annotations, WCAG AA contrast audit, and accessibility test suite.                                                 > - **Commit 3 (`task 5.3`)**: Complete 18-condition resilient-state matrix suite, verification against all failure/recovery modes, and updated `planned-task-list.md` verification notes.

                                                                                                                                     > [!NOTE]                                                                                                                            > **Package Management & Tooling Alignment:**                                                                                        > In accordance with project architecture and the pinned toolchain, all commands use `pnpm` (`pnpm test`, `pnpm build`, `cargo test`) to ensure lockfile and CI compatibility. All TypeScript code maintains strict type safety with 0 `any` types.

---

## Proposed Changes

```mermaid
graph TD
    subgraph "Task 5.1 — Security Lockdown"
        SecCmd[Rust: cmd_open_external_url] --> LinkModal[UI: ExternalLinkModal]
        SecScan[Security Scanner & Regression] --> CSPCheck[CSP & Capability Audit]
        HostileCorpus[Hostile Corpus Scan] --> SecReport[R5.1 Security Report]
    end

    subgraph "Task 5.2 — Accessibility & Keyboard"
        FocusHook[useFocusTrap Hook] --> ModalA11y[14 Modals with Focus Trap/Restore]
        RailSettings[Semantic Tablist & ARIA Rail] --> CanvasA11y[Keyboard Annotation Layer]
        ContrastUtil[WCAG AA Contrast Checker] --> A11ySuite[A11y Coverage Suite]
    end

    subgraph "Task 5.3 — Resilient-State Matrix"
        StateMatrix[18-State Matrix Coordinator] --> MatrixTests[Resilient State Matrix Suite]
        RecoveryFlows[Crash/Disk/Conflict Recovery] --> PlanDoc[planned-task-list.md Verification]
    end



    SecReport --> MatrixTests
    A11ySuite --> MatrixTests
```

---

### Task 5.1: Lock down PDF and webview security

#### [NEW] `src-tauri/src/security.rs` & `src-tauri/src/lib.rs`
- Add a dedicated Rust security module `src-tauri/src/security.rs`:
  - `validate_external_url(raw_url: &str) -> Result<String, String>`: Validates that the URL uses strict `http` or `https` scheme, rejects all local file schemes (`file://`, `ms-appdata://`), script schemes (`javascript:`, `data:`), and command injection characters.
  - Implement `cmd_open_external_url(url: String)`: Safely opens the validated URL using the default system browser via `open::that` or OS-specific process spawn.
  - Unit tests for URL validation and scheme rejection.

```rust
pub fn validate_external_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("URL cannot be empty".to_string());
    }
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("Invalid URL structure: {e}"))?;
    let scheme = parsed.scheme().to_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(format!("Blocked unsafe URL scheme: '{scheme}'"));
    }
    Ok(parsed.to_string())
}
```

#### [NEW] `src/components/ExternalLinkModal.tsx`
- Build a focused, accessible modal dialog for external link navigation disclosure:
  - Discloses full target URL, origin domain badge, and external navigation warning.
  - Provides "Open in Browser", "Copy Link", and "Cancel" buttons.
  - Implements focus trap and Escape key listener.

#### [MODIFY] `src/utils/securityBoundary.ts`
- Extend security boundary utilities:
  - Full URL sanitization and protocol whitelist.
  - Automated capability audit helper to inspect `src-tauri/capabilities/default.json` and ensure no overbroad filesystem or shell permissions are granted.
  - Document-text-as-data isolation verifier (FR-12.14): guarantees document text is never evaluated as instructions.                
#### [NEW] `src/utils/securityBoundary.test.ts` & `src/utils/securityRegression.test.ts`
- Test cases covering:
  - Real hostile PDF fixture verification (`corpus/hostile_javascript.pdf`).
  - Strict CSP verification from `src-tauri/tauri.conf.json`.
  - Capability allowlist audit ensuring only `core:default` and `dialog:allow-open` exist.
  - Path traversal rejection across file import/export APIs.
  - External link scheme interception and disclosure workflow.


#### [NEW] `docs/decisions/R5.1-security-lockdown-report.md`
- Markdown ADR/report documenting the security posture, threat model verification, and corpus regression results.

---

### Task 5.2: Accessibility and keyboard coverage

#### [NEW] `src/hooks/useFocusTrap.ts` & `src/utils/focusTrap.ts`
- Implement a reusable focus trap and focus restoration hook:
  - Traps `Tab` and `Shift+Tab` within the modal container.
  - Focuses the initial interactive element on open.
  - Closes on `Escape` key press.
  - Restores focus to the `document.activeElement` that triggered the modal when closed.

#### [MODIFY] Modal Dialogs in `src/components/`
- Upgrade all 14 modals to use `useFocusTrap`, `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, and accessible close buttons:
  - `ImportModal.tsx`, `PasswordDialog.tsx`, `PromptEditorModal.tsx`, `PromptRepairModal.tsx`, `CollectionManagerModal.tsx`, `DuplicateConfirmModal.tsx`, `EmbeddedImportModal.tsx`, `ExportModal.tsx`, `MetadataEditorModal.tsx`, `RestoreBackupModal.tsx`, `SessionSynthesisModal.tsx`, `SplitNoteModal.tsx`, `DestinationConflictModal.tsx`, `ExternalLinkModal.tsx`.

#### [MODIFY] `src/main.tsx` & Navigation Rail
- **Navigation Rail**: Add `aria-current={destination === id ? "page" : undefined}` and clear `aria-label` to all rail buttons.
- **Settings View**: Replace prototype `<b>` tags in the section list with `<button role="tab" aria-selected={...}>` in a `role="tablist"` navigation menu, with arrow key traversal.

#### [MODIFY] `src/components/PageAnnotationLayer.tsx`
- Make canvas annotations keyboard-navigable:
  - Highlight and underline overlays render focusable spans with `tabIndex={0}`, `role="button"`, `aria-label` (including type, page number, semantic color label, and quote text), and `onKeyDown` (Enter/Space to select).

  - Ensure color is never the only signal by maintaining clear semantic labels in tooltips and sidebar items.

#### [NEW] `src/utils/contrastChecker.ts` & `src/utils/contrastChecker.test.ts`
- Implement WCAG 2.1 AA luminance and contrast ratio calculation:
  - Verify contrast ratios (>= 4.5:1 for normal text, >= 3.0:1 for large text/icons) for light and dark themes.

#### [NEW] `src/utils/accessibilityCoverage.test.ts`
- Vitest test suite validating:
  - Complete shortcut map registry and tooltip bindings.
  - Modal focus trapping, Escape handling, and focus restoration.
  - Rail and Settings ARIA attributes and roles.
  - Annotation keyboard accessibility and non-color category indicators.
  - Responsive pane collapse behavior and contrast ratios.

---

### Task 5.3: Complete the resilient-state matrix

#### [NEW] `src/utils/resilientStateMatrix.ts`
- Define the 18-state resilience matrix taxonomy, failure mode handlers, and recovery actions:
  1. `first_run`: Clean profile, initial empty library state.
  2. `empty`: Honest zero counts for all views.
  3. `loading`: Progress disclosure, cancellation without blocking.
  4. `success`: Fast render, outline, persistence.
  5. `cancellation`: Safe abortion of background jobs without partial DB corruption.
  6. `no_results`: Helpful empty search results state.
  7. `permission_denied`: Safe file access error handling.
  8. `moved_file`: Missing file banner with locate/delete options.
  9. `duplicate_import`: SHA-256 fingerprint deduplication options.
  10. `version_mismatch`: Re-anchor / Ignore offer and quote matching.
  11. `malformed_pdf`: `MalformedDocumentView` with retry/close.
  12. `encrypted_pdf`: `PasswordDialog` prompt and error handling.
  13. `scanned_pdf`: `ScannedPdfBanner` text-layer explanation.
  14. `disk_full_autosave`: Buffer preservation on save failure.
  15. `migration_failure`: Database backup preservation on migration error.
  16. `export_conflict`: `DestinationConflictModal` overwrite/rename preview.
  17. `corrupt_cache_rebuild`: Cache eviction without SQLite data loss.
  18. `restore_failure`: Corrupted JSON backup validation before mutation.


#### [NEW] `src/utils/resilientStateMatrix.test.ts`
- Automated test suite validating all 18 resilient states with simulated inputs, error assertions, and state recovery flows.

#### [NEW] `docs/decisions/R5.3-resilient-state-matrix-report.md`
- Documentation and evidence report recording all 18 resilient states, simulated conditions, and test results.

#### [MODIFY] `planned-task-list.md`
- Update task 5.1, 5.2, and 5.3 checkboxes to `[x]` with comprehensive verification notes and test evidence.

---

## Verification Plan

### Automated Tests
1. **Full Vitest Suite:**
   ```bash
   pnpm test
   ```
   Ensures all existing tests (~422 tests across 61 files) and new Phase 5 suites (`securityRegression.test.ts`, `accessibilityCoverage.test.ts`, `contrastChecker.test.ts`, `resilientStateMatrix.test.ts`, `focusTrap.test.ts`) pass cleanly.

2. **TypeScript Compilation & Build:**
   ```bash
   npx tsc --noEmit
   pnpm build
   ```
   Ensures zero type errors and zero `any` types.

3. **Rust Tests & Cargo Check:**
   ```bash
   cargo check --manifest-path src-tauri/Cargo.toml
   cargo test --manifest-path src-tauri/Cargo.toml --lib
   ```
   Ensures all 76+ Rust tests pass including the new URL validation and security tests.

### Manual Verification
- Launch the application via `pnpm tauri dev` (or dev server):
  - Verify external links open the `ExternalLinkModal` and hand off to OS browser on confirmation.
  - Verify modal focus trap: pressing `Tab` cycles exclusively within the open modal; pressing `Escape` closes the modal and returns focus to the trigger button.
  - Navigate with keyboard only (`Tab`, Arrow keys, `Enter`, `Space`) through Library, Reader, Notes, Review, and Settings tabs.
  - Open a malformed PDF and password-protected PDF to confirm resilient recovery surfaces.
