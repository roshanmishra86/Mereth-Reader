# Mereth Reader — User Guide

The workflows below describe source-visible controls, including changes made
since v0.2.0 that are not in a published release yet. They have not all been
validated in the installed Windows application; see [current status](STATUS.md)
before relying on backup, export, or recovery behavior.

> **The Core Philosophy: "Quiet Research Desk"**  
> Mereth Reader is built for focused, deep research. It does not bombard you with gamified streaks, social feeds, or AI clutter. Instead, it respects the natural cycle of deep study:  
> **Open Source → Read & Annotate → Think in Notes → Deliberately Remember → Retrieve & Review → Return to the Source.**

---

## 1. Workspace Layout & Navigation

Mereth Reader organizes your research desk into six primary destinations accessible via the left navigation rail:

| Rail Destination | Access | Purpose |
| :--- | :--- | :--- |
| **Library** | Rail button | Import, organize, and open local PDF documents. |
| **Reader** | Rail button | The focused, high-resolution reading surface. |
| **Notes** | Rail button | Searchable document and standalone notes list with type and tag filtering. |
| **Knowledge** | Rail button | Full 3-pane knowledge workspace with bi-directional backlinks, evidence cards, and revisions. |
| **Review** | Rail button | Active recall review session powered by FSRS-4.5, plus the list of all your prompts. |
| **Settings** | Rail bottom button | Appearance and text size, annotation palettes, note templates, shortcuts, privacy, and backup exports. |

Within the **Reader**, you work across three coordinated zones:
1. **Left Navigation Pane (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>):** Interactive **Outline (Table of Contents)** and **Thumbnails** (small images of the pages, drawn as you scroll to them).
2. **Center Canvas:** The high-resolution PDF canvas with three layout modes:
   - **Single Page View:** <kbd>Ctrl</kbd>+<kbd>1</kbd>
   - **Continuous Scroll View:** <kbd>Ctrl</kbd>+<kbd>2</kbd>
   - **Facing Pages (Two-Up) View:** <kbd>Ctrl</kbd>+<kbd>3</kbd>  
   Fit controls: **Fit Width** (<kbd>Alt</kbd>+<kbd>W</kbd>) and **Fit Page** (<kbd>Alt</kbd>+<kbd>P</kbd>).  
   Rotation: **Rotate Clockwise 90°** (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd>). Pages the PDF itself marks as rotated are shown that way; your rotation is added on top. If you had rotated a book by hand to correct such pages, rotate it back.  
   **Fullscreen presentation** (<kbd>F11</kbd> or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>) hides the app's controls and makes the window fullscreen. <kbd>Esc</kbd> exits.
3. **Right Annotation & Note Side Pane (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd>):** Filter active highlights and clippings, or switch to the **Note** tab to edit sidecar document notes side-by-side with the text.

**Page numbers and book details.** When a PDF defines printed page labels (such as `iv` or `A-3`), the page field, thumbnails and new annotations use them. In the page field you can type a label or a physical page number; a label wins when both match. Annotations made earlier keep the page label they were saved with.

The first time you open a book, empty Library fields (author, subject, keywords, creation date, DOI, ISBN) are filled from the PDF's embedded metadata, and a title that is still the file name is replaced by the PDF's title if it has a usable one. This happens once per book, and not after you have saved that book's details yourself. **Extract Embedded Metadata** in the details editor reads them again for you to check and save.

**Text size.** The text size setting in **Settings → Appearance** scales the app's interface text. It does not change the PDF page; use zoom for that.

---

## 2. Reading & Semantic Annotations

Unlike generic PDF readers where highlights are merely visual color stripes, Mereth treats annotations as **structured semantic evidence**:

1. **Selecting Text:**  
   Highlight any passage. An annotation popover appears immediately above your selection.
2. **Semantic Categorization:**  
   Assign a deliberate epistemic meaning to what you found:
   - 🟡 **Claim (<kbd>Alt</kbd>+<kbd>1</kbd>):** The author's central thesis, assertion, or core argument.
   - 🟢 **Evidence (<kbd>Alt</kbd>+<kbd>2</kbd>):** Empirical data, experimental proof, or statistics.
   - 🔵 **Question:** An unresolved doubt, ambiguity, or query you want to investigate.
   - 🔴 **Disagree:** A point you challenge, counter-argument, or limitation.
   - ⚪ **Support:** Foundational definitions, background context, or apparatus descriptions.
