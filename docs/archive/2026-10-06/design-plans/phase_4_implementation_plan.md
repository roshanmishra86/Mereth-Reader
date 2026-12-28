# Phase 4 Implementation Plan: Notes, Review, and Export (PRD R3–R4)

This technical design document specifies the complete execution strategy for **Phase 4 (Notes, Review, and Export)** of Mereth Reader, covering tasks **4.0 through 4.13** from [planned-task-list.md](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/planned-task-list.md).

Every task is designed as an **independent, atomic commit** with strict TypeScript (zero `any` types), React functional components and hooks, comprehensive unit tests for all new utilities, Rust-side database validation, and full local-first, zero-telemetry architecture.

---

## Architectural Overview & Data Flow

```mermaid
flowchart TD
    subgraph Reading & Annotations (R1-R2)
        PDF[PDF Document] --> Ann[Page Annotations]
        Ann --> |Text / Area Capture| EB[Evidence Blocks]
    end

    subgraph Notes Architecture (R3)
        EB --> |Immutable Excerpt + Link| Notes[Notes: Source / Concept / Scratch]
        Notes --> |Autosave & FIFO Pruning| Rev[Note Revisions max 20]
        Notes <--> |Stable UUID Links & Backlinks| Graph[Note Link Graph]
        Notes --> |Full-Text Search| FTS[FTS Index: Title/Prose/Comments/Excerpts]
        Notes --> |Template Expansion| Templates[Frontmatter & Templates]
    end

    subgraph Review & FSRS Architecture (R4)
        Ann --> |Remember Action| Prompt[Review Prompts: Q&A / Expl / App / Contrast / Cloze]
        Notes --> |Remember Action| Prompt
        Prompt --> |Matuschak Lint| Lint[Prompt Quality Guidance]
        Prompt --> |Explicit User Adoption| Adopted[Adopted Prompt & Answer]
        Adopted --> |Deterministic FSRS-4.5| Sched[Review Schedule & Due Dates]
        Sched --> |Retrieval before Reveal| Session[Review Session Flow]
        Session --> |Again / Hard / Good / Easy| Event[Review Events Log]
        Event --> |Repeated Failure| Repair[Prompt Repair / Leech Manager]
    end

    subgraph Export & Backup Architecture (R4)
        Ann & Notes & Prompt --> |Clipboard| QC[Quick Copy Markdown/Plain]
        Notes & EB --> |Export Package| MDDir[export/notes,sources,assets,reviews/manifest.json]
        PDF & Ann --> |pdf-lib Embed| PDFCopy[New Annotated PDF Copy + Sidecar]
        Prompt & Event --> |RFC 4180| CSV[Review CSV / TSV Export]
        AllData[SQLite DB + Assets + Provenance] --> |Versioned JSON Archive| Backup[Full Backup Archive]
        Backup --> |Clean Profile Drill| Restore[Restore Engine & Integrity Validation]
    end
```

---

## User Review Required

> [!IMPORTANT]
> **Key Architectural Alignments:**
> 1. **FSRS Scheduler Selection (Task 4.5 / OQ-13):** We select pure, deterministic FSRS-4.5 for spaced repetition scheduling. It runs entirely offline in TypeScript/Rust without remote dependencies, calculates transparent intervals based on user desired retention (default 90%), and records reproducible event logs.
> 2. **Citation Scope (Task 4.0 / OQ-12):** Consistent with PRD OQ-12, v1 implements editable metadata, page/source references, and `mereth://` deep links without integrating a heavy external CSL rendering engine.
> 3. **Non-destructive PDF Export (Task 4.9 / RK-3):** Modifying original PDFs is strictly prohibited. Annotated PDF copy export builds a *new* PDF file via `pdf-lib` and emits unsupported Reader-only metadata in a sidecar `export_manifest.json`.
> 4. **Crash-Resilient Autosave & Revisions (Task 4.1 / FR-10.8):** Note editing uses debounced autosave (400ms) with in-memory emergency buffers and bounded local SQLite revisions (FIFO max 20), guaranteeing that a crash loses at most the current uncommitted keystroke buffer.

