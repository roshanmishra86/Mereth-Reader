# Mereth Reader build, test, security, updater, and release audit

**Date:** 2026-10-06 UTC  
**Scope:** build/test/CI/security/updater/release readiness; related native export paths; stale release documentation. No code or repository docs were edited by this audit. At initial status check, only `.gitignore` was modified and it was preserved. Later, documentation-agent changes appeared (`docs/archive/2026-10-06/pending-implementation-plan-2026-08-29.md` and `planned-task-list.md` deleted; several documentation files modified; `docs/PLAN.md`, `docs/STATUS.md`, `docs/archive/`, and `docs/audits/` untracked). These concurrent changes were left untouched. No `AGENTS.md` was found in the project or its parent chain. No secrets were inspected. `docs/audits/2026-10-06/knowledge-export.md` was read; its export concern was independently verified.

## Status findings

### Build, tests, and CI

- **Implemented:** `package.json:7-14` defines frontend build/test and Tauri scripts. `.github/workflows/quality.yml:16-56` configures Ubuntu quality CI with frozen pnpm install, frontend build/tests, Rust formatting/check, and Rust library tests.
- **Local build passed:** `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vite build` exited 0. Vite reported `node:fs` browser externalization, mixed static/dynamic import chunking, and large bundle warnings; it emitted `dist/`.
- **Rust formatting passed:** `cargo fmt --manifest-path src-tauri/Cargo.toml --check` exited 0.
- **Rust library tests passed:** `cargo test --manifest-path src-tauri/Cargo.toml --lib --locked` exited 0; 102 passed, 0 failed.
- **Cargo check unknown:** `cargo check --manifest-path src-tauri/Cargo.toml --locked` was interrupted while compiling to bound the audit. It produced no final success/failure result.
- `pnpm --version` could not start: Corepack attempted to write under read-only `/home/roshan/.cache/node/...` and failed with `EROFS`. No install was attempted. The present `node_modules/.bin` tools were used directly.

### Frontend probe failures: exact reruns and controls

The earlier full `./node_modules/.bin/vitest run` was interrupted (exit 130) after showing these three probe failures. The complete suite result is unknown. Each test below was then rerun individually under a 60-second shell timeout; all completed well under the limit.

1. Command: `timeout 60s ./node_modules/.bin/vitest run src/utils/r1PerformanceGate.test.ts -t 'executes full Node probe scripts/r1_performance_gate_probe.mjs and validates all corpus metrics pass'`

   **Result:** exit 1; 1 failed, 8 skipped; Vitest test duration 4.19 s (total run 18.90 s). Exact error: `Probe failed. Output was: <empty>. Parse error: SyntaxError: Unexpected end of JSON input`. Failure surfaced at `src/utils/r1PerformanceGate.ts:262-273`, called by `src/utils/r1PerformanceGate.test.ts:148-150`.

2. Command: `timeout 60s ./node_modules/.bin/vitest run src/utils/pdfRendererSpike.test.ts -t 'loads the corpus through pdfjs-dist and passes every failure-mode check'`

   **Result:** exit 1; 1 failed, 7 skipped; test duration 3.50 s (total run 17.20 s). Exact error: `Probe failed. Output: <empty>. Parse error: SyntaxError: Unexpected end of JSON input`. Failure surfaced at `src/utils/pdfRendererSpike.test.ts:27-36`, called at lines 118-120.

3. Command: `timeout 60s ./node_modules/.bin/vitest run src/utils/pdfRendererSpike.test.ts -t 'measured cold-load numbers'`

   **Result:** exit 1; 1 failed, 7 skipped; test duration 2.24 s (total run 15.47 s). Same empty-output JSON parse error at `src/utils/pdfRendererSpike.test.ts:27-36`, called at lines 136-138. An initial longer test-name filter matched no test and was skipped; this corrected filter is the actual rerun result.

Direct controls establish that the underlying measurement scripts themselves succeed in this environment:

- `timeout 60s node scripts/r1_performance_gate_probe.mjs` — exit 0; emitted valid JSON with `allGatesPassed: true`. This run reported cold first-page median 65.33 ms, cached navigation median 0 ms, FTS median 0.12 ms, working set 35.02 MB, and all six metric gates passing on Linux x64.
- `timeout 60s node scripts/pdfjs_spike_probe.mjs` — exit 0; emitted valid JSON, `allPassed: true`, all 12 checks true. It loaded the 400-page corpus and reported 226.9 ms for that cold-load observation and 21.91 MB heap delta.

**Interpretation:** the underlying probe scripts pass directly, while their calls through the Vitest tests fail parsing empty captured stdout. Both wrappers use `execFileSync('node', ..., { stdio: ['ignore','pipe','pipe'] })` (`src/utils/r1PerformanceGate.ts:260-275`, `src/utils/pdfRendererSpike.test.ts:26-37`). This localizes the discrepancy to the test/child-process execution path; its exact cause is unknown. These Vitest failures do not establish that the direct measurement gates fail. Conversely, direct probe success does not make the test failures green. No full-suite rerun was performed.

### Security and updater

- **Implemented in source/config:** Tauri CSP is configured (`src-tauri/tauri.conf.json:24-26`); updater endpoint/public key, artifact generation, and passive Windows updater installation are configured (`tauri.conf.json:28-31,50-55`). Frontend updater policy gates scheduled checks on consent and sets a six-hour interval (`src/utils/updater.ts:3-7,41-46`). Security tests inspect configured CSP, capability permissions, and updater endpoint/artifacts (`src/utils/securityBoundary.test.ts:74-100`). Native external URL validation restricts schemes to HTTP(S) and rejects control characters (`src-tauri/src/security.rs:7-31`), with native tests (`security.rs:66-109`).
- **Partial / not established:** source controls and Linux unit tests do not prove Windows WebView behavior, signed update acceptance in an installed app, signing-key custody, or an end-to-end update. No private signing material was inspected.