3. **Annotation Styles:**
   - **Highlight:** Clean translucent background bar.
   - **Underline:** Bottom structural rule (ideal for dense equations or line edits).
   - **Comment Pin:** Anchors personal reflection to the exact sentence without obscuring text.
4. **Area Capture (<kbd>Alt</kbd>+<kbd>A</kbd>):**  
   For architectural diagrams, anatomical illustrations, circuits, or mathematical proofs:
   - Press <kbd>Alt</kbd>+<kbd>A</kbd> or click the Area icon.
   - Drag a rectangle around the figure. Mereth extracts an immutable, high-resolution PNG asset anchored directly to that physical page.
5. **Bookmark (<kbd>Alt</kbd>+<kbd>B</kbd>):**  
   Quickly bookmark the current page for instant reference.
6. **Undo (<kbd>Ctrl</kbd>+<kbd>Z</kbd>):**  
   Revert the last annotation creation, edit, or trash action.
7. **Following a source:**  
   Opening an annotation from a list, a note, Review or a link goes to its page, centres the passage and briefly emphasizes it. When you came from a note or from Review, a bar offers **Back to note** or **Back to review** (**Stay here** dismisses it).
8. **Quick Copy:**  
   **Copy Markdown** and **Copy text** are available on an annotation's detail panel, on evidence cards, in the note editor (the note with its evidence) and on each prompt in the prompt list. The copy includes the passage or text, your comment, the source and page where known, and a `mereth://` link. Pictures are not copied.
9. **End-of-session recall:**  
   After you leave a book in which you created annotations since starting the app, a banner offers a short recall. Nothing opens unless you choose **Start recall**; **Not now** dismisses it. Answer from memory, then reveal or skip to see those annotations. You can save the result as a scratch note.

---

## 3. Thinking in Notes & Knowledge Linking

Notes in Mereth bridge the gap between reading source literature and synthesizing your own thinking:

1. **Note Categories:**
   - **Source Notes:** Directly linked to a specific book or paper. Holds reading outlines, chapter summaries, and extracted evidence blocks.
   - **Concept Notes:** Autonomous notes representing atomic ideas that synthesize findings across multiple papers.
   - **Scratch Notes:** Rapid capture of ephemeral thoughts. Can be promoted to Concept or Source notes.
2. **Quick Note Capture (<kbd>Alt</kbd>+<kbd>N</kbd>):**  
   While reading anywhere in the PDF, press <kbd>Alt</kbd>+<kbd>N</kbd> to open the quick note composer:
   - Type your thought using Markdown.
   - Press <kbd>Enter</kbd> for a newline.
   - Press <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to save.
   - If unsaved changes exist, pressing <kbd>Escape</kbd> or clicking outside prompts for discard confirmation so thoughts are never lost accidentally.
3. **Reader Sidecar Note Drawer (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd>):**  
   Open the **Note** tab in the right pane to draft document notes alongside the PDF:
   - Toggle between **Edit** and **Preview** mode.
   - Live debounced autosave protects your work; drafts are automatically flushed when selecting notes or navigating.
   - Click **Open full** to jump directly to the full 3-pane Knowledge view.
4. **Bi-Directional Wiki-Links (`[[ ... ]]`):**  
   In any note, type `[[` to open autocomplete, and pick another note or an annotation to link to.
5. **Evidence Blocks:**  
   **Add to note** on an annotation puts an evidence card in the book's source note. Cards appear below the note text in the Knowledge editor, with the book title, author, page, colour label, tags, the quotation or area image, and your own comment on it. From a card you can open the passage in the document, edit the comment, reorder, copy, **Remember**, or remove it (removal asks first and leaves the annotation in the book).
6. **Note Templates (Settings → Templates):**  
   Edit what a new **source note** or **concept note** starts with, and what your comment on an evidence card starts with (**Annotation insertion**). The screen lists the available fields, previews the result, keeps earlier versions, and can reset to the default. Existing notes are not changed. Scratch notes use a fixed template.
7. **Equations:**  
   The note preview typesets `$inline$` and `$$block$$` formulas, offline. Write `\$` for a literal dollar sign.

---

