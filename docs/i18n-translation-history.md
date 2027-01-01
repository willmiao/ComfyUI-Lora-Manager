# i18n Translation History

Archive of dated translation-pass notes. This file is not updated for every pass; for the current
pending state run `python scripts/i18n_pending_report.py`. Rules and workflow live in
[i18n-translation-guidelines.md](i18n-translation-guidelines.md); terminology lives in
[i18n-terminology.md](i18n-terminology.md).

## Translation-pass notes (2026-08 to 2026-12)

> **Status (2026-08 sweep):** a full audit was executed and the terminology, placeholder,
> stale-text, and untranslated-block fixes described in §2–§6 were applied across all locales
> (commits `3c3ac49f` … `fd1227d3`). The tables below are now the **normative target state**,
> not a to-do list — future edits should preserve these renderings and only add what is new.
>
> **Status (2026-09, Other Models):** the `other` model type (VAE / Upscaler / Text Encoder /
> CLIP Vision / ControlNet) and the Other Models opt-in toggles added 36 new keys; all of them
> are now translated in all 9 locales (terminology in §2 "Other Models feature"). There are no
> remaining `[TODO: Translate]` placeholders in any locale.
>
> **Status (2026-09, revision):** `other.disabled.description`, `banners.otherModels.content` and
> `settings.folderSettings.enableOtherModelsHelp` were refreshed in `en.json` to name all five
> sub_types (they had listed four, which read as "these are what enabling manages") and
> re-translated in all 9 locales in the same pass. `clip_vision` and `controlnet` are now both
> opt-in, so the first two describe **capability** and the third the **master switch**, not the
> default set — keep all three enumerating the full five (`VAE / upscaler / text encoder /
> CLIP vision / ControlNet` in `en`; locale slash-list casing follows each file's existing
> `VAE / Upscaler / Text Encoder / …` style, de compounds as `CLIP-Vision- und ControlNet-Ordner`).
>
> **Status (2026-09, "no folders found" state):** the Other Models page gained an *enabled but
> nothing to scan* empty state with 6 new keys (`other.noPaths.*`); translated in all 9 locales
> in the same pass. The `folder_paths` JSON snippet shown in that state lives in
> `templates/other.html`, **not** in the locale files, so it is never translated — only the
> surrounding prose is. Terminology added in §2.
>
> **Status (2026-09, model sources):** models can now be linked to ModelScope and TensorArt
> alongside Hugging Face, which added 15 keys (`modelCard.actions.viewOnSource`,
> `loras.contextMenu.linkModelSource`, `modals.linkModelSource.*`,
> `modals.model.versions.sourceGroupInfo`, `toast.contextMenu.enrichNeedsSource`,
> `toast.contextMenu.enrichUnsupportedSource`) and refreshed the two `enrichHfAgent` labels,
> which had hardcoded "HF" for a button that now also enriches ModelScope models. The
> `modals.linkModelSource.urlPlaceholder` value stays byte-identical to `en.json` (it is a URL,
> the §6 exception). Terminology in §2, "Model source feature".
>
> **Status (2026-09, folder sidebar):** the model-root sidebar gained on-disk folder management
> (create / rename / delete folders, show empty folders, tree vs list view) plus its `...`
> view-options menu, adding 35 `sidebar.*` keys. Those were the only `[TODO: Translate]`
> placeholders left behind by the feature series, and all 35 are now translated in all 9
> locales, so the "no remaining placeholders" claim above holds again. Terminology in §2,
> "Folder sidebar feature".
>
> **Status (2026-09, chip reordering):** model tags and trigger words now share one drag/`⠿`
> grip reorder affordance, which added the single `common.reorder.dragHandle` key (it lives
> under `common` because both editors render it). All 9 locales are translated (renderings in
> §2, "Chip reordering"). Reordering is pointer-only by design: an `Alt + Arrow` shortcut was
> prototyped and removed because it collided with the browser's Alt + Arrow handling and the
> modal's arrow-key navigation.

> **Status (2026-09, standalone no-paths guidance):** the standalone branch of the
> `other.noPaths` empty state now shows the real `settings.json` path plus an
> `other.noPaths.openSettingsFolder` button (each locale reuses its
> `settings.openSettingsFileLocation.label` rendering), and `descriptionStandalone` was
> reworded in `en.json` — from "none of the configured folders exist on disk" to "no
> other-model folders were found; add the folder keys you need to the `folder_paths`
> section" — and re-translated in all 9 locales. The `on disk` phrase now survives only in
> the ComfyUI variant (`descriptionComfyUI`).

> **Status (2026-09, settings Organization tab):** the settings modal split its overloaded
> Library tab, adding the single `settings.nav.organization` key (renderings in §2,
> "Settings Organization tab"). All 9 locales are translated, so the "no remaining
> placeholders" claim holds again.

> **Status (2026-09, filename templates):** the Filename Templates feature (per-model-type
> download filename templates + bulk "Apply to Library Now" rename, with an empty template
> restoring recorded original filenames) added 26 keys across `settings.filenameTemplates.*`,
> `loras.bulkOperations.filenameTemplateProgress.*`, `modals.filenameTemplateConfirm.*` and
> the `toast.loras.filenameTemplate*` / `toast.settings.filenameTemplates*` toasts. All 9
> locales are translated (terminology in §2, "Filename Templates feature").

