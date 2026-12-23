# Task-first detail and library refinement

This addendum records the task-first UX decisions implemented from the canvas page
`任务优先重构提案` (`TaskDetailOverview`, `TaskBrowseBulk`, `TaskAutoOrganizePreview`).
It supersedes earlier mock details where listed below while keeping the Studio Console shell.

## Principles

1. **Preserve the existing shell; remove parallel entry points.** Detail keeps the two-pane
   Showcase + Inspector layout and tab framework. There is no detail-level Copy syntax button,
   full Edit Metadata button, or `⋯` menu containing duplicate copy commands. Full metadata
   editing remains available from the explicit card context action / `ui.pendingEditPath`.
2. **Identity is semantic, not a disk string.** The detail H1 is `model_name` with inline edit;
   card `model_name_display` does not turn the detail H1 into a raw filename. Version name is
   adjacent and independently editable. Disk filename appears in context rows without an
   extension and is renamed only through the dedicated `/rename` endpoint.
3. **One field at a time, saved in place.** Model name, version name, filename, Base model,
   tags, trigger words, usage tips, and notes edit next to their values with local Save/Cancel,
   inline validation/server errors, focus restoration, and Escape cancelling only the editor.
   Model-level `modelDescription` is edited on its own Description tab in a contenteditable rich
   surface, avoiding raw HTML textareas for ordinary edits.
4. **Trigger phrases never split on internal commas.** Multi-line editor text is treated as
   one phrase per line; a single-line paste still accepts comma-separated input. View chips cap
   at two lines (`62px`) and expand inside a bounded `120px` internal scroller.
5. **Core usage content stays prominent.** Order in Overview: compact file/location/base context
   (user-requested top placement) → Trigger Words → Usage Tips → Notes → About this version →
   quiet 2×2 SHA256 / AutoV3 / Model ID / Version ID copy footnote. `Model Description` lives in
   its own tab so long prose does not push working parameters down.

## Contract-aware deviations from the mock

- **About this version has no edit pencil.** Top-level version description is CivitAI-sourced
  and can be overwritten by metadata refresh; the UI does not offer an unprotected local edit
  that appears durable. Empty About descriptions are omitted rather than rendered as `N/A` cards.
- **Stage defaults to Fit (`contain`).** Users who previously stored `cover` keep their stored
  preference. This prevents default portrait cropping of heads on a landscape stage.
- **License icons + Delete anchor the right edge as one group.** License logic matches legacy
  `ModelModal.js` (`use_new_license_icons` default new permission set, classic restriction set
  otherwise, missing fields skipped). Icons are unframed 24px semantic glyphs; Delete is a neutral
  bordered trash icon that turns red only on hover/focus.

## Library and Auto-organize contracts

- Card status badges stay top-right in both normal and Bulk mode (Update before type badge on
  normal cards; Bulk selection checkbox stays top-left). Hover quick actions sit below the top
  badge band; coarse pointers move status badges left to leave the single touch menu top-right.
- Version meta strips redundant leading base tokens and trailing `[Base]` annotations that only
  repeat the BASE track (`v1.0 [Illustrious]` → `v1.0`). Original version remains in tooltips.
- Bulk shortcut prose is folded into a `?` tooltip. Scroll container keeps a stable scrollbar
  gutter and count number track.
- Auto-organize shows only `Organizing with` + template (no sample-result arrow or orphan root).
  File column uses stems; From/To cells show a consistent shared root prefix and highlight only
  changed LCS segments (amber source, accent target) without repeating filenames or arrow icons.
- Preview is a fixed-height review workspace (`1240×908` max, viewport-bounded). Tabs and footer
  stay stationary; move rows scroll inside the table. Execution semantics remain honest: backend
  recalculation is stated, not disguised as snapshot locking.

## Verification

See repository-root `design-qa.md`. Production assets in `static/webui/` are rebuilt from `webui/`.