## 4. Deliberate Memory & Spaced Retrieval (Review)

Mereth Reader fights the **"Collector's Fallacy"** through **Deliberate Active Recall**:

> **Highlights are NOT Flashcards!**  
> Mereth never creates flashcards automatically. You explicitly choose what is worth remembering by clicking **Remember** (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd>).

1. **Authoring a Retrieval Prompt:**  
   Select an annotation or note and press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd>.  
   Choose from 5 research-backed prompt types:
   - **Focused Q&A:** A direct atomic question with a definitive answer.
   - **Explanation / Mechanism:** "How does X cause Y?" (deep conceptual understanding).
   - **Application / Scenario:** "If condition Z occurs, how should algorithm A behave?"
   - **Contrast / Distinction:** "What is the key structural difference between X and Y?"
   - **Cloze Deletion:** Fill-in-the-blank passage using `{{c1::key concept}}` or `{{c1::key concept::hint}}` syntax. Inactive clozes remain visible as context while the active cloze is concealed.
2. **Conducting a Review Session:**  
   Navigate to the **Review** view on the navigation rail.
   - **Concealed Retrieval:** The answer and source passage remain strictly concealed. Read the prompt, formulate the answer in memory (or type it into the response box), then press <kbd>Space</kbd> or <kbd>Enter</kbd> to reveal.
   - **FSRS-4.5 Spaced Repetition Ratings:**
     - <kbd>1</kbd> (**Again**): Failed recall; resets stability and schedules relearning with a minimum 1-day interval.
     - <kbd>2</kbd> (**Hard**): Recalled with significant mental effort; conservative interval growth.
     - <kbd>3</kbd> (**Good**): Normal successful recall; optimal interval growth based on target retention.
     - <kbd>4</kbd> (**Easy**): Effortless instantaneous recall; extended interval bonus.
3. **What you see after revealing:**  
   Your response, the adopted answer, and the linked source. For an annotation this includes a small image of the source page and the text around the passage; if the file is missing, changed or password protected, a message says why there is no image. **Again** means not recalled; **Hard**, **Good** and **Easy** all count as successful recall.
4. **The "Return to Source" Loop (<kbd>J</kbd>):**  
   If you need to refresh your understanding of a card, press <kbd>J</kbd> or click **"Open page in PDF (J)"** / **"Open note (J)"**.  
   *Note: In accordance with concealed retrieval, the <kbd>J</kbd> shortcut is enabled only after reveal or an explicit skip.*  
   Mereth jumps to the source page and centres the passage. **Back to review** and the review session banner return you to your session.
5. **All prompts:**  
   The **All prompts** button in Review lists every prompt, filtered by **Active**, **Paused**, **Drafts** or **Retired**. You can edit, copy, adopt a draft, pause or resume, retire or un-retire, raise or lower priority, and reschedule an adopted prompt to a date. Editing the text keeps the prompt's priority and paused or retired state.

---

## 5. Essential Keyboard Shortcuts Cheat Sheet

