# Model Detail task-first Overview implementation

Scope agreed with the user: adjust Model Detail to the approved capability-aware
design while keeping Showcase structure and non-Overview tabs intact.

- `ModelDetailSheet.vue` owns inline field-scoped editors (one open at a time) and
  field-level payloads; `renameModelFile` handles disk rename, `ui.pendingEditPath`
  still opens `EditMetadataModal` from external card-context entry points (its
  watcher now also reacts to changes after the sheet is already open).
- Pure helpers:
  - `overviewCapabilities.ts` — slot mount rules by `resourceKind` (default `loras`).
  - `inlineEdit.ts` — compact path label, Usage draft build/parse with custom-key
    preservation, chip-array trigger validation.
  - `licenseIcons.ts` — legacy `ModelModal` license icon logic for both
    `use_new_license_icons` modes.
- `api/lora.ts` adds typed wrappers `openModelFileLocation` and
  `calculateModelHash` (`/api/lm/{prefix}/calculate-hash`) and reuses
  `fetchTrainedWords` for trigger suggestions.
- Overview state is held in setup refs (`activeInlineField`, drafts), so switching
  away from Overview (which `v-if`-unmounts its DOM) does not lose an unsaved
  inline draft when switching back; Escape cancels only the inline editor.
- Non-Overview `Examples` and `Versions` template blocks remain unchanged.
- Verification and design-QA evidence: repository-root `design-qa.md`.