---

## Proposed Tasks & Atomic Commit Sequence

Phase 4 work is structured into 14 discrete, test-driven commits on the `feature/phase-4-notes-review-export` branch:

```mermaid
gitGraph
    commit id: "Phase 3 Head (475202d)"
    commit id: "feat(decisions): 4.0 note template & citation ADR"
    commit id: "feat(notes): 4.1 source, concept, scratch notes"
    commit id: "feat(notes): 4.2 evidence blocks & return nav"
    commit id: "feat(notes): 4.3 links, backlinks, split, search"
    commit id: "feat(review): 4.4 remember action & prompt editor"
    commit id: "feat(review): 4.5 deterministic FSRS & review session"
    commit id: "feat(review): 4.6 queue controls & prompt repair"
    commit id: "feat(reader): 4.7 session recall synthesis"
    commit id: "feat(export): 4.8 quick copy, markdown, backup"
    commit id: "feat(export): 4.9 annotated PDF copy export"
    commit id: "feat(export): 4.10 review CSV/TSV & safety"
    commit id: "feat(deeplinks): 4.11 mereth deep link router"
    commit id: "feat(backup): 4.12 clean profile restore & drill"
    commit id: "feat(gate): 4.13 R3/R4 performance gate"
```

---

### Task 4.0 — Resolve Note-Template and Citation-Output Decisions
**Commit:** `feat(decisions): resolve note template frontmatter and citation output formats (4.0)`

* **Goal:** Document and code the architectural decisions for PRD OQ-11 (Markdown front matter & note templates) and OQ-12 (citation formatting).
* **Proposed Changes:**
  * [NEW] [`docs/decisions/R3.0-note-template-and-citation-decisions.md`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/docs/decisions/R3.0-note-template-and-citation-decisions.md): Documents YAML front matter schema (`title`, `date`, `updated`, `type`, `document_id`, `source_title`, `source_author`, `source_year`, `doi`, `tags`), template expansion variables, and citation design.
  * [NEW] [`src/utils/noteTemplates.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteTemplates.ts): Pure utility for template parsing, YAML frontmatter serialization, default templates (`source_note`, `concept_note`, `scratch_note`, `evidence_block`), variable interpolation (`{{title}}`, `{{author}}`, `{{year}}`, `{{page_label}}`, `{{quote}}`, `{{comment}}`, `{{mereth_url}}`).
  * [NEW] [`src/utils/noteTemplates.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteTemplates.test.ts): Unit tests validating front matter extraction, variable substitution, and fallback handling.
  * [MODIFY] [`reader-prd.md`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/reader-prd.md): Update §21 to mark OQ-11 and OQ-12 as Resolved.

---

### Task 4.1 — Source, Concept, and Scratch Notes
**Commit:** `feat(notes): source, concept, and scratch note authoring, autosave, and revisions (4.1)`

