# Windows validation checklist

Run this on Windows 11 x64 against a test build of the next release, which holds
changes made after v0.2.0. Mark each row Pass, Fail or Skipped in the last
column, with a short note for anything that is not a pass.

## Get the installer

1. On GitHub: **Actions → Windows test build**, open the latest run and download
   `mereth-reader-test-installer`. A new build is made by pushing to a
   `windows-test/…` branch.
2. Run the setup file. It is unsigned, so SmartScreen will warn.

It installs as **Mereth Reader Test**, with its own data in
`%APPDATA%\dev.mereth.reader.test` and `%LOCALAPPDATA%\dev.mereth.reader.test`.
Your released install and its data are not used.

Both apps register for `.pdf`. After testing, uninstall the test app and check
that double-clicking a PDF still does what you expect; reinstall the released app
if it does not.

Test with copies of your PDFs. "Clean profile" below means: close the test app
and delete the two `dev.mereth.reader.test` folders.

## Run record

| Field | Value |
| --- | --- |
| Date | |
| Commit (shown on the workflow run) | |
| Windows edition and build | |
| CPU, RAM, graphics, disk | |
| Display resolution and scaling | |

## 1. Acceptance journey, network off (PRD Appendix A)

Turn networking off first and start from a clean profile. Use
`corpus/large_book_400p.pdf` or your own 400-page book with an outline.

| # | Step | Result |
| --- | --- | --- |
| A1 | Install on a clean machine or VM | |
| A2 | Open the book with Explorer's **Open with** | |
| A3 | Navigate by outline, search and page number | |
| A4 | Highlight a passage, choose its colour label, add a comment | |
| A5 | Capture a figure; add both annotations to a source note | |
| A6 | Write a concept note in your own words and link the evidence | |
| A7 | Close and reopen; the reading position is restored | |
| A8 | From the concept note, return to each annotation's page | |
| A9 | Mark an idea **Remember**, write a prompt, approve it | |
| A10 | Review it with the source hidden, reveal, rate | |
| A11 | **Quick Copy** the evidence; the paste includes the page | |
| A12 | Export Markdown, review CSV and TSV, JSON backup, annotated PDF copy | |
| A13 | Clean profile, restore the backup, repeat A8–A10 | |

## 2. Opening files

Run each with the app closed (cold) and already running (warm). The book opens
once, with no duplicate prompt on a second open.

| # | Case | Cold | Warm |
| --- | --- | --- | --- |
| O1 | Double-click in Explorer | | |
| O2 | Spaces and `&` `#` `%` `'` in the folder and file name | | |
| O3 | Non-Latin file name (for example 日本語 or हिन्दी) | | |
| O4 | Path longer than 260 characters | | |
| O5 | Network share (`\\server\share\…`) | | |
| O6 | Relative path from a terminal in the file's folder | | |
| O7 | Drag a PDF onto the Library, the Reader and Notes | | |
| O8 | Several files selected at once | | |
| O9 | A missing file, a non-PDF renamed `.pdf`, a password-protected PDF: each gives a clear message | | |

### Links

The released app owns `mereth://`. The test app registers `mereth-test://`
instead, so use that here: change the scheme of a link copied with **Quick
Copy**, then paste it into the Run box (Win+R) or click it in a browser.

| # | Case | Cold | Warm |
| --- | --- | --- | --- |
| L1 | Link to a highlight opens its document with the highlight in view | | |
| L2 | Link to a document and page, to a note and to a review prompt each open the right one | | |
| L3 | The same note link again, after selecting another note, selects the linked note | | |
| L4 | Link to a missing document, note, prompt or highlight gives a clear message | | |
| L5 | `mereth-test://document/..%5C..%5Cfile.pdf` is refused and opens nothing | | |
| L6 | With the window minimised, a link restores it; no second window appears | | |

| # | Check | Result |
| --- | --- | --- |
| L7 | After installing, `HKCU\Software\Classes\mereth-test` points at the test app and `HKCU\Software\Classes\mereth` is unchanged | |
| L8 | Uninstalling the test app removes `mereth-test` only | |

## 3. Exports and safety

| # | Check | Result |
| --- | --- | --- |
| E1 | Exporting onto an existing file shows its contents and asks first | |
| E2 | **Rename copy** leaves the existing file as it was | |
| E3 | Target open in Excel: the export fails with a message and the file is intact | |
| E4 | Export to a removable or network drive, and to a read-only folder | |
| E5 | **Cancel export** on a large JSON backup: nothing is written or changed | |
| E6 | A progress bar appears for a large Markdown package; the window stays responsive | |
| E7 | Annotated copy opens in Edge and Acrobat: marks sit on the right text, comments are readable, including on a rotated page | |
| E8 | The original PDF's modified date and size are unchanged after E7 | |
| E9 | Annotated copy refuses to save over the original, even after you confirm | |
| E10 | Purge a highlight used in a note: the note keeps the excerpt and its picture | |
| E11 | Library **Remove**, then **Restore**: annotations and notes return | |

## 4. Behaviour added since v0.2.0

Use a book with an outline, printed page labels (for example roman front
matter), embedded metadata and some pages rotated by the PDF itself.

### Reading

