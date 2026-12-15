# Mereth Reader

Mereth Reader is a local-first desktop workspace for reading technical PDFs.
It connects PDF passages and figure captures to source-linked notes, then lets
you explicitly turn selected ideas into review prompts. Core data is intended
to remain on the device; Mereth has no account or cloud-service dependency.

## Current status

**v0.1.5 is published for personal use; production readiness is not established.**
Source audits find implemented reader, notes, review, and export paths, but that
does not establish complete or safe packaged workflows. Keep independent copies
of important research data.

The full installed Windows journey, clean-profile restore, Windows activation
matrix, accessibility/display scaling, and performance gates remain
unestablished. Export safety also has known gaps. See [current status](docs/STATUS.md)
and the date-bound evidence in [RELEASE_STATUS.md](RELEASE_STATUS.md).

## Scope

The v1 target is the offline path from PDF evidence to user-authored notes and
deliberate review. Optional local AI, OCR, macOS/Linux packaging, EPUB/DjVu,
sync, collaboration, and citation-management breadth are deferred.

Scanned PDFs can be viewed and area-annotated, but OCR-dependent text search
and text annotations are outside v1.

## Prerequisites

- Node.js 24 (the CI configuration uses Node 24)
- pnpm 12.3.4 (the version pinned in `package.json`)
- Rust stable
- Tauri platform prerequisites, including WebView2 on Windows; see the
  [Tauri prerequisites guide](https://v2.tauri.app/start/prerequisites/)

`pnpm` is the supported package manager. Use the committed lockfile; do not
substitute npm, Yarn, or Bun.

## Development

```bash
pnpm install --frozen-lockfile
pnpm tauri:dev
```

## Verification

Run the local gates before treating a change as demonstrated:

```bash
pnpm build
pnpm test
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

The repository defines a Linux quality workflow for the build, frontend tests,
Rust check, and Rust unit tests. A separate workflow builds an NSIS installer
for a matching version tag. Interim validation on 2026-10-06 reports frontend
build, Rust formatting, 102 Rust library tests, and installer configuration
validation passed; the frontend suite was incomplete and `cargo check` was
interrupted. Windows runtime was not tested. See [current status](docs/STATUS.md)
for exact outcomes and evidence boundaries.

## Packaging

```bash
pnpm tauri:build
```

Tauri is configured to target an NSIS installer on Windows with per-user
installation and a PDF file association. The installer is unsigned unless and
until a signing process is added and verified; expect Windows trust warnings for
an unsigned pre-release build.

For a future release, use a new version matching `src-tauri/tauri.conf.json`
after its commit is on `master`:

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

The tag push starts the Windows release workflow. After it succeeds, download
the `.exe` from the draft on the repository's GitHub Releases page, validate the
installed application, and publish the draft to make the update available.
Use a new version and tag
for every later release; do not move or reuse published tags.

## Project references

- [reader-prd.md](reader-prd.md) — product requirements
- [PRODUCT.md](PRODUCT.md) — durable product context
- [DESIGN.md](DESIGN.md) — visual design authority
- [docs/STATUS.md](docs/STATUS.md) — current implementation and validation status
- [docs/PLAN.md](docs/PLAN.md) — active unresolved documentation-derived work
- [docs/USER_GUIDE.md](docs/USER_GUIDE.md) — user workflows and current limitations
- [RELEASE_STATUS.md](RELEASE_STATUS.md) — release evidence and known limitations
- [docs/archive/README.md](docs/archive/README.md) — archived plans and manifest

Node-only restart durability probe: `node scripts/r3r4_durable_recovery_probe.mjs`. It uses two child
processes running the production autosave coordinator with an atomic rename + fsync file store. It
verifies restart recovery and measures durable-save latency for that adapter, not Tauri/SQLite or
browser localStorage durability. The in-process recovery gate reports its separate storage scope.