* **Goal:** Implement the three note types (`source`, `concept`, `scratch`), concept title onboarding guidance, debounced autosave, bounded revisions (max 20), and scratch note promotion/archive/discard lifecycle (FR-10.3, FR-10.4, FR-10.8).
* **Proposed Changes:**
  * [NEW] [`src-tauri/src/db/notes.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/db/notes.rs): Typed Rust persistence for `notes` and `note_revisions`. Enforces note type validation, document link constraints, trash/purge lifecycle, and revision history bounded to 20 per note.
  * [MODIFY] [`src-tauri/src/lib.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/lib.rs): Register IPC commands: `db_create_note`, `db_get_note`, `db_list_notes`, `db_update_note`, `db_trash_note`, `db_restore_note`, `db_purge_note`, `db_get_note_revisions`, `db_restore_note_revision`, `db_promote_scratch_note`.
  * [NEW] [`src/utils/notesTypes.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/notesTypes.ts): Type definitions (`NoteRecord`, `NoteRevisionRecord`, `NoteType`), concept title heuristics (`validateConceptTitleGuidance` — checks for complete claim/question without blocking save).
  * [NEW] [`src/utils/notesIo.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/notesIo.ts): Typed Tauri IPC wrappers for note and revision operations.
  * [NEW] [`src/utils/noteRevisions.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteRevisions.ts): In-memory autosave buffer coordinator with crash recovery and revision diff comparisons.
  * [NEW] [`src/components/NotesView.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/NotesView.tsx): Main Notes destination view with group filters (Concept / Source / Scratch), active note list, search input, and new note trigger.
  * [NEW] [`src/components/NoteEditor.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/NoteEditor.tsx): Rich Markdown note editor with title guidance suggestions, autosave status badge, revision rollback dropdown, and scratch promotion banner.
  * [NEW] [`src/utils/notesTypes.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/notesTypes.test.ts), [`src/utils/noteRevisions.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteRevisions.test.ts): Unit tests for note validation, concept title heuristics, and revision lifecycle.

---

### Task 4.2 — Evidence Blocks and In-Context Return
**Commit:** `feat(notes): structured evidence blocks and in-context return navigation (4.2)`

* **Goal:** Support inserting structured, immutable evidence blocks (quote or area capture) from annotations into notes, and enable 1-click in-context return from notes back to exact page annotations in Reader (FR-10.1, FR-10.2).
* **Proposed Changes:**
  * [NEW] [`src-tauri/src/db/evidence.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/db/evidence.rs): Typed persistence for `evidence_blocks` (migration 6 table) with `ON DELETE SET NULL` protection against quote loss on annotation purge.
  * [MODIFY] [`src-tauri/src/lib.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/lib.rs): Register IPC commands: `db_add_evidence_block`, `db_get_note_evidence_blocks`, `db_update_evidence_block_order`, `db_delete_evidence_block`.
  * [NEW] [`src/utils/evidenceBlocks.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/evidenceBlocks.ts): Evidence block builder extracting metadata, visible page label, `mereth://` deep link, user comment, and image asset references.
  * [NEW] [`src/components/EvidenceBlockCard.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/EvidenceBlockCard.tsx): UI component rendering immutable excerpt / figure snip, metadata pill, comment block, and clickable return link.
  * [MODIFY] [`src/main.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/main.tsx): Wire "Add to note" in selection popups and annotation cards; implement in-context return navigation (open doc, scroll to page, flash annotation with `--color-accent-700` pulse, push return history).
  * [NEW] [`src/utils/evidenceBlocks.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/evidenceBlocks.test.ts): Unit tests for evidence block generation, immutability guarantees, and link structuring.

---

### Task 4.3 — Links, Backlinks, Split Notes, and Full-Text Note Search
**Commit:** `feat(notes): note links, backlinks, split notes, full-text search, and markdown semantics (4.3)`

* **Goal:** Implement note-to-note, note-to-doc, note-to-annotation links with stable UUIDs, backlink discovery, note splitting with link preservation, full-text note search with text-role identification, and rich Markdown rendering (FR-10.5, FR-10.6, FR-10.7, FR-10.9, FR-10.10).
* **Proposed Changes:**
  * [NEW] [`src-tauri/src/db/links.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/db/links.rs): Typed persistence for `note_links` (migration 5 table) and backlinks querying.
  * [MODIFY] [`src-tauri/src/lib.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/lib.rs): Register IPC commands: `db_create_note_link`, `db_get_note_links`, `db_get_note_backlinks`, `db_delete_note_link`, `db_search_notes_content`.
  * [NEW] [`src/utils/noteLinks.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteLinks.ts): Wiki-link `[[Note ID|Title]]` parser, link extractor, stable UUID rewriting across note renames, backlink resolver.
  * [NEW] [`src/utils/noteSplit.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteSplit.ts): Split note algorithm preserving evidence blocks and incoming links, with atomicity guidance warnings.
  * [NEW] [`src/utils/noteSearch.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteSearch.ts): Search index classifying results into distinct roles (`title`, `user_prose`, `comment`, `tag`, `source_excerpt`).
  * [NEW] [`src/utils/markdownRenderer.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/markdownRenderer.ts): Secure, offline Markdown parser/renderer (headings, lists, task syntax, blockquotes, code, tables, math).
  * [NEW] [`src/components/BacklinksPanel.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/BacklinksPanel.tsx): Backlinks pane showing linked notes and referencing source passages.
  * [NEW] [`src/components/SplitNoteModal.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/SplitNoteModal.tsx): Modal for splitting notes with preview and link redirection.
  * [NEW] [`src/utils/noteLinks.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteLinks.test.ts), [`src/utils/noteSplit.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteSplit.test.ts), [`src/utils/noteSearch.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/noteSearch.test.ts), [`src/utils/markdownRenderer.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/markdownRenderer.test.ts): Unit tests for link resolution, split safety, search ranking, and markdown sanitization.

---

### Task 4.4 — Remember Action and Prompt Editor
**Commit:** `feat(review): remember action, prompt types, quality lint, and draft adoption (4.4)`

* **Goal:** Implement "Remember" action on highlights/notes, the 5 prompt types (focused Q&A default, explanation, application, contrast, cloze), Matuschak prompt quality heuristics, and draft-to-adopted answer lifecycle (FR-11.1–FR-11.5).
* **Proposed Changes:**
  * [NEW] [`src-tauri/src/db/prompts.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/db/prompts.rs): Typed persistence for `review_prompts` (migration 7 table) enforcing prompt types, draft/adopted status, required annotation/note provenance, and schema migration 9 adoption tracking.
  * [MODIFY] [`src-tauri/src/lib.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/lib.rs): Register IPC commands: `db_create_review_prompt`, `db_get_review_prompt`, `db_list_review_prompts`, `db_update_review_prompt`, `db_adopt_prompt_answer`, `db_retire_prompt`, `db_delete_review_prompt`.
  * [NEW] [`src/utils/promptTypes.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/promptTypes.ts): Type definitions (`ReviewPromptRecord`, `PromptType`, `PromptStatus`).
  * [NEW] [`src/utils/promptLint.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/promptLint.ts): Advisory Matuschak quality linter (detects binary yes/no questions, overly broad prompts, missing questions, verbatim copy without understanding).
  * [NEW] [`src/components/PromptEditorModal.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/PromptEditorModal.tsx): Interactive prompt editor modal with prompt type tabs, draft answer indicator, quality lint notices with "Add a cue" / "Keep anyway" options, and provenance link preview.
  * [NEW] [`src/utils/promptLint.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/promptLint.test.ts), [`src/utils/promptTypes.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/promptTypes.test.ts): Unit tests for prompt linter heuristics and adoption state transitions.

