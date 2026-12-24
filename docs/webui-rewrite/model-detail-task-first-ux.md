# Model Detail task-first Overview implementation

Scope agreed with the user: adjust Model Detail to the approved capability-aware
design while keeping Showcase structure and inline field-scoped Overview editing
(no full `EditMetadataModal` entry inside the Detail sheet; the full editor remains
available from the card context menu).

- `ModelDetailSheet.vue` owns inline field-scoped editors (one open at a time) and
  field-level payloads; `renameModelFile` handles disk rename, `ui.pendingEditPath`
  still opens `EditMetadataModal` from external card-context entry points (its
  watcher now also reacts to changes after the sheet is already open).
- Pure helpers:
  - `overviewCapabilities.ts` — slot mount rules by `resourceKind` (default `loras`).
  - `inlineEdit.ts` — compact path label, Usage draft build/parse with custom-key
    preservation and independent min/max bounds, chip-array trigger validation;
    error text is injected through `t()` by the component.
  - `licenseIcons.ts` — legacy `ModelModal` license icon logic for both
    `use_new_license_icons` modes.
- `api/lora.ts` adds typed wrappers `openModelFileLocation` and
  `calculateModelHash` (`/api/lm/{prefix}/calculate-hash`) and reuses
  `fetchTrainedWords` for trigger suggestions.
- Showcase context slot:
  - Active examples show their own params/prompt/source/rating.
  - Preview shows generation metadata from `previewSourceExample` when known
    (no redundant "Set as preview" button); otherwise an explicit Preview
    provenance/metadata fallback fills the bounded context slot.
  - Clicking the caption `Preview uses Example NN` navigates to that source
    Example. Params-only examples no longer show a contradictory missing-metadata
    line.
- Edit entry points and visual weight:
  - Tags has one `+ Add tag` entry (hidden while its editor is open, so unsaved tag
    drafts cannot be reset by it); Usage Tips has one Pencil entry; Trigger Words
    has no Copy-all button and one Pencil entry outside edit mode.
  - Low-frequency identity/file fields (`model`, `version`, `file`, `base`) use a
    `0.3` quiet Pencil; high-frequency Usage/Trigger/Notes editors use `0.38`.
    Hover/focus-within raises them to full opacity, and `@media (hover: none)`
    keeps them at `0.65` with larger touch targets.
- Inline draft safety and tabs:
  - Switching away from Overview keeps an unsaved inline draft in setup refs. A
    baseline snapshot detects dirtiness: switching to another inline editor,
    closing the sheet, or navigating to a previous/next model with a dirty draft
    asks for confirmation in an inline discard `alertdialog` first. Explicit
    Cancel or Escape on a visible Overview editor still cancels directly.
  - Escape on non-Overview tabs never cancels a hidden Overview editor; it routes
    through `requestClose()` (and dirty-confirm when needed). Cancel/save focus
    restoration falls back to the reopened field trigger when the original node
    was unmounted by `v-if`.
  - After first activation, `RichVersionsPanel` stays mounted behind `v-show` so
    its filter, selection and loaded list survive Overview/Versions round trips.
- Responsive and scrollbar stability:
  - Below `768px` the sheet is full-screen `100dvh`; `768–1023px` uses an inset
    floating single-column sheet; `≥1024px` uses `1264px × min(884px, 100dvh-48px)`
    with a fluid left Showcase `clamp(440px, 44vw, 580px)`. Context slot can shrink
    to `120px` (`Stage` min-height `200px`) with left-column scroll fallback to
    avoid short-screen clipping.
  - Inspector, Showcase context slot and outer `<lg` sheet use
    `scrollbar-gutter: stable`; body scroll lock also reserves root gutter.
  - Usage editor columns (`@md:grid-cols-4`) and Examples grid (`@lg:grid-cols-3`)
    respond to their container width rather than viewport width.