### Release and Windows readiness

- **Implemented:** application versions match at `0.1.5` in `package.json:4`, `src-tauri/Cargo.toml:1-3`, and `src-tauri/tauri.conf.json:3-5`. The tag workflow validates version alignment and rejects an updater public-key sentinel (`.github/workflows/windows-build.yml:24-42`), requires signing secrets (`:44-53`), builds NSIS and creates a draft release with updater assets (`:75-97`), then validates the installer, signature, and manifest (`:98-126`).
- **Local configuration check passed:** `node scripts/validate_installer_manifest.mjs` exited 0. It validates Tauri bundle configuration (`scripts/validate_installer_manifest.mjs:15-64`), not an installed Windows product.
- **Recorded, not rerun or independently fetched here:** `RELEASE_STATUS.md:6-18` records passing v0.1.5 quality and installer workflows, release asset digest/signature/manifest checks, and publication, while explicitly recording no manual Windows smoke test of the final installer (`:18`).
- **Production readiness incomplete:** README explicitly says the complete installed Windows journey, clean-profile restore, Windows activation/path matrix, accessibility/scaling, performance evidence, and signed installer remain unestablished (`README.md:8-19`). `RELEASE_STATUS.md:86-99` lists remaining release evidence including clean Windows install/activation, offline journey, scaling/accessibility/corpus/performance evidence, and signing decision. This host has only `x86_64-unknown-linux-gnu` Rust target installed. No Windows installer build, install, launch, PDF activation, updater round trip, or clean-machine test was performed. Workflow text describes the personal-use installer as unsigned (`windows-build.yml:84-88`); updater signatures are a distinct mechanism.

### Export overwrite finding, independently verified

- `src/main.tsx:5131-5153` calls `checkDestination`; on rejection its catch sets `snapshot = null` and execution continues to `writeExport`. Thus inspection failure bypasses conflict handling. The comment describes a dev-preview fallback, but at this call site the fallback proceeds with a write.
- When inspection succeeds, the UI does show conflict/rename/cancel handling (`main.tsx:5139-5151,5289-5303`). However, inspection and export are separate calls, leaving a time-of-check/time-of-use gap. The native export commands accept destination paths but no overwrite-authorization token (`src-tauri/src/lib.rs:1458-1497`).
- Native writers do not enforce no-clobber or confirmed overwrite: JSON backup uses `fs::write` (`src-tauri/src/export/backup.rs:456-466`); CSV/TSV uses `fs::write` (`review_csv.rs:146-151`); Markdown package creates directories and writes files directly (`markdown.rs:47-61,70-95,143-144,194-225`). Existing destination contents can be replaced, and a race after inspection is not rejected natively.
- Destination conflict UI is therefore **partial**; native overwrite authorization and race-safe enforcement are **missing**. Rust tests cover inspection and normal exports (`src-tauri/src/lib.rs:1734`; `src-tauri/src/export/mod.rs:148,195,279`) but do not prove native overwrite enforcement. This is an implementation/data-loss risk, not evidence of an observed user overwrite.

### Documentation freshness

- `docs/archive/2026-10-06/pending-implementation-plan-2026-08-29.md` identifies itself as a 2026-08-29 snapshot (`:1-5`) and claims Rust syntax corruption and a large dirty tree (`:55-61`). Later `RELEASE_STATUS.md:7-17,36-55` records successful later Rust checks/releases; the old plan is historical, though some open release/export requirements remain useful.
- `docs/decisions/R6.4-windows-installer-validation.md` describes a v0.1.0 installer and claims deep-link registry integration (`:5,33-43`). Current config is v0.1.5 and shows PDF file association but no declared deep-link plugin/protocol (`tauri.conf.json:3-5,35-42,50-55`). Its cited validator claim (`R6.4:61-64`) is only a config check, not Windows end-to-end validation. It is stale as a current validation record; retain useful test cases if archiving.
- Keep `RELEASE_STATUS.md` active; it properly distinguishes recorded automation from unperformed final-installer smoke testing. `docs/decisions/R6.5-release-performance-gate-report.md:3-17` also explicitly leaves Windows reference-hardware performance work incomplete.

## Command outcomes summary

| Command | Outcome |
|---|---|
| `pnpm --version` | Corepack failed with read-only cache `EROFS`; no dependency install. |
| `./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vite build` | Exit 0; Vite build passed with warnings noted above. |
| `./node_modules/.bin/vitest run` | Interrupted, exit 130; full-suite outcome unknown. |
| Three targeted Vitest commands above | Each failed in the test wrapper in 15.47–18.90 s total, with empty child stdout/JSON parse error. |
| `timeout 60s node scripts/r1_performance_gate_probe.mjs` | Exit 0; valid JSON; all gates passed. |
| `timeout 60s node scripts/pdfjs_spike_probe.mjs` | Exit 0; valid JSON; all checks passed. |
| `cargo fmt --manifest-path src-tauri/Cargo.toml --check` | Exit 0. |
| `cargo check --manifest-path src-tauri/Cargo.toml --locked` | Interrupted during compilation; no final result. |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib --locked` | Exit 0; 102 passed. |
| `node scripts/validate_installer_manifest.mjs` | Exit 0; config validation only. |

No Windows installer/runtime validation was performed.

## Documentation disposition update (2026-10-06)

The historical task and pending plans referenced above are now preserved under `docs/archive/2026-10-06/`. Current implementation and validation state is summarized in `docs/STATUS.md`, with unresolved follow-up in `docs/PLAN.md`. This report remains scoped to its recorded build/test/CI/security/updater/release checks; source-only reader and Knowledge findings are in their separate audit files.