---

### Task 4.5 — FSRS Scheduling and Review Sessions
**Commit:** `feat(review): deterministic FSRS-4.5 scheduler, review session flow, and self-rating (4.5)`

* **Goal:** Implement offline, deterministic FSRS-4.5 scheduling with default desired retention 90%, transparent due dates, source-hidden retrieval sessions, and four self-ratings (FR-11.6–FR-11.10).
* **Proposed Changes:**
  * [NEW] [`docs/decisions/R4.5-fsrs-scheduler-decision.md`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/docs/decisions/R4.5-fsrs-scheduler-decision.md): Documents FSRS-4.5 algorithm selection, parameters, and deterministic export guarantees (OQ-13).
  * [NEW] [`src-tauri/src/db/review.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/db/review.rs): Typed persistence for `review_events` and `review_schedule`.
  * [MODIFY] [`src-tauri/src/lib.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/lib.rs): Register IPC commands: `db_get_due_review_prompts`, `db_record_review_event`, `db_get_review_history`, `db_get_review_queue_stats`.
  * [NEW] [`src/utils/fsrsScheduler.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/fsrsScheduler.ts): Pure TypeScript FSRS-4.5 implementation calculating stability, difficulty, interval, and next due date across Again/Hard/Good/Easy.
  * [NEW] [`src/utils/reviewSession.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/reviewSession.ts): Review session state machine (loading queue, card index, attempt state, reveal state, elapsed timer, outcome submission).
  * [NEW] [`src/components/ReviewView.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/ReviewView.tsx): Complete Review destination view conforming to mockup `dReview` and `mock-up/_ds/modernist-*/`: "Card N of M · budget 20/day · elapsed" header, unrevealed prompt with optional typed response, reveal view with side-by-side adopted answer and source evidence card, self-rating buttons ("Again", "Hard (Recalled)", "Good", "Easy") with next-interval preview badges.
  * [NEW] [`src/utils/fsrsScheduler.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/fsrsScheduler.test.ts), [`src/utils/reviewSession.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/reviewSession.test.ts): Unit tests verifying interval mathematics, state transitions, and session progression.

---

### Task 4.6 — Queue Controls and Prompt Repair
**Commit:** `feat(review): review queue controls, daily budget, and prompt repair for repeated failures (4.6)`

* **Goal:** Implement queue controls (daily card/time budget, pause prompt, priority adjust, reschedule, retire) and prompt repair workflows for cards with repeated failures (FR-11.11, FR-11.12).
* **Proposed Changes:**
  * [MODIFY] [`src-tauri/src/db/review.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/db/review.rs): Add queue controls and leech detection query (`db_pause_review_prompt`, `db_resume_review_prompt`, `db_reschedule_review_prompt`, `db_get_leech_prompts`).
  * [NEW] [`src/utils/queueControls.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/queueControls.ts): Queue filtering, daily budget calculation, and calm backlog handling (no penalty or streak guilt).
  * [NEW] [`src/utils/promptRepair.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/promptRepair.ts): Leech detection and prompt repair action builders (add cue, split prompt, narrow focus, retire).
  * [NEW] [`src/components/PromptRepairModal.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/PromptRepairModal.tsx): UI modal offering the 4 repair workflows when a prompt repeatedly fails.
  * [NEW] [`src/components/SettingsReview.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/SettingsReview.tsx): Settings view for review queue preferences (daily cards, retention slider, pause queue).
  * [NEW] [`src/utils/queueControls.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/queueControls.test.ts), [`src/utils/promptRepair.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/promptRepair.test.ts): Unit tests for queue budget calculations and repair options.

