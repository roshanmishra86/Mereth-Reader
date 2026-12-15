# Documentation archive

This archive preserves superseded plans and implementation ledgers for historical context. Archived completion checkboxes and verification notes are claims recorded at their original dates, not current status. Current implementation/validation truth is in [STATUS](../STATUS.md), active follow-up work in [PLAN](../PLAN.md), and release-specific evidence in [RELEASE_STATUS.md](../../RELEASE_STATUS.md).

## 2026-10-06 archive manifest

| Archived path | Former path | Reason and retained context |
|---|---|---|
| `2026-10-06/planned-task-list.md` | `/planned-task-list.md` | Historical task sequence and evidence ledger contained stale checked export claims and stale unchecked reader/review items. Open acceptance requirements were carried into `docs/PLAN.md`; dated evidence remains intact here. |
| `2026-10-06/pending-implementation-plan-2026-08-29.md` | `/PENDING_IMPLEMENTATION_PLAN.md` | Its branch diagnosis, Rust syntax failure, tooling failure, and dirty-tree claims are superseded by later source/release evidence. Still-relevant release, export, recovery, and Windows gates were carried into current status/plan. |
| `2026-10-06/design-plans/phase_4_implementation_plan.md` | `docs/design/phase_4_implementation_plan.md` | Superseded execution plan; its outstanding export requirements are stated in current `docs/PLAN.md`. |
| `2026-10-06/design-plans/phas_5_implementation_plan.md` | `docs/design/phas_5_implementation_plan.md` | Superseded security/accessibility implementation plan; durable decision and coverage reports remain under `docs/decisions/`. |
| `2026-10-06/design-plans/phase_6_packaging_and_release_plan.md` | `docs/design/phase_6_packaging_and_release_plan.md` | Superseded packaging/release execution plan; release evidence remains in `RELEASE_STATUS.md` and versioned release notes. |

SHA-256 verification against tracked `HEAD` content:

- `planned-task-list.md`: `96ee9d4dbd99cfd3420330f7ed27909b606a8ea8ec3f4d904ee8835c129faa25` (matches archived copy).
- `PENDING_IMPLEMENTATION_PLAN.md`: `24cc1abec8f463cf878b41efdd2537a23377b2036e6320fda8f210108e566449` (matches archived copy).

The three design plans were ignored/untracked under `docs/design/` and absent from Git history. They were moved from those observed workspace paths into `design-plans/`; no before-move Git object/hash exists for comparison. Their archive copies are preserved as observed, without a claim of independent hash verification.

The unchecked v1 and UI backlog entries from the archived task ledger are carried forward in `docs/PLAN.md`; explicitly deferred roadmap phases remain in `reader-prd.md`.

The operational R6.6 signing procedure was copied to `docs/decisions/R6.6-release-signing-procedure.md` to make the PRD reference available in a normal checkout. Its original under `mock-up/` remains in place.

The original design/prototype directories were not moved. Other design notes, recovery instructions, signing material, decision reports, release notes, scripts, corpus, workflows, and skills remain in their operational locations.
