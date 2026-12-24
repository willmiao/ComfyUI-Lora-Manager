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
- Verification: `webui` Vitest suite, `npm run typecheck` / `npm run build`, and
  locale sync + `tests/i18n/` pytest suites.