---

### Task 4.7 — Reading-Session Synthesis
**Commit:** `feat(reader): source-hidden reading session recall synthesis (4.7)`

* **Goal:** Provide the optional, source-hidden four-question recall synthesis flow at reading session conclusion (PRD §11.4).
* **Proposed Changes:**
  * [NEW] [`src/utils/sessionSynthesis.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/sessionSynthesis.ts): Synthesis questionnaire manager implementing the 4 PRD §11.4 questions (Central claim/problem, Surprising finding, Connection to prior knowledge, Open question/limitation) and optional synthesis note generation.
  * [NEW] [`src/components/SessionSynthesisModal.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/SessionSynthesisModal.tsx): Modal presenting the 4 recall questions with source annotations hidden during typing, revealing annotations only after completion or explicit skip, and offering "Save as Synthesis Note".
  * [NEW] [`src/utils/sessionSynthesis.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/sessionSynthesis.test.ts): Unit tests for synthesis prompt creation, state tracking, and note conversion.

---

### Task 4.8 — Export: Quick Copy, Markdown Package, and JSON Backup
**Commit:** `feat(export): quick copy, standalone markdown package export, and versioned JSON backup (4.8)`

* **Goal:** Implement Quick Copy with source attribution, standalone Markdown package export (`export/{notes,sources,assets,reviews}/manifest.json`), and full versioned JSON backup (FR-14.1, FR-14.2, FR-14.4).
* **Proposed Changes:**
  * [NEW] [`src-tauri/src/export/mod.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/export/mod.rs), [`src-tauri/src/export/markdown.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/export/markdown.rs), [`src-tauri/src/export/backup.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/export/backup.rs): Rust export engine creating structured Markdown directories, copying asset images with relative paths, generating `manifest.json`, and exporting full JSON database archives.
  * [MODIFY] [`src-tauri/src/lib.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/lib.rs): Register IPC commands: `db_export_markdown_package`, `db_create_json_backup`.
  * [NEW] [`src/utils/quickCopy.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/quickCopy.ts): Clipboard generator for annotations, evidence blocks, notes, and prompts (Markdown and Plain text formats, distinguishing quotes from user comments).
  * [NEW] [`src/utils/exportManifest.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/exportManifest.ts): Export manifest schema validation and verification.
  * [NEW] [`src/components/ExportModal.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/ExportModal.tsx): Export destination modal with format selector and progress indicators.
  * [NEW] [`src/utils/quickCopy.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/quickCopy.test.ts), [`src/utils/exportManifest.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/exportManifest.test.ts): Unit tests for clipboard formatting and manifest structure.

