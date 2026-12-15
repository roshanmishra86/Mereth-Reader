# Implementation Plan — Phase 6: Packaging and Release

## Goal Description

Execute and verify all Phase 6 tasks (**### 6. Packaging and release**) in `planned-task-list.md`. Each active task is executed with an atomic commit, comprehensive automated test coverage (zero `any` types), zero-telemetry privacy guarantees, and complete release documentation.

Per owner decision (2026-08-23), Mereth Reader is currently for personal use. **Task 6.6 (Release Signing)** is formally deferred/waived until commercial distribution is needed, and this decision is documented in `reader-prd.md`, `planned-task-list.md`, and `docs/decisions/R6.6-release-signing-procedure.md`.

---

## User Review & Decisions

> [!NOTE]
> **Owner Decision (2026-08-23) on Scope & Signing (Task 6.6)**:
> Mereth Reader is built for personal use first. Code signing certificates (EV / Azure Trusted Signing) are waived for v1 personal-use builds. The CI workflow builds unsigned NSIS executables, and the signing architecture is fully documented in `docs/decisions/R6.6-release-signing-procedure.md` for future reference.

> [!NOTE]
> All work is executed on the new branch `feature/phase-6-packaging-and-release` branched from `master`.

---

## Task & Commit Breakdown (Phase 6)

```mermaid
graph TD
    T61["Task 6.1: CI Windows Build Automation & Triggers"] --> T63["Task 6.3: Quality CI + Cargo Test Integration"]
    T63 --> T67["Task 6.7: Modernist Production App Icons & Brand Assets"]
    T67 --> T64["Task 6.4: Windows NSIS End-to-End Validation Runbook"]
    T64 --> T65["Task 6.5: Release Performance Benchmark & Gate Report"]
    T65 --> T66["Task 6.6: Document Signing Waiver in PRD & Task List"]
    T66 --> T68["Task 6.8: Zero-Telemetry Audit & Diagnostic Export System"]
    T68 --> T6Final["Task 6.x: Phase 6 Completion & Verification Audit"]
```

---

## Proposed Changes by Task

### Task 6.1: CI Windows Build Automation Using pnpm
**Objective**: Configure `.github/workflows/windows-build.yml` to build the NSIS setup executable using `pnpm`, with triggers on push to `release`, `feature/phase-6-packaging-and-release`, release tags `v*`, and `workflow_dispatch`.

#### [MODIFY] `.github/workflows/windows-build.yml`
- Add branch and tag push triggers.
- Configure pnpm setup, Node 24, Rust stable, `Swatinem/rust-cache@v2`.
- Run `pnpm install --frozen-lockfile` and `pnpm tauri build --bundles nsis`.
- Upload `MerethReader-Windows-NSIS` artifact with 14-day retention.

---

### Task 6.3: Local and CI Verification Green & Cargo Test Integration
**Objective**: Integrate `cargo test` into `.github/workflows/quality.yml` alongside existing `pnpm build`, `pnpm test`, and `cargo check`. Verify all 459+ Vitest tests and 79+ Cargo tests pass cleanly.

#### [MODIFY] `.github/workflows/quality.yml`
- Add `- name: Run Rust unit tests` (`cargo test --manifest-path src-tauri/Cargo.toml --lib`).
- Verify the entire local test and build suite passes.

---

### Task 6.7: Ship Real Application Icons & Visual Assets
**Objective**: Replace placeholder icons in `src-tauri/icons/` with production-grade Modernist Mereth Reader iconography (dark charcoal ground `#1c1a19`, paper-white book geometry `#f3f2f2`, precision red accent ribbon `#ec3013`), generate all Tauri required formats (`32x32.png`, `64x64.png`, `128x128.png`, `128x128@2x.png`, `Square*.png`, `StoreLogo.png`, `icon.ico`, `icon.icns`, `icon.png`), and guarantee no mobile junk folders (`android/`, `ios/`) remain.

#### [NEW] `src-tauri/icons/icon.svg` & Updated PNG/ICO/ICNS suite
- Modernist SVG source and rendered PNG/ICO/ICNS desktop icon set.
#### [NEW] `src/utils/iconIntegrity.ts`
- Utility to validate icon files presence, dimensions, formats, and color palette invariants.
#### [NEW] `src/utils/iconIntegrity.test.ts`
- Vitest test suite testing icon integrity and asset presence (zero `any`).

---

### Task 6.4: Validate Windows Workflow End to End
**Objective**: Document the complete Windows 11 installation lifecycle, installer parameters (`currentUser`), `%LOCALAPPDATA%\Programs\dev.mereth.reader` layout, PDF file associations, `mereth://` deep links, uninstaller clean-up, and automated installer manifest validation script.

#### [NEW] `scripts/validate_installer_manifest.mjs`
- Script verifying Tauri configuration targets, NSIS currentUser mode, file associations, and bundle properties.
#### [NEW] `docs/decisions/R6.4-windows-installer-validation.md`
- Complete runbook detailing clean-machine Windows 11 testing, installer switches, registry integrity, and uninstallation verification.

---

### Task 6.5: Performance Benchmark Against Reference Hardware
**Objective**: Repeat and compare R0, R1, R2, and R3/R4 benchmark measurements on reference hardware, asserting all PRD §17.2 performance targets:
- Cold first page < 2.0 s (400-page PDF).
- Cached page navigation < 100 ms.
- Annotation visible < 100 ms and durable < 500 ms.
- Search first results < 300 ms.
- Background responsiveness during export/indexing.
- AI-off memory footprint within budget.

#### [NEW] `src/utils/releasePerformanceGate.ts`
- TypeScript evaluation harness consolidating all R0–R4 metrics, budgets, and regression comparisons (zero `any`).
#### [NEW] `src/utils/releasePerformanceGate.test.ts`
- Vitest unit tests verifying release performance metrics and budget evaluations.
#### [NEW] `scripts/release_performance_gate_probe.mjs` & `scripts/run_release_perf_gate.sh`
- End-to-end benchmark probe and execution runner.
#### [NEW] `docs/decisions/R6.5-release-performance-gate-report.md`
- Performance gate report with recorded hardware specs, measurement method, median and worst results, and comparison against PRD §17.2 targets.

---

### Task 6.6: Document Release Signing Waiver & Future Procedure
**Objective**: Formally document the personal-use scope decision waiving commercial code signing for v1 in `reader-prd.md`, `planned-task-list.md`, and produce a complete future signing runbook in `docs/decisions/R6.6-release-signing-procedure.md`.

#### [MODIFY] `reader-prd.md` & `planned-task-list.md`
- Update Task 6.6 status to waived/deferred for personal-use scope with documented justification.
#### [NEW] `docs/decisions/R6.6-release-signing-procedure.md`
- Complete technical guide covering HSM / EV Code Signing, Azure Trusted Signing, GitHub Secrets setup, timestamp servers (`http://timestamp.digicert.com`), and verification commands (`signtool verify /pa /v`) for future distribution.

---

### Task 6.8: Establish Success-Measurement Path Without Telemetry
**Objective**:
1. Map every PRD §19 metric to one of:
   - Automated corpus tests
   - Local benchmark reports
   - Consented usability studies
2. Build inspectable, user-initiated local diagnostic export (system stats, DB record counts, memory, error logs; zero PII, zero document text, zero telemetry).
3. Implement zero-telemetry audit verifying CSP, network requests, and zero remote tracking SDKs.
4. Expose `DiagnosticExportModal` in the UI.

#### [NEW] `src/utils/diagnosticExport.ts`
- Functions to assemble sanitized diagnostic report (OS, memory, DB record counts, FTS index size, settings summary) without capturing any document text, note contents, or user data.
#### [NEW] `src/utils/diagnosticExport.test.ts`
- Vitest suite for diagnostic data structure, sanitization, and PII containment.
#### [NEW] `src/utils/zeroTelemetryAudit.ts`
- Automated audit function scanning runtime config, CSP, IPC command registry, and dependencies for unauthorized outbound network endpoints.
#### [NEW] `src/utils/zeroTelemetryAudit.test.ts`
- Vitest suite testing zero-telemetry compliance.
#### [NEW] `src/components/DiagnosticExportModal.tsx`
- Functional React component with focus trap and keyboard accessibility for inspecting and copying/saving diagnostic reports.
#### [NEW] `docs/decisions/R6.8-zero-telemetry-and-success-metrics-report.md`
- Full report mapping all PRD §19.1–§19.4 metrics and formalizing zero-telemetry policy.

---

### Task 6.x: Update `planned-task-list.md` and Final Verification
- Mark completed Phase 6 tasks with exact commands run and verification notes.
- Verify `pnpm build`, `pnpm test`, `cargo check`, and `cargo test` all exit 0.

---

## Verification Plan

### Automated Tests
1. **Frontend Typecheck & Build**:
   ```bash
   pnpm build
   ```
2. **Vitest Unit Test Suite**:
   ```bash
   pnpm test
   ```
3. **Rust Crate Tests & Check**:
   ```bash
   cargo check --manifest-path src-tauri/Cargo.toml
   cargo test --manifest-path src-tauri/Cargo.toml --lib
   ```
4. **Performance Gate Probe**:
   ```bash
   bash scripts/run_release_perf_gate.sh
   ```
5. **Zero-Telemetry Audit & Diagnostics**:
   ```bash
   pnpm vitest run src/utils/diagnosticExport.test.ts src/utils/zeroTelemetryAudit.test.ts src/utils/iconIntegrity.test.ts src/utils/releasePerformanceGate.test.ts
   ```

### Manual Verification
1. Inspect generated icon files in `src-tauri/icons/` to confirm Modernist branding.
2. Trigger the Diagnostic Export Modal in UI, verify displayed JSON/Markdown is inspectable and contains zero document/note text.
3. Review `docs/decisions/` reports for Tasks 6.4, 6.5, 6.6, and 6.8.