- Batch 1 parity follow-up:
  - Preview shows the cover `preview_nsfw_level` (not the source example's level) and
    its rating badge toggles an inline 5-level picker that saves via
    `saveModelMetadata({ preview_nsfw_level })` and patches the detail query cache.
  - `show_only_sfw` filters examples in Detail too (using `NSFW < R` while keeping
    original `civitaiIndex` for rating writes) and shows hidden-count / all-filtered
    states with existing classic locale keys.
  - `triggerWords` normalization reads authoritative raw sidecar trainedWords first
    instead of unioning stale list caches (which used to resurrect deleted words).
  - Usage chips render `Min`/`Max` labels for half-open bounds and never render a
    second `strength_range` chip alongside numeric min/max.
  - Trigger chips: reading mode single-click copies after 220ms, double-click cancels
    the copy and opens the inline editor with that chip focused and selected; chip
    Enter advances focus, first Escape on a locally edited chip restores only that
    chip (next Escape on an unchanged chip cancels the field). Add and Save reject
    duplicates and empty chips explicitly (500 words per group, 100 groups) instead
    of silently deduplicating away user edits. Drag starts from the grip handle only.
  - Trigger suggestions keep `{ word, frequency, isClassToken }`: Class Token badge
    first, frequencies and total count shown, already-added items stay visible with
    a disabled ✓ (focus moves to the add input on click), first 16 plus `Show all`,
    and loading / error / empty states.
  - RichVersionsPanel renders `<video>` for video preview URLs with error fallback
    to the placeholder instead of a broken `<img>`.
  - Shortcuts: `Delete` opens the guarded delete confirmation outside text inputs,
    `[` / `]` cycle showcase media without requiring stage focus, and native
    `<select>` Escape does not cancel the surrounding inline editor.
- Preview feedback follow-up:
  - Removed the redundant context-header `View example NN` button.
  - Non-custom examples keep `source: 'civitai'` only as backend storage addressing
    (HF/ModelScope hydrated galleries also live in `civitai.images`); display
    badges, filter label and context links use `platform` from `source_platform`
    (CivitAI / Hugging Face / ModelScope / TensorArt / OpenModelDB / Remote).
  - Preview content rating opens the same teleported `ExampleActionsMenu` in
    `ratingOnly` mode as example ratings (no inline strip, no context clipping).
  - Legacy heuristic `preview_source` resolution is memoized per source-identity
    inputs so changing cover `preview_nsfw_level` no longer drops source
    deduplication and re-inserts the source example next to Preview.
  - Trigger drag-and-drop uses Pointer Events (5px threshold) with a floating
    chip ghost and a real in-flow dashed placeholder that tracks the drop slot in
    real time; Escape cancels the drag without touching order.
- Batch 2 parity features:
  - Context Prompt / Negative / Gen params chips row and Stage glass toolbar send
    to ComfyUI workflow (`inject_text` via `/api/lm/update-node-widget`, Gen params
    widget matching ported from classic `genParamsMapper`, marked-target
    precedence, multi-target `NodeSelectorPopover`, `strip_lora_on_copy`,
    `imageMarkerIgnored` warning toast and `ExampleActionsMenu` Send image item).
  - Versions: per-row CivitAI icon link (`civitai_host`), in-library `N files`,
    direct inline download into current model directory (cross-base template
    fallback), Same base / VLM from current version record `baseModel`,
    `versionId` desc sort + local divider, `Downloaded` / `Newer Version` badges,
    year date + adaptive size, Buzz only when not in library, on-site Ignore,
    `update-availability` sync to header and Versions tab Update badges, and
    switch to a remaining local version when deleting the currently open file.
  - Tags: custom `tag_sort_order` + per-model-type priority tag suggestions with
    persistent ✓, 30-character / 30-tag / duplicate validation via existing
    `modelTags.validation.*` keys, lowercase only newly added tags, left/right
    move buttons, and no-op Save closes without an API request.
  - Usage: Enter in any of the 5 fields saves, `USAGE_RANGE_RE` unified across
    helpers, pasted `a-b` / `a~b` ranges auto-split into min/max, unparsable legacy
    `strength_range` strings are preserved when min/max remain empty.
  - Links/Creator/Text: `civitaiPageUrl` and `sourcePageUrl` coexist (host from
    `civitai_host`, `/model-versions/<id>` and OpenModelDB fallbacks), Creator
    homepage link to `/user/<username>` plus `Manual` badge, Model Description
    local-only (no `model.description` fallback) with inline textarea editor,
    Notes Ctrl/Cmd+Enter / Esc shortcut hint, and Base Model searchable combobox
    with filename-inferred `Suggested`, keyboard navigation and custom `Use "..."`.
- Verification: `webui` Vitest suite, `npm run typecheck` / `npm run build`, and
  locale sync + `tests/i18n/` pytest suites.
- Browser-verified hit-target and legibility pass (sandbox standalone instance
  under `/tmp`, Playwright + Brave at 1440 / 1920 / 2560 widths):
  - Context Copy/Send buttons 20×20 → 28×28 with bordered surface and 13px icons;
    Send params pinned outside the horizontally scrolling chips row (always
    visible, 28×28). Context rating buttons and example `…` / Set-as-preview
    buttons 32px tall; Stage glass controls 36×36 / Fit 36px tall.
  - Quiet field edit buttons 28 → 32px (14px icon) with resting opacity raised
    from 0.38/0.30 to 0.62/0.50; trigger chip drag handle 24×28 and move/remove
    24×24; tag editor move/remove buttons 16 → 20px; `ExampleActionsMenu` items
    36px tall with 13px labels.
  - Detail text sizes raised: prompt/negative bodies 11.5 → 12.5px, param values
    10 → 11.5px (labels 10.5px), context link/labels 12px, rating value 11.5px,
    Overview meta values / Usage / tag & trigger chips 12.5px, section headings
    13.5px, inline inputs 13px. Context slot height 216 → 256px (measured 0px
    internal overflow and 0px inspector page overflow at 1440×900).
- Batch 3 closure (deep-link inline routing, per-node result aggregation, Stage cover drop,
  keyboard and narrow-screen browser sweep):
  - Removed `EditMetadataModal` mount and `editDrawerOpen` state from Detail. External
    `ui.pendingEditPath` + optional `ui.pendingEditSection` deep-links now switch to the
    Overview tab and open/focus the matching inline editor (`inlineFieldForEditSection`).
  - `/api/lm/update-node-widget` and `/api/lm/send-image-to-workflow` return top-level
    `success: true` with per-node outcomes in `results[]`. `workflow.ts` now aggregates
    `results[]`: throws when all targets failed (even with top-level `success: true`),
    and returns `{ partialFailure: true, succeededCount, failedCount }` for partial
    outcomes, which Detail surfaces as a `workflowPartialSend` warning toast instead
    of a false success toast. Per-widget Gen Params sends count failed calls accurately.
  - Dragging an image file onto Stage shows a dashed cover drop overlay and uploads it
    through `replacePreview` (`preview_source: { type: 'upload' }` -> independent
    `Local preview`, never re-guessed as Example 1); non-image drops show a warning
    toast without calling the API.
  - Verified in sandbox Playwright + Brave: Escape closes child menu first and restores
    focus, dirty inline Escape cancels draft while keeping Detail open, clean Escape
    closes Detail, dirty close-X opens discard confirm and Escape dismisses confirm
    only, `[` / `Delete` isolated inside inputs, Base combobox ArrowDown/Enter/Escape,
    and 960px / 768px single-column layout with zero page, context, tag-editor or
    trigger-editor horizontal overflow and Base listbox inside the viewport.