---

### Task 4.9 — Annotated PDF Copy Export
**Commit:** `feat(export): non-destructive annotated PDF copy export with sidecar manifest (4.9)`

* **Goal:** Export a *new* PDF with highlights, underlines, and comments embedded using `pdf-lib`, preserving 100% source byte immutability and saving Reader metadata in a sidecar `export_manifest.json` (FR-14.3, RK-3).
* **Proposed Changes:**
  * [NEW] [`src/utils/pdfCopyExport.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/pdfCopyExport.ts): Production PDF exporter embedding annotations into a new PDF copy, executing atomic `.tmp` writes, and writing `export_manifest.json`.
  * [MODIFY] [`src/components/ExportModal.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/ExportModal.tsx): Wire Annotated PDF Copy export action with save dialog.
  * [NEW] [`src/utils/pdfCopyExport.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/pdfCopyExport.test.ts): Unit tests running against real corpus fixtures, asserting source SHA-256 immutability, sidecar JSON completeness, and error cleanup.

---

### Task 4.10 — Review Export and Destination Overwrite Protection
**Commit:** `feat(export): review prompts CSV/TSV export and destination overwrite protection (4.10)`

* **Goal:** Implement CSV/TSV review prompt export and destination safety checks with diff/confirmation dialogs (FR-14.5, FR-14.6).
* **Proposed Changes:**
  * [NEW] [`src-tauri/src/export/review_csv.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/export/review_csv.rs): RFC 4180 CSV / TSV generator for review prompts, answers, cues, and scheduling parameters.
  * [MODIFY] [`src-tauri/src/lib.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/lib.rs): Register IPC command `db_export_review_csv`.
  * [NEW] [`src/utils/destinationSafety.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/destinationSafety.ts): File collision detector and overwrite preview generator.
  * [NEW] [`src/components/DestinationConflictModal.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/DestinationConflictModal.tsx): Collision dialog offering "Overwrite", "Rename Copy", or "Cancel".
  * [NEW] [`src/utils/reviewExport.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/reviewExport.test.ts), [`src/utils/destinationSafety.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/destinationSafety.test.ts): Unit tests for CSV/TSV generation and collision protection.

---

### Task 4.11 — Deep Links
**Commit:** `feat(deeplinks): mereth:// URI deep link resolution across all destinations (4.11)`

* **Goal:** Extend `mereth://` deep link routing to cover `mereth://document/{id}?page=&annotation=`, `mereth://note/{id}`, and `mereth://review/{id}` with fallback text citations (PRD §14.2).
* **Proposed Changes:**
  * [MODIFY] [`src-tauri/src/launch.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/launch.rs): Parse note and review deep link routes in Rust.
  * [NEW] [`src/utils/deepLinkRouter.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/deepLinkRouter.ts): Frontend router resolving deep links and dispatching UI state transitions.
  * [MODIFY] [`src/main.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/main.tsx): Handle incoming deep links from OS events and in-app links.
  * [NEW] [`src/utils/deepLinkRouter.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/deepLinkRouter.test.ts): Unit tests for URI parsing and route dispatch.

---

### Task 4.12 — Backup Restore and Recurring Restore Drill
**Commit:** `feat(backup): clean profile backup restore and automated recurring restore drill (4.12)`

* **Goal:** Implement full clean-profile database and asset restoration from backup archives, and an automated verification drill script (Appendix A step 13, RK-17).
* **Proposed Changes:**
  * [NEW] [`src-tauri/src/export/restore.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/export/restore.rs): Rust restore engine validating manifest integrity and unpacking database records and assets inside a single transaction.
  * [MODIFY] [`src-tauri/src/lib.rs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src-tauri/src/lib.rs): Register IPC command `db_restore_from_backup`.
  * [NEW] [`scripts/backup_restore_drill.mjs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/scripts/backup_restore_drill.mjs), [`scripts/backup_restore_drill.sh`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/scripts/backup_restore_drill.sh): Automated drill script running export → clean profile → restore → verify.
  * [NEW] [`src/components/RestoreBackupModal.tsx`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/components/RestoreBackupModal.tsx): UI modal for backup file selection, preview, and restore execution.
  * [NEW] [`src/utils/backupRestore.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/backupRestore.test.ts): Unit tests for backup format validation and round-trip restore.

---

### Task 4.13 — Pass the R3/R4 Responsiveness and Recovery Gate
**Commit:** `feat(gate): R3/R4 performance, responsiveness, and recovery gate with live measured budgets (4.13)`

* **Goal:** Execute live measured performance and recovery benchmarks for R3/R4 operations: autosave (< 500ms), revision rollback, note full-text search (< 100ms on 1k notes), FSRS scheduling (< 10ms/card), and export atomicity under simulated failure.
* **Proposed Changes:**
  * [NEW] [`src/utils/r3r4RecoveryGate.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/r3r4RecoveryGate.ts): Performance and recovery gate benchmark runner and markdown reporter.
  * [NEW] [`src/utils/r3r4RecoveryGate.test.ts`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/src/utils/r3r4RecoveryGate.test.ts): Vitest suite executing live benchmarks and asserting budget compliance.
  * [NEW] [`scripts/r3r4_recovery_gate_probe.mjs`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/scripts/r3r4_recovery_gate_probe.mjs): Measurement probe script.
  * [NEW] [`docs/decisions/R4.13-performance-recovery-gate-report.md`](file:///mnt/c/Users/user/Desktop/Products/mereth-reader/docs/decisions/R4.13-performance-recovery-gate-report.md): Gate evidence report documenting hardware profile, sample counts, median/worst metrics, and pass status.

---

## Verification Plan

### Automated Tests
1. **Full Vitest Suite:**
   ```bash
   pnpm test
   ```
   *Validates all 35 existing suites plus new Phase 4 test suites across notes, templates, evidence blocks, links, search, prompts, FSRS, review session, export formats, deep links, backup/restore, and the R3/R4 recovery gate.*

2. **Rust Unit Tests:**
   ```bash
   cargo test --manifest-path src-tauri/Cargo.toml --lib
   ```
   *Validates all Rust database persistence modules (`notes.rs`, `evidence.rs`, `links.rs`, `prompts.rs`, `review.rs`, `export/`, `restore.rs`), schema constraints, FK cascades, and durability budgets.*

3. **TypeScript Typecheck and Production Build:**
   ```bash
   pnpm build
   ```
   *Executes `tsc --noEmit` to assert zero `any` types and strict typing across the codebase, followed by `vite build`.*

4. **Automated Backup & Restore Drill:**
   ```bash
   bash scripts/backup_restore_drill.sh
   ```
   *Exercises export-archive → clean-profile-restore → database-reconciliation pipeline.*

### Manual / Visual Verification
1. Launch development app:
   ```bash
   pnpm tauri dev
   ```
2. **Notes Journey:** Create a concept note, verify non-blocking title guidance, insert an evidence block from a reader highlight, verify 1-click in-context return to reader canvas, edit note prose and verify "Autosaved · N revisions kept", roll back a revision.
3. **Review Journey:** Mark an annotation "Remember", approve draft in prompt editor, switch to Review destination, enter a typed retrieval attempt, click "Reveal", verify side-by-side adopted answer and source evidence card, select "Good" and verify next due date computed by FSRS.
4. **Export Journey:** Quick Copy an annotation as Markdown, export a standalone Markdown package with assets and manifest, export a new annotated PDF copy and verify source PDF hash is untouched, export full JSON backup and restore into clean profile.