| Category | Action | Shortcut |
| :--- | :--- | :--- |
| **View Modes** | Single Page Layout | <kbd>Ctrl</kbd>+<kbd>1</kbd> |
| | Continuous Scroll Layout | <kbd>Ctrl</kbd>+<kbd>2</kbd> |
| | Facing Pages (Two-Up) Layout | <kbd>Ctrl</kbd>+<kbd>3</kbd> |
| | Rotate View Clockwise (90°) | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> |
| | Zoom In / Zoom Out / Reset | <kbd>Ctrl</kbd>+<kbd>+</kbd> / <kbd>Ctrl</kbd>+<kbd>-</kbd> / <kbd>Ctrl</kbd>+<kbd>0</kbd> |
| | Fit Width / Fit Page | <kbd>Alt</kbd>+<kbd>W</kbd> / <kbd>Alt</kbd>+<kbd>P</kbd> |
| **Panes** | Toggle Left Outline & Thumbnails | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> |
| | Toggle Right Notes & Annotations | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>S</kbd> |
| | Fullscreen Presentation | <kbd>F11</kbd> or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> (<kbd>Esc</kbd> exits) |
| **Navigation** | Page Up / Page Down | <kbd>PageUp</kbd> / <kbd>PageDown</kbd> |
| | First Page / Last Page | <kbd>Home</kbd> / <kbd>End</kbd> |
| | History Back / Forward | <kbd>Alt</kbd>+<kbd>Left</kbd> / <kbd>Alt</kbd>+<kbd>Right</kbd> |
| **Search** | Open Document Search | <kbd>Ctrl</kbd>+<kbd>F</kbd> |
| | Next Search Result | <kbd>F3</kbd> or <kbd>Enter</kbd> |
| | Previous Search Result | <kbd>Shift</kbd>+<kbd>F3</kbd> or <kbd>Shift</kbd>+<kbd>Enter</kbd> |
| **Annotations** | Highlight Yellow (Claim) | <kbd>Alt</kbd>+<kbd>1</kbd> |
| | Highlight Green (Evidence) | <kbd>Alt</kbd>+<kbd>2</kbd> |
| | Area Capture Figure / Diagram | <kbd>Alt</kbd>+<kbd>A</kbd> |
| | Bookmark Current Page | <kbd>Alt</kbd>+<kbd>B</kbd> |
| | Undo Last Annotation Action | <kbd>Ctrl</kbd>+<kbd>Z</kbd> |
| **Notes** | Open Quick Note Composer | <kbd>Alt</kbd>+<kbd>N</kbd> |
| | Quick Note Newline | <kbd>Enter</kbd> |
| | Quick Note Save | <kbd>Ctrl</kbd>+<kbd>Enter</kbd> |
| | Quick Note Discard / Close | <kbd>Escape</kbd> |
| **Review** | Remember Selected Evidence | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> |
| | Reveal Concealed Answer | <kbd>Space</kbd> or <kbd>Enter</kbd> |
| | Rate: Again / Hard / Good / Easy | <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> / <kbd>4</kbd> |
| | Jump to Source (post-reveal) | <kbd>J</kbd> |

---

## 6. Data Ownership, Backups & Privacy

- **Local-first:** Mereth requires no account. Reading, notes, annotations, and review are designed for local use; update checks may use the network when configured. No product telemetry is intended.
- **Non-Destructive by Default:** Annotations, crops, notes, and schedules are stored in the application database. Annotated-PDF copy export writes a new file for the open book, with highlights, underlines, areas and comments, and a `.mereth.json` manifest beside it. Password-protected PDFs cannot be exported this way. Keep separate backups of original PDFs and research data.
- **Data Portability:**  
  - Export **Markdown packages** with local images and YAML frontmatter: all books and notes, or the ones you choose. Notes, sources and annotations carry page labels, colour labels, tags, IDs and `mereth://` links. Review prompts are included with their sources, and drafts and retired prompts are marked. Scratch notes are left out.
  - Create **JSON backups** and use the restore flow. A packaged clean-profile restore has not been validated.
  - Export review prompts to **CSV / TSV**. Each row includes its source and your most recent typed response. Use the JSON backup for full review history.
  - Mereth asks before replacing an existing export. Exporting a Markdown package into a folder with other files replaces only files with the same names; notes deleted since an earlier export stay there, but are not listed in the new `manifest.json`.

### What a JSON backup holds, and what restore does

- A backup contains **no PDF files**. Keep your own copies of your PDFs.
- Note text that has not been saved yet is not in the backup.
- Backups now include collections and reading positions. Backups made by v0.2.0 or earlier do not have them.
- **Restoring an older backup overwrites newer local edits** to notes, annotations, review prompts and settings, and brings back records you deleted after the backup was made. Make a fresh backup before restoring.
- Exceptions: a newer reading position is kept, existing collections keep their names, and note templates are merged, keeping the later-saved one and putting the other in its history.

### `mereth://` links

The installer registers `mereth://`, so a link from **Quick Copy** or a Markdown export can open the app at a document, page, annotation, note or review prompt. A link can only show something already in your library. If the target is missing, removed or in the Trash, the app says so.

### If the library cannot be opened

If the database cannot be opened or read, Mereth shows the reason, your data folder and **Retry** instead of an empty library. A database saved by a newer version of Mereth is refused and left unchanged; install the newer version. Copy the whole data folder before changing anything in it.

Before upgrading the database format, Mereth writes `mereth_reader.db.pre-upgrade-v<number>.bak` in the `db` folder, and does not upgrade if that copy fails. An update that does not change the format writes no new file.
