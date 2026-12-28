# Mereth Reader app review

## Five biggest hierarchy and density problems

1. **Reader tools ran off the right edge.** At 1280 × 820 the toolbar needed 1,693 px in a 1,214 px space. It now fits in 1,214 px. At both tested sizes, the horizontal strip put search and view controls out of sight. Controls now wrap. Fit Width and Fit Page remain in the zoom menu and retain their keyboard shortcuts. The second row costs some page height. [Before](before/small-reader.png) · [After](after/small-reader.png)
2. **Library list view used full cards.** At 1280 × 820 only three complete records fit. Five sample documents now fit with room below. Document names have more emphasis, metadata uses readable labels and the empty library has one set of open and import actions. [Before](before/list.png) · [After](after/list.png)
3. **Notes repeated the same six filters.** The sidebar, chips and active-filter label competed for space. Kept the filter chips, search, source title and detail pane. Knowledge also had two identical “all” filters and duplicate creation buttons. [Before](before/Notes.png) · [After](after/Notes.png)
4. **Review gave its largest type to a slogan.** The short page title now leaves the queue, current question or empty state higher on the page. [Before](before/Review.png) · [After](after/Review.png)
5. **Export put required actions below the minimum window height.** Removed the unavailable annotated-PDF option, internal requirement labels and implementation notes. The dialog scrolls if content grows. [Before](before/small-export.png) · [After](after/small-export.png)

## Other changes

- Failed or invalid destination inspections now stop export. The conflict dialog shows the actual path and existing preview. Rename checks the suggested path again, including when the parent folder contains a dot. The main window now has Tauri's save-dialog permission. [Occupied copy](after/conflict.png)
- Removed documents only appear in Recently Removed. A filter with no results no longer offers to clear a nonexistent query.
- Launch events subscribe once per mount. Delayed subscriptions clean up on disposal and stale callbacks cannot replay the initial route.
- Adding a palette entry after deleting a middle entry no longer collides with a remaining custom key.
- Removed unused TypeScript imports, unused performance helpers and an unused capture handler. Simplified Settings text and removed heavy backgrounds around controls.

## Items for review

| Priority | Evidence | Suggested decision |
| --- | --- | --- |
| High | Native writers in `src-tauri/src/export/{backup,review_csv,markdown}.rs` still write to final paths. A destination can change after inspection. Markdown can leave a partially written directory. | Require the native writer to enforce the overwrite decision, stage output and handle concurrent changes. Decide whether replacing a package should preserve unrelated files. |
| High | In `src/main.tsx`, managed copy and document registration are separate calls. A failed registration can leave an orphan. | Define ownership and recovery in the native import path before adding any cleanup that could delete a file. |
| High | Restore success only updates a status message in Settings. Existing in-memory lists can be stale. | Exercise restore in a disposable installed profile and define what happens to open documents and unsaved drafts before reloading state. |
| Medium | The query in `src-tauri/src/export/review_csv.rs` omits source references and the latest typed response. The export description now matches the data. | Approve a versioned CSV/TSV schema and test it against a real export. Annotated PDF still needs a native writer. |
| Medium | `src-tauri/src/launch.rs` discards failed validation when routing arguments. `src/main.tsx` still infers password protection and scanned status from filenames. | Surface invalid paths and base document warnings on actual PDF evidence. Verify installed Explorer and second-instance behavior. |
| Medium | The empty Knowledge inspector occupies space without a selected note. Reader filters take most of the inspector height at 1024 × 640. | Consider hiding empty details or collapsing advanced filters until needed. Check keyboard reachability and scaling first. |
| Medium | App text scaling coexists with many fixed pixel sizes. The default-window screenshots do not verify high contrast, dark mode or Windows display scaling. | Validate at 125%, 150% and 200% with long titles and populated notes. |
| Lower | Vite reports a roughly 1.13 MB minified main bundle and externalizes Node filesystem access from `src/utils/securityBoundary.ts`. | Separate test-only filesystem checks and measure startup before splitting the reader bundle. |
| Lower | The live durability test has a five-minute limit while its Cargo subprocess has ten minutes. A cold build can exhaust the test budget. | Build the native test target first when measuring durability. Keep latency assertions intact. |

## Coverage

Built the frontend with the pinned dependencies and opened the production output in Chrome at 1280 × 820. Smaller captures use the configured 1024 × 640 minimum. The browser harness simulated Tauri calls in a disposable profile. The open Reader used the real PDF.js renderer and `corpus/simple_text.pdf`. Library records are fixtures. Notes, Knowledge and Review show empty states. The simulated conflict flow received an inspection error, then encountered an existing file and an existing copy. It issued zero writes.

This is a targeted source and runtime review. It does not establish complete line-by-line coverage, all populated states, native picker behavior, Windows installer behavior, update delivery or recovery after a crash.

## Screenshot index

| View | Original | Revised |
| --- | --- | --- |
| Startup | [Before](before/startup.png) | [After](after/startup.png) |
| Library empty | [Before](before/library-empty.png) | [After](after/library-empty.png) |
| Library | [Before](before/library.png) | [After](after/library.png) |
| List | [Before](before/list.png) | [After](after/list.png) |
| Small list | [Before](before/small-list.png) | [After](after/small-list.png) |
| Reader | [Before](before/Reader.png) | [After](after/Reader.png) |
| Reader open | [Before](before/reader-open.png) | [After](after/reader-open.png) |
| Small reader | [Before](before/small-reader.png) | [After](after/small-reader.png) |
| Notes | [Before](before/Notes.png) | [After](after/Notes.png) |
| Knowledge | [Before](before/Knowledge.png) | [After](after/Knowledge.png) |
| Review | [Before](before/Review.png) | [After](after/Review.png) |
| Settings | [Before](before/Settings.png) | [After](after/Settings.png) |
| Settings / privacy | [Before](before/tab-privacy.png) | [After](after/tab-privacy.png) |
| Settings / updates | [Before](before/tab-updates.png) | [After](after/tab-updates.png) |
| Settings / shortcuts | [Before](before/tab-shortcuts.png) | [After](after/tab-shortcuts.png) |
| Settings / appearance | [Before](before/tab-appearance.png) | [After](after/tab-appearance.png) |
| Settings / annotations | [Before](before/tab-annotations.png) | [After](after/tab-annotations.png) |
| Settings / review | [Before](before/tab-review.png) | [After](after/tab-review.png) |
| Settings / export | [Before](before/tab-export.png) | [After](after/tab-export.png) |
| Export dialog | [Before](before/export-dialog.png) | [After](after/export-dialog.png) |
| Small export | [Before](before/small-export.png) | [After](after/small-export.png) |
| Conflict | — | [After](after/conflict.png) |