| # | Check | Result |
| --- | --- | --- |
| N1 | Thumbnails show the real pages, fill in while scrolling a long book, and reading stays responsive | |
| N2 | Page labels appear in the page field, thumbnails and new annotations; typing a label or a physical number goes to the right page | |
| N3 | First open fills empty Library details and replaces a file-name title; a field you then clear and save stays empty; **Extract Embedded Metadata** reads them again | |
| N4 | PDF-rotated pages display upright; highlights, areas and comments land where drawn, before and after rotating the view, and after reopening | |
| N5 | <kbd>F11</kbd> makes the window fullscreen; <kbd>F11</kbd> and <kbd>Esc</kbd> restore it, including from a maximised window | |
| N6 | Text size at its smallest and largest scales interface text everywhere and leaves the PDF page unchanged | |

### Source, notes and recall

| # | Check | Result |
| --- | --- | --- |
| K1 | Opening an annotation from the list, Library, a note and Review centres and emphasizes it; **Back to note** and **Back to review** return | |
| K2 | **Add to note**: the evidence card shows title, page, colour label, tags, quote or area image and comment; edit, reorder and remove work, and removal asks first | |
| K3 | **Copy Markdown** and **Copy text** on an annotation, evidence card, note and prompt paste with source, page and link | |
| K4 | Leaving a book after annotating it offers a recall; **Not now** dismisses it; a saved recall appears as a scratch note | |
| K5 | Edit each template in **Settings → Templates**: preview, save, restore an earlier version and reset work, and new notes and evidence comments use it | |
| K6 | `$inline$` and `$$block$$` formulas are typeset in the note preview with networking off; prices such as $5 and $10 stay text | |

### Review

| # | Check | Result |
| --- | --- | --- |
| R1 | **All prompts** lists and filters prompts; edit, adopt, pause, resume, retire, un-retire, priority and reschedule work and survive a restart | |
| R2 | After reveal, the source page image and nearby text appear; a moved or password-protected file gives a message instead | |
| R3 | The rating note says Hard, Good and Easy count as recalled | |

### Export, restore and startup

| # | Check | Result |
| --- | --- | --- |
| D1 | Markdown export of chosen books and notes holds only those, with labels, colours, tags, IDs, links and prompt sources | |
| D2 | A JSON backup restored into a clean profile brings back collections, reading positions and templates | |
| D3 | Restore an older backup over newer edits: record what is overwritten or comes back | |
| D4 | Copy the data folder aside, then in `db` replace `mereth_reader.db` with a text file and delete any `-wal` and `-shm` files: an error screen with the reason and data folder appears, not an empty library, and the file is left unchanged. Restore the copy and **Retry** opens it | |

## 5. Upgrade from v0.2.0

As for v0.1.5 below, use a throwaway Windows account or VM.

| # | Check | Result |
| --- | --- | --- |
| V1 | With released v0.2.0, make a library with collections, annotations, a note with an image excerpt, saved view rotation and review history. Close it. Copy `%APPDATA%\dev.mereth.reader` to `%APPDATA%\dev.mereth.reader.test`. The test app opens it with everything present | |
| V2 | No `mereth_reader.db.pre-upgrade-v*.bak` is added to the `db` folder: v0.2.0 and this build use the same database version (18) | |
| V3 | A JSON backup made by v0.2.0 restores into a clean profile (it holds no collections or reading positions) | |

## 6. Upgrade from v0.1.5

Only in a throwaway Windows account or VM, because the copied database still
points at the files of the install it came from.

| # | Check | Result |
| --- | --- | --- |
| U1 | With v0.1.5, make a library with annotations, a note with an image excerpt and review history. Close it. Copy `%APPDATA%\dev.mereth.reader` to `%APPDATA%\dev.mereth.reader.test`. The test app opens it with everything present | |
| U2 | A JSON backup made by v0.1.5 restores into a clean profile | |
| U3 | After U1, the `db` folder holds `mereth_reader.db.pre-upgrade-v16.bak` | |

## 7. Performance (PRD §17.2)

Record the screen and count frames where a stopwatch is too coarse.

| # | Target | Measured | Result |
| --- | --- | --- | --- |
| P1 | First page of the 400-page book within 2 s | | |
| P2 | Moving to an adjacent page responds within 100 ms | | |
| P3 | A new annotation appears within 100 ms | | |
| P4 | Search results start within 300 ms once indexed | | |
| P5 | Reading stays smooth during a large export | | |
| P6 | Memory in Task Manager after scrolling the whole book (include WebView2 processes) | | |

## 8. Scaling and accessibility

| # | Check | Result |
| --- | --- | --- |
| S1 | 100%, 125%, 150% and 200% scaling: every primary control is reachable | |
| S2 | At 1024×640 the panes collapse and the page stays usable | |
| S3 | Light and dark chrome, page dimming, larger text setting | |
| S4 | The acceptance journey's open, highlight, note and review steps by keyboard only, with focus always visible | |
| S5 | Windows **Animation effects** off: motion is reduced | |
| S6 | Narrator announces the rail, dialogs and review buttons | |
| S7 | Long and right-to-left titles do not break the Library layout | |
| S8 | Review queue: daily budget, pause, priority, reschedule, retire, history, empty and over-budget states | |
| S9 | Moved file, changed file version and re-anchoring each offer a way forward | |

## After the run

Report failures with the row number. Once the failures are fixed and rerun, copy
the run record and results summary into `RELEASE_STATUS.md`, then tag the
release.