> **Status (2026-09, folder delete verification):** the folder delete modal no longer trusts the
> sidebar's "empty folder" prediction — it dry-runs the delete against the backend and renders
> the answer, so a folder whose models are all *excluded* (invisible to the model lists, still
> real weight files on disk) is refused with an explanation instead of contradicting itself.
> That added 5 keys (`sidebar.deleteFolderModal.notEmptyMessageCount`,
> `.notEmptyMessageExcluded`, `.busyTitle`, `.checking`, `sidebar.deleteFolderResult.notEmptyWithCount`);
> all 9 locales are translated (terminology in §2, "Folder sidebar feature"), so the
> "no remaining placeholders" claim holds again.

> **Status (2026-09, sidecar storage):** optional centralized storage for `.metadata.json`
> sidecars and preview images added 23 keys — `settings.sections.sidecarStorage`,
> the 18 `settings.sidecarStorage.*` labels/help/status/confirm strings, and the 4
> `modals.sidecarMigrationConfirm.*` titles/button. The pull request merged them as
> `[TODO: Translate]` copies; all 9 locales are now translated (terminology in §2,
> "Sidecar storage feature"), so no placeholder remains and the "no remaining placeholders"
> claim holds again.

> **Status (2026-09, sidecar storage UX follow-up):** the migration UX follow-up added
> 7 `settings.sidecarStorage.open*`/path-display keys, `modals.sidecarMigrationConfirm.destination`,
> and the 13-key `modals.sidecarMigrationResult.*` summary block (which replaces
> `settings.sidecarStorage.migrateSuccess` — the result modal is now the success feedback,
> mirroring `modals.metadataFetchSummary.*`/`modals.downloadBatchSummary.*` stat-card and
> failure-table conventions; reuse each locale's existing renderings of those sibling keys).
> All 9 locales are translated in the same pass (terminology in §2, "Sidecar storage feature").

> **Status (2026-10, unknown base model routing):** the download-routing inversion added
> 4 keys (`settings.unknownBaseModelRouting.label`, `.help`, `.options.diffusionModel`,
> `.options.checkpoint`) — the option labels reuse each locale's existing
> `checkpoints.modelTypes.diffusion_model` / `.checkpoint` renderings. The same pass also
> translated the leftover `doctor.issues.sidecar_mirror_orphans.title` ("Centralized
> Sidecars", §2 "Sidecar storage feature" terminology). All 9 locales are translated,
> so the "no remaining placeholders" claim holds again. Terminology in §2, "Download
> routing feature".

> **Status (2026-10, routing-override follow-up):** the download modal's location step
> gained a manual "Destination type" toggle (Checkpoint | Diffusion Model) for when the
> auto routing misdetects, adding 2 keys (`modals.download.routingOverride.label`,
> `.tooltip`). The tooltip quotes each locale's `modals.download.useDefaultPath` label
> verbatim (switching turns it off for the session), using that locale's UI-label quoting
> style. All 9 locales are translated (terminology in §2, "Download routing feature"),
> so the "no remaining placeholders" claim holds again.

> **Status (2026-10, OpenModelDB):** the OpenModelDB metadata-provider toggle added 2 keys
> (`settings.metadataArchive.enableOpenmodeldbApi(Help)`); all 9 locales are translated
> (terminology in §2, "OpenModelDB feature"), so the "no remaining placeholders" claim
> holds again.

> **Status (2026-10, Civitai ids in model modal):** the model modal's hash footnote now
> shows the Civitai model id and version id (right-aligned, with copy buttons), adding
> 4 keys (`modals.model.metadata.civitaiModelId` / `.civitaiVersionId`,
> `modals.model.actions.copyCivitaiId` / `.civitaiIdCopied`). The same pass removed the
> search-options "hash" toggle (`header.search.filters.hash`) because hash/id search is
> now always on. All 9 locales are translated (terminology in §2, "Civitai ids feature"),
> so the "no remaining placeholders" claim holds again.

> **Status (2026-10, showcase layout option):** the model modal's example images became
> switchable between the on-demand gallery and the classic vertical list (issue #1136),
> adding 6 keys (`settings.layoutSettings.showcaseLayout`, `.showcaseLayoutHelp`,
> `.showcaseLayoutOptions.gallery` / `.vertical`, `modals.model.showcase.layoutGallery` /
> `.layoutList`). All 9 locales are translated (terminology in §2, "Showcase layout
> feature"), so the "no remaining placeholders" claim holds again.
> **Status (2026-10, Buzz download prices):** the paid/early-access obtainability feature added
> 13 keys — the two `globalContextMenu.checkModelUpdates.gateEvents.*` counts, five
> `modals.model.versions.badges.*` (sale, Blue Buzz, "free now" and its tooltip, and the early
> access end-date tooltip) and the six `settings.priceTracking.*` strings — plus the section
> header. All 13 are now translated in all 9 locales. **Buzz** and **Blue Buzz** stay as-is
> everywhere (CivitAI currency names, R3). Two source fixes came with the pass: the unused
> `settings.priceTracking.label` key was removed (no template renders it; the toggle uses
> `enabled`/`enabledHelp`) and `settings.sections.priceTracking` was reworded to
> "Buzz Download Prices" so the header matches what the feature does (prices are displayed;
> nothing is tracked for alerts). Register follows each file's existing norm: 你 (zh-CN),
> 您 (zh-TW), Sie (de), tú (es), вы (ru). No remaining `[TODO: Translate]` placeholders.

> **Status (2026-10, scoped scan):** the Refresh dropdown gained a per-root scope section
> (`loras.controls.refresh.scopeSection` / `.rootOffline` / `.rootModels`) and the scan result
> toasts (`toast.api.refreshCompleteScoped`, `.refreshKeptUnreachable`, `.scanRootUnreachable`),
> 6 keys in total, translated in all 9 locales in the same pass (renderings in §2, "Scoped scan
> and root availability"). The sidebar's folder-level follow-up added 2 more
> (`sidebar.scanFolder`, `sidebar.scanFolderResult.missing`), translated in a second pass, so the
> "no remaining placeholders" claim holds again.

> **Status (2026-10, recipes folder protection):** the recipes storage directory (the first
> lora root's `recipes/` by default) is now excluded from the folder sidebar and refused by the
> folder delete/rename endpoints, adding 3 keys (`sidebar.deleteFolderModal.protectedTitle` /
> `.protectedMessage`, `sidebar.folderRoot.protectedStatus`). All 9 locales are translated
> (terminology in §2, "Folder sidebar feature" — the `recipe library` row), so the "no
> remaining placeholders" claim holds again.

> **Status (2026-10, reconcile walk progress):** a regular Refresh now reports the reconcile
> walk per model root (which roots are being checked, how many model files have been seen, and
> an ETA) and splits the progress bar into walk (0-50 %) and new-file (50-99 %) phases, which
> added the single `common.scanProgress.walkFiles` fragment. All 9 locales are translated
> (renderings in §2, "Scan progress (walk phase)"), so the "no remaining placeholders" claim
> holds again. The same pass scoped the client-side ETA to the current stage in
> `static/js/api/baseModelApi.js`; no other locale string changed.

> **Status (2026-10, multi-root folder resolution):** the folder sidebar used to turn a tree
> node into a path by prefixing the *default* model root, so a folder living under another root
> failed to delete ("Folder no longer exists") and a same-named folder in another root could be
> the one that got hit. Folder operations now resolve a node through the backend
> (`GET /api/lm/{prefix}/resolve-folder`) and act on the directories that really exist. When
> several roots hold the folder, the delete modal lists **one checkbox row per copy** — each row
> carries its own guard verdict, every deletable copy is ticked by default, and a copy that
> still holds models (or is a symbolic link) is unticked, disabled and explained instead of
> silently dropped. Deleting a subset leaves the node in the sidebar, because the folder list is
> a union over the model roots; `deleteFolderModal.keptNote` warns about that before the click.
> The scanner bookkeeping is root-aware for the same reason: deleting one copy no longer hides
> the node until the next scan, and no longer purges the model cards of its same-named twin in
> another root (rename keeps the twin's records untouched too). That added 26 keys —
> `sidebar.deleteFolderModal.{missingTitle,missingMessage,symlinkTitle,symlinkMessage,confirmMulti,deleting,keptNote}`,
> `sidebar.deleteFolderResult.{missing,symlink,successMulti,partial}`,
> `sidebar.renameFolderResult.{missing,symlink}`, the 12 `sidebar.folderRoot.*`
> chooser/status strings and `sidebar.folderResult.unresolved` — all translated in all 9
> locales (terminology below). The `en.json` wording was normalized to the established **model
> root** noun while translating (`library root` → `model root`, R5); the count-bearing
> `successMulti` uses the singular `success` key when only one copy was removed.

> **Status (2026-10, model-modal sidecar location):** the model modal's Location row gained
> an inline "open metadata location" icon button (rendered only in centralized sidecar
> storage mode), adding 5 keys (`modals.model.actions.openSidecarLocation` and the 4
> `modals.model.openSidecarLocation.*` toasts). The renderings mirror each locale's sibling
> `openFileLocation` block verbatim with the §5 "metadata" noun swapped in, so no new
> terminology was introduced. All 9 locales are translated, so the "no remaining
> placeholders" claim holds again.

> **Status (2026-10, download root rules):** the Download Root Rules editor (Settings →
> Organization, per model type) routes downloads to a non-default root by base model or tag
> match, and the download modal names the rule that matched. That added 26 keys —
> `settings.downloadRootRules.*` (24) and `modals.download.routedByRule.baseModel` /
> `.tag` — translated in all 9 locales (terminology in §2, "Download root rules
> feature"). One source fix came with the pass: `summary.selectBaseModels` /
> `summary.enterTags` used U+2026 `…`, which violates R7, so `en.json` now uses ASCII
> `...` (the JS fallback strings in `SettingsManager.js` moved with it). The `…` in
> `truncateMiddlePath` stays — it is a code-level path-elision character, not a locale
> string. No remaining `[TODO: Translate]` placeholders.

> **Status (2026-10, filter count tooltips):** the counted chips of the filter panel, the
> All Types dropdown options and the Refresh scope rows gained an **always-on** hover string
> carrying the full name plus the exact count (`{name} — {count} models`, and
> `recipes.filter.countTitle` on the Recipes page, whose chips count recipes). The hover text
> is deliberately not tied to whether the on-screen number was abbreviated — an affordance
> that exists only above a threshold is undiscoverable, and the name is what CSS ellipsizes on
> a narrow chip. The abbreviation itself starts at 10,000 and is used **only where the
> locale's `Intl` compact form is a real unit and narrower than the plain number**: German has
> no compact unit below a million, so it keeps `18.475` rather than the rounded `18.500`, and
> Russian keeps `18 475` rather than the wider `18,5 тыс.` (rule and rationale in
> `static/js/utils/formatters.js`). The same pass translated the 4 leftover
> `sidebar.deleteFolder*` placeholders (folder missing on disk → remove from list), so no
> `[TODO: Translate]` remains in any locale.

> **Status (2026-10, first-run welcome page and fetch status):** the first launch is gated
> behind a welcome page (`firstRun.*`), which shipped together with the initialization failure
> state, the bulk-fetch rate-limit copy, the "fetch metadata" post-scan banner, two download
> link errors and two duplicate-delete follow-ups — 36 keys left behind as
> `[TODO: Translate]`. All 36 are now translated in all 9 locales (renderings in §2, "First-run
> welcome page and fetch-status copy"). The same pass also re-translated
> `toast.contextMenu.linkHfSuccess`, whose English text had changed without being re-queued
> (the toast now says "model source" instead of "HuggingFace", commit `5ab0e88ab`). No
> `[TODO: Translate]` placeholder remains.

> **Status (2026-10, workflow management):** the Workflows page (`workflows.*`) manages the
> ComfyUI workflow JSON files in their own library folders and shipped with the settings toggle
> and folder list (`settings.folderSettings.enableWorkflows*` / `.workflowFolders*`), the folder
> key label, the two folder-list nav paths and the initialization progress text — 41 keys
> `[TODO: Translate]` in all 9 locales, now translated (terminology in §2, "Workflows feature").
> `Workflow` reuses the term already fixed in §5 per locale: Latin in fr/de/es/ru/he (so
> `header.navigation.workflows` and `workflows.title` stay `Workflows` there), 工作流 in
> zh-CN/zh-TW, ワークフロー in ja, 워크플로 in ko. The three `workflows.noPaths.open*` buttons are
> byte-identical to `other.noPaths.open*` (same actions), and the nav-path hints reuse
> `other.disabled.hint`'s "Settings > Library" / `other.noPaths.descriptionStandalone`'s
> "Settings → Model Paths" renderings. No `[TODO: Translate]` placeholder remains.
>
> **Status (2026-10, single workflow folder):** the library is now a single folder
> (`settings.folderSettings.workflowFolder*`, backed by `workflow_path`). The renamed label/help
> and placeholder keys plus `enableWorkflowsHelp` and the `workflows.noPaths.*` copy were
> re-queued as `[TODO: Translate]` in all 9 locales and are now translated, so no
> `[TODO: Translate]` placeholder remains. The `workflows.noPaths` split
> (`descriptionStandalone` / `descriptionComfyUI` / `hintStandalone` / `hintComfyUI`) was
> collapsed into `description` + `hint`: the folder is edited in Settings → Library in both
> modes, so the manual settings.json guidance and the standalone `openSettingsFolder` fallback
> were dropped.

> **Status (2026-10, workflow card actions):** workflow cards, dialogs and toasts stopped
> borrowing the model copy. The card menu now names the workflow
> (`workflows.contextMenu.{copyFilename,moveWorkflow,deleteWorkflow}`), the info-box label
> (`workflows.itemLabel`), and the delete / move / bulk-delete dialogs have their own
> `workflows.modals.*` strings; relinking reports `workflows.relink.*` and failed moves use
> `workflows.modals.move.failed` instead of "Failed to move model(s)". The **Exclude Workflow**
> action was removed — workflows, like recipes, have no exclusion concept (the entry is also
> hidden from the global context menu and the excluded-view banner) — so there is no
> `workflows.*.exclude*` copy to translate. All 9 locales are translated (renderings in §2,
> "Workflows feature"), so no `[TODO: Translate]` placeholder remains.

> **Status (2026-10, page-aware nouns and recipes-page copy):** the pages stopped sharing the
> model library's plural nouns. The header filter panel is now titled per page
> (`recipes.filter.title`, `workflows.filter.title`), bulk "nothing selected" guards use
> `recipes.bulk.noSelection` / `workflows.bulk.noSelection`, and failed moves are reported with
> `recipes.move.failed` / `workflows.modals.move.failed`. The Recipes page also gained the
> workflow pass's treatment: the card tooltips and the delete dialog now go through i18n
> (`recipes.actions.sendRecipeModes`, `.shareRecipe`, `recipes.deleteModal.message` / `.note` /
> `.deleting`, reusing `loras.contextMenu.deleteRecipe`, `modelCard.nsfw.*` and the
> `common.actions.*` buttons), and the Workflows page got a bulk-action config so the model-only
> bulk entries stay hidden. All 9 locales are translated, so no `[TODO: Translate]` remains.

> **Status (2026-11, directory picker folder creation):** the settings folder picker gained a
> "New Folder" action (a footer button plus an inline name row) backed by
> `POST /api/lm/create-directory`, adding the 9 `settings.directoryPicker.*` creation keys.
> All 9 locales are translated in the same pass, reusing the sidebar's folder vocabulary
> (renderings in §2, "Settings directory picker (folder creation)"), so the
> "no remaining placeholders" claim holds again.

> **Status (2026-11, card preview cycling):** cards with a static preview now crossfade
> through the model's example images after a hover dwell, adding the
> `settings.sections.cardPreview` / `settings.cardPreview.*` keys (toggle, interval select and
> four interval options) — 9 keys `[TODO: Translate]` in all 9 locales, now translated
> (renderings in §2, "Card preview feature"). "Cycle" here is the automatic image rotation
> (轮播 / 輪播 in zh), distinct from the manual media switch; the options keep each locale's
> unit notation ("2 s" in the Latin locales, 2 секунды ru, 2 שניות he, 2秒 ja, 2초 ko,
> 2 秒 zh). No `[TODO: Translate]` placeholder remains.
>
> **Status (2026-11, card preview cycling, interval revision):** the interval options were
> revised to Fast (1.5s) / Normal (2s, new default) / Relaxed (3s) and the 8s Slow option
> was dropped. The three `cycleIntervalOptions.*` keys were re-queued as
> `[TODO: Translate]` in all 9 locales (their translations described the old values) and
> are now translated, keeping each locale's pace words and unit notation; 1.5 uses the
> locale's decimal separator (1,5 in de/es/fr/ru, 1.5 elsewhere).
>
> **Status (2026-11, card preview cycling, interval slider):** the interval select was
> replaced by a range slider (0.5–3s, 0.5s steps). Its value label is formatted with
> `Intl.NumberFormat` (`style: "unit", unit: "second", unitDisplay: "narrow"`), so each
> locale keeps its own unit notation automatically and the whole `cycleIntervalOptions.*`
> group was deleted from `en.json` and all 9 locales — there are no replacement keys to
> translate.
>
> **Status (2026-11, card preview cycling, hover-zone revision):** cycling now arms only
> from the bare preview area — hovering the card header or footer never starts it — and
> the activation delay dropped from 1.5s to 0.8s. `settings.cardPreview.cycleOnHoverHelp`
> was reworded accordingly, re-queued as `[TODO: Translate]` in all 9 locales and is now
> translated. No `[TODO: Translate]` placeholder remains.
>
> **Status (2026-11, ComfyUI node settings navigation):** the settings modal gained a
> ComfyUI-only nav tab linking into ComfyUI's own settings (commits `d81218f3`,
> `79470bd8`), adding the 7 `settings.comfyuiNodes.*` / `settings.nav.comfyuiNodes` keys.
> **ComfyUI** stays Latin everywhere (R3); "Settings" reuses each locale's
> `common.actions.settings` noun (设置 / 設定 / 設定 / 설정 / Paramètres / Einstellungen /
> Configuración / Настройки / הגדרות) and "Node" the established node-selector rendering
> (节点 / 節點 / ノード / 노드 / nœud / Knoten / nodo / узел / צומת). All 9 locales are
> translated, so no `[TODO: Translate]` placeholder remains.

> **Status (2026-11, unsorted fallback folder):** the Priority Tags panel gained a
> default-off toggle plus a folder-name field (`settings.priorityTags.unsortedFallback.*`,
> 5 keys) that files models matching no priority tag under one folder instead of a folder
> built from `{first_tag}`. The English copy was reworded in the same pass: the label no
> longer hardcodes "Unsorted" (the folder name is configurable) and the
> "canonical" / "usable tags" jargon was dropped. All 9 locales are translated
> (terminology in §2, "Unsorted fallback folder feature"), so no
> `[TODO: Translate]` placeholder remains.

> **Status (2026-11, scoped filename template apply):** the Filename Templates
> feature can now be applied to a bulk selection or to a sidebar folder (recursively),
> after a backend dry run reports the real counts; the bulk menu label, the folder
> context-menu entry and the confirm dialog added 18 keys across
> `loras.bulkOperations.applyFilenameTemplate` / `.filenameTemplateScope.*`,
> `modals.filenameTemplateConfirm.*`, `sidebar.applyFilenameTemplate` /
> `.applyFilenameTemplateResult.*` and `toast.loras.filenameTemplateScopedSuccess` /
> `.filenameTemplateNothingToRename`. All 9 locales are translated (renderings in §2,
> "Filename Templates feature"), so no placeholder remains from this feature.

> **Status (2026-11, auto-organize preview):** the bulk auto-organize flow gained a dry-run
> preview dialog (`modals.autoOrganizePreview.*`, 44 keys: the scope line, three stat cards,
> the Moves / Skipped / Issues tabs with search and pagination, the organization-rule line,
> and the ten skip-reason chips). It shipped as `[TODO: Translate]` in all 9 locales and is
> now translated in the same pass (renderings in §2, "Auto-organize preview feature"). Two
> source strings were fixed while translating: `loadingTitle` and `searchPlaceholder` used
> U+2026 `…`, which violates R7, so `en.json` now uses ASCII `...` (the call-site fallbacks in
> `AutoOrganizePreviewModal.js` moved with it). No `[TODO: Translate]` placeholder remains.

> **Status (2026-11, wildcards feature):** the Wildcards page — the managed library folder,
> per-resource activation settings (namespace prefix + key aliases), bulk activate/deactivate, the
> disabled and no-folder empty states, and the wildcard section on the model card — added 93 keys:
> `header.navigation.wildcards`, the 5 `settings.folderSettings.*Wildcard*` entries and the whole
> `wildcards.*` namespace. They shipped as `[TODO: Translate]`; all 93 are now translated in all 9
> locales (renderings in §2, "Wildcards feature"), so no placeholder remains. A follow-up pass
> removed the 25 strings the card-grid redesign had orphaned (§2, "Wildcards feature"), leaving 68
> of them in `en.json`. Two source fixes came with the translation pass:
> `wildcards.actions.activateWithOptions` used U+2026 `…` in `en.json` and in the
> `WildcardContextMenu.js` fallback (R7) — both are ASCII `...` now. Also note that the
> `[TODO: Translate]` copy of `settings.folderSettings.enableWildcardsHelp` was **stale** (it still
> described the toggle as "manage Civitai and local wildcard resources and choose which resources
> are active" while `en.json` now says the folder is not scanned and the page stays disabled), so
> the translations follow the current source: `sync_translation_keys.py` only inserts missing keys,
> it never refreshes the English text of a placeholder that already exists.

> **Status (2026-11, duplicate keeper controls):** the duplicates manager gained a per-card
> keeper button, a single undoable batch for the selection, a toolbar exit action and a guard
> that asks for explicit acknowledgement when the selection would empty whole groups. That added
> 10 keys — `duplicates.deleting` / `.keepThis` / `.noGroups` / `.exitDuplicates` and the five
> `modals.deleteDuplicates.*` strings — while `duplicates.keepLatest` moved up from
> `recipes.duplicates` (the banner is shared) and the model- and recipe-specific duplicate delete
> dialogs were replaced by the single `deleteDuplicates` one. All 9 locales are translated
> (renderings in §2, "Duplicates manager (keeper controls and deletion safeguards)"), so no
> `[TODO: Translate]` placeholder remains.

> **Status (2026-11, precision override):** model precision (the quantization level a card
> shows, e.g. FP8 / Q4_K_M) can now be set by hand and survives relinks and rescans: the footer
> quant badge and the context menu's Edit Precision entry open one editor popover, whose Auto
> path clears the manual value. That added 9 keys — `modelCard.footer.quantManual` /
> `.quantResetAuto`, `loras.contextMenu.editPrecision`, `modals.model.actions.editPrecision`,
> `modals.model.metadata.precision` / `.precisionAuto` / `.precisionManualHint`, and
> `toast.models.precisionUpdated` / `.precisionUpdateFailed`. All 9 locales are translated
> (renderings in §2, "Precision override feature"), so no `[TODO: Translate]` placeholder
> remains; the older setting `settings.layoutSettings.showQuantizationOnCard` keeps its
> Quantization wording in the source.

> **Status (2026-12, model sampling presets):** the model modal's sampling preset section
> (`modals.model.samplingPresets.*`, 25 keys) shows a recommended preset inferred from the
> sampling metadata embedded in the model's example images, or a custom one the user edits and
> saves into the model's `.metadata.json`; either can be pushed into a ComfyUI workflow. It
> shipped as `[TODO: Translate]` in all 9 locales and is now translated in the same pass
> (terminology in §2, "Model sampling presets feature"). Two source fixes came with the pass:
> `saving` and `modals.model.metadata.baseModelSearchPlaceholder` used U+2026 `…`, which violates
> R7, so `en.json` now uses ASCII `...` (the `SamplingPresetSection.js` / `BaseModelPicker.js`
> fallbacks moved with them; the nine locales already used `...` for the search placeholder).
> No `[TODO: Translate]` placeholder remains.

> **Status (2026-12, sampling preset overrides):** the recommended preset became editable per
> field and the ComfyUI node learned to report substitutions, adding 7 web keys
> (`saveRecommended` / `savedRecommended` / `saveRecommendedFailed` / `restoreField` /
> `restoreFieldValue` / `restoreAll` / `editedFields`) and 12 node keys under
> `loraManager.samplingPreset` (`noCustomPreset` / `noRecommendedPreset` / `overrideFailed` /
> `overrideSaved` / `restoreButton` / `restoreFailed` / `restored` / `restoring` /
> `samplerSubstituted` / `schedulerSubstituted` / `updateFailed` / `updated`). All are
> translated in the same pass: 9 locales for the web UI, 8 for the ComfyUI catalog (no `he`
> there). `restoreFieldValue` keeps `{value}` as the inferred value and `editedFields` keeps
> `{count}`; the node's substituted-value strings keep `{value}` (recommended name) and
> `{replacement}` (installed name), and those two names are never translated. No
> `[TODO: Translate]` placeholder remains.

> **Status (2026-12, verify-all duplicate hashes):** the duplicates banner gained a
> **Verify All Hashes** action that runs the existing per-group verification over every
> unverified group, so 8 keys were added — `duplicates.verifyAll` / `.verifyAllTooltip` /
> `.verifyingAll` and the five `toast.models.verificationAll*` toasts — and translated in all
> 9 locales in the same pass (renderings in §2, "Duplicates manager"). No
> `[TODO: Translate]` placeholder remains.

> **Status (2026-12, license permission filters):** the filter panel's License section gained
> a collapsible "More Permissions" group for four fine-grained CivitAI permissions, adding 9
> keys (`header.filter.morePermissions`, `.sellModel`, `.sellModelTooltip`,
> `.generationServices`, `.generationServicesTooltip`, `.createMerges`,
> `.createMergesTooltip`, `.mergeRelicense`, `.mergeRelicenseTooltip`). Renderings reuse each
> locale's existing `modals.model.license.*` vocabulary: Verkauf / vente / venta / продажа /
> 販売 / 판매 / 出售 / מכירה for selling, Generierungsdienste / services de génération /
> servicios de generación / сервисы генерации / 生成サービス / 생성 서비스 / 生成服务 /
> שירותי יצירה for generation services, Zusammenführungen / fusions / fusiones /
> объединения / マージ / 병합 / 合并 / מיזוגים for merges, and Berechtigungen / autorisations /
> permisos / права / 権限 / 권한 / 权限 · 授權 / הרשאות for permissions. All 9 locales are
> translated, so no `[TODO: Translate]` placeholder remains.

> **Status (2026-12, trigger-word glosses):** the ComfyUI tag widget gained inline "meanings" —
> short read-only translations of trigger words, fetched from Google Translate only while the
> user shows them. This is the **ComfyUI catalog only** (`locales/<lang>/main.json`, the eight
> locales described in `docs/comfyui-i18n.md`); the flat web-UI files are untouched. The feature
> shipped 12 `loraManager.tagsWidget.*` keys (`glossClose`, `glossLoading`, `glossSameText`,
> `glossShortUnavailable`, `glossSource`, `glossUnknown`, `glossUnavailable`,
> `glossUnavailableCount`, `hideGloss`, `showGloss`, `viewGloss`, `retryGloss`) and the pass also
> filled two holes it left in the host-read layer: the settings dialog entry
> `loramanager_trigger_gloss_target_language` (name, tooltip, 14 language-option labels) and the
> `settingsCategories."Trigger Gloss"` group heading had not been added to any catalog. Renderings
> in §2, "Trigger-word glosses". `glossUnavailableCount` had been inserted after `glossUnknown`,
> which made `locales/en/main.json` stale for `sync_comfyui_locale_keys.py`; the key is back in
> canonical (sorted) order. No `[TODO: Translate]` placeholder remains in the ComfyUI tree, and
> `he`/`ar` need no entry because they have no ComfyUI catalogs.

> **Status (2026-12, trigger-word gloss provider errors):** the gloss provider selector added
> four error strings (`glossLlmNotConfigured`, `glossLlmUnavailable`,
> `glossProviderUnavailable`, `glossRateLimited`) and the group editor added
> `groupActiveCount`; all five shipped as `[TODO: Translate]` in the eight ComfyUI catalogs
> and are now translated there, so the tree has no placeholder left (`he`/`ar` have no
> ComfyUI catalogs). The error copy names the web-UI setting the user has to open, so it
> reuses each locale's `settings.aiProvider.title` noun; `groupActiveCount` reuses each
> locale's `loraManager.widget.activeCountOn` rendering verbatim (same `{active}/{total}`
> fragment). Renderings in §2, "Trigger-word glosses". No `en` change, so
> `sync_comfyui_locale_keys.py` stays satisfied.

> **Status (2026-12, trigger gloss provider settings entry):** the gloss provider setting
> (`loramanager.trigger_gloss_provider`) never got a `settings.json` entry, so its name,
> tooltip and both option labels stayed English in every ComfyUI locale. The entry now ships
> in the eight ComfyUI settings catalogs: the name/tooltip reuse each locale's trigger-word
> and meaning nouns, and the labels are "Google Translate" (brand, Latin per R3) and that
> locale's AI Provider noun. Renderings in §2, "Trigger-word glosses". No `main.json` change,
> so `sync_comfyui_locale_keys.py` stays satisfied, and `--strict` finds no placeholder.

> **Status (2026-12, fetch summary cooldown copy):** the bulk metadata fetch summary gained two
> strings for the CivArchive-cooldown deferral: `modals.metadataFetchSummary.statNotProcessed`
> ("Not Processed") and `.providerCooldownNotice` ("Skipped {count} models because CivArchive is
> cooling down. They stay queued and will be retried on the next fetch."). Both are translated in
> the eight maintained non-English locales (de, es, fr, ja, ko, ru, zh-CN, zh-TW); `he`/`ar` keep
> their `[TODO: Translate]` placeholders. The notice reuses each locale's rate-limit rendering
> (速率限制 · 速率限制 · レート制限 · 속도 제한 · limite de débit · Ratenlimit · límite de
> solicitudes · лимит запросов) and its model count shape from `loras.controls.refresh.rootModels`;
> the fetch noun follows `loras.controls.fetch.title`.

> **Status (2026-12, checkpoint bulk move type hint):** the checkpoints page bulk move
> gained one string, `modals.moveModel.typeChangeHint` ("Models moved into this root are
> classified as {type}."), shown when the destination root type differs from a selected
> model's sub_type. It is translated in the eight maintained non-English locales (de, es,
> fr, ja, ko, ru, zh-CN, zh-TW); `he`/`ar` keep their `[TODO: Translate]` placeholders. The
> root noun follows each locale's move modal (`selectModelRoot`), the type label is
> interpolated via `checkpoints.modelTypes.*` (Checkpoint stays Latin per R3), and `{type}`
> is preserved verbatim: 移动到此根目录的模型会被归类为 {type}。 · 移動到此根目錄的模型會被歸類為 {type}。 ·
> このルートに移動されたモデルは {type} として分類されます。 · 이 루트로 이동된 모델은 {type} 유형으로 분류됩니다. ·
> Les modèles déplacés dans cette racine sont classés comme {type}. · In dieses Stammverzeichnis
> verschobene Modelle werden als {type} eingestuft. · Los modelos movidos a esta raíz se
> clasifican como {type}. · Модели, перемещённые в эту корневую папку, классифицируются как {type}.

> **Status (2026-12, ComfyUI hook stage schedules):** Create Hook LoRA's native stage-schedule
> editor added 38 keys across `stage.*` (20), `infoCard.stages.*` / `infoCard.tabStages` (9), and
> the `widget.*Stage*` / `widget.stages*` group (9) in the ComfyUI widget catalogs. All eight
> non-English catalogs (de, es, fr, ja, ko, ru, zh-CN, zh-TW) are translated. **Stage** is
> 阶段 · 階段 · ステージ · 스테이지 · étape · Stufe · etapa · этап; **stage schedule** is
> 阶段调度 · 階段排程 · ステージスケジュール · 스테이지 스케줄 · planification des étapes ·
> Stufenplan · programación de etapas · план этапов. The warning's "the Loader" uses each
> locale's existing LoRA node noun (LoRA 加载器 · LoRA 載入器 · LoRA ローダー · LoRA 불러오기 ·
> Chargeur LoRA · LoRA-Loader · Cargador de LoRA · Загрузчик LoRA). No `[TODO: Translate]`
> placeholder remains in these keys; unrelated pre-existing placeholders such as
> `widget.samplingProgress` are unchanged.

> **Status (2026-12, centralized library nouns):** the new UI's shared library frame
> replaced model-specific copy with noun-aware strings, adding 35 keys across
> `header.filter.titleNoun`, `webui.search.placeholderNoun`,
> `webui.recipes.{menu.viewDetails,bulkDeleteOne,bulkDeleteCount,bulkDeleteCta,bulkDoneSummary}`,
> `webui.library.{moveTitleManyItems,nouns.*,confirmDeleteNounTitle,confirmDeleteNounBody,confirmBulkDeleteNounTitle,confirmBulkDeleteNounBody,bulkDeleteNounLabel,bulkDoneNounSummary,movedNoun,deletedNounToast,copyEmbeddingSyntaxLabel}`
> and `webui.bulk.{tagDialogSummaryRecipes,tagDialogSummaryItems}`. All 35 are now translated
> in the 8 maintained locales (`zh-CN`, `zh-TW`, `ja`, `ko`, `fr`, `de`, `es`, `ru`); `he`/`ar`
> keep their permanent placeholders. The `nouns.singular` / `nouns.plural` tokens reuse each
> locale's established model-type nouns (CJK keeps `LoRA` / `Checkpoint` / `Embedding`
> invariant; `fr` keeps `Recipe` / `Recipes`), and the Russian templates avoid number-case
> adjacency with count labels. No `[TODO: Translate]` placeholder remains in the maintained
> locales.

> **Status (2026-12, task feedback no-op toast):** the new UI's metadata-fetch no-op toast
> `webui.fetchAll.allUpToDate` ("All metadata is already up to date") is translated in the
> eight maintained locales; `he`/`ar` keep their permanent `[TODO: Translate]` placeholders.
> No placeholder remains in the maintained locales.

---

## WebUI rewrite batch (completed 2026-12-27)

All **1,075** pending keys introduced for the new UI SPA (`webui.*` plus the
new `sidebar.*`, `header.*`, `modals.*`, `common.*`, `toast.*`, `uiHelpers.*` and
`settings.*` leaves; `webui.support.note` was already localized) were translated in the
8 maintained locales (`zh-CN`, `zh-TW`, `ja`, `ko`, `fr`, `de`, `es`, `ru` — 8,600
strings total) using the existing §2 term maps and each locale's established
terminology (`Recipe`, `Checkpoint`, `Embedding`, `Diffusion Model`, `trigger words`,
`base model`, `metadata`, `hash`, `bulk`, `duplicates`, etc.). The community-maintained
`he` / `ar` locales were intentionally skipped and keep their `[TODO: Translate]`
placeholders (which render English). New UI strings reuse existing terms; no extra §2
map was needed. Re-run `python scripts/sync_translation_keys.py` only to add
placeholders for genuinely new or reworded source strings, then translate them only
when the owner asks.
