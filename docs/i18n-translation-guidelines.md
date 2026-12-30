# i18n Translation Guidelines

This document is the canonical set of conventions for translating LoRA Manager UI strings.
It applies to **human translators and AI agents** alike. Read it before editing anything in
`locales/`.

Source of truth: `locales/en.json` (11 locales, 2676 leaf keys; all locales share the exact
same key structure).

Locales: `en`, `zh-CN`, `zh-TW`, `ja`, `ko`, `fr`, `de`, `es`, `ru`, `he` (RTL), `ar` (RTL).

**Community-maintained locales: `he` and `ar`.** This project does not translate them; their
existing translations are accepted as they are. New or reworded English strings stay
`[TODO: Translate] <English>` in those files (the sync script maintains them), and the marker is
stripped at load time — in the web UI (`static/js/i18n/todoPlaceholders.js`), in the server-rendered
templates (`py/services/server_i18n.py`) and in the ComfyUI widget layer (`web/comfyui/i18n.js`) —
so untranslated strings render in English instead of showing the placeholder. The list also lives
in `COMMUNITY_MAINTAINED_LOCALES` in `scripts/sync_translation_keys.py`; a locale must be added in
both places (and to the sync targets). Do not add Hebrew or Arabic renderings to the §2 term
tables, and never translate `he`/`ar` as part of a translation pass.

A community-maintained locale may keep a translation that no longer matches a reworded English
source: there is no review pass to catch it, and the accepted trade-off is an occasional
out-of-date label rather than blocking on a language the maintainers cannot read. The status
entries further down say "all locales" for the in-house set of the time they were written; they
predate this policy.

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

## 1. Hard rules (do not violate)

### R1 — Key structure is sacred
- Only `locales/en.json` may add/remove/rename keys. All other locales must keep the exact
  same nested key set. `tests/i18n/test_i18n.py` enforces this.
- When a new UI string is added to `en.json`, run
  `python scripts/sync_translation_keys.py` (adds the missing keys to all locales with
  `[TODO: Translate]` placeholder copies) — **then stop**. Do NOT translate proactively:
  placeholders are the expected end state during feature development, and translations are
  filled in only when the feature owner explicitly asks (workflow details in §7).
- Never reorder, re-indent, or reformat a locale file "for tidiness". The sync script
  preserves formatting; manual reformatting creates noisy diffs.

### R2 — Placeholders and HTML must be preserved verbatim
- `{name}`-style placeholders must appear in the translation exactly as in `en.json`.
  Do not invent placeholders the source string does not have — the caller may not pass them
  (example bug: `zh-CN recipes.controls.import.downloadLocationPreview` added `{path}`; the
  template renders this key with no parameters, so the literal text `{path}` shows in the UI).
- `{{...}}` in a locale value is an escaped literal brace — keep it identical.
- Keep embedded HTML tags (e.g. `<strong>...</strong>`, `<code>...</code>`) intact.
  You may move the tag around the sentence if the target language needs different word order.

### R3 — Never translate or transliterate these
- Model types: **LoRA, Checkpoint, Embedding, Diffusion Model**
- Products/brands: **LoRA Manager, ComfyUI, CivitAI, CivArchive, HuggingFace, Ko-fi**
- Ecosystem names: **LyCORIS, DoRA**, trigger-adjacent jargon **Prompt, Workflow**
  (these are used as-is in the target-language SD community; see §2 per-language policy)
- Theme names: **Nord, Midnight, Monokai, Dracula, Solarized**

### R4 — The "Recipe" convention (the most important domain term)
Product intent: a *Recipe* records a **LoRA combination + generation parameters**
(prompt, seed, sampler, …) that reproduces an image style. The metaphor is a **cooking
recipe** — "follow it and you get a similar dish". It is **not** a menu, not a dish list,
not a prescription.

Decision per language — translate only into a word whose everyday primary meaning is a
cooking recipe; where that word would mislead users, **keep the English "Recipe(s)"**:

| Locale | Use | Never use |
|---|---|---|
| fr | **Recipe / Recipes** (keep English) | recette(s) — cooking reading is secondary and it was explicitly judged misleading |
| zh-CN / zh-TW | 配方 | 食谱 (reads as "food cookbook") |
| ja | レシピ | — (leftover English "Recipe" in `initialization.recipes.title` / `toast.recipes.recipeSaved` → translate) |
| ko | 레시피 | — |
| de | Rezept / Rezepte | — (cooking meaning dominant; prescription reading acceptable) |
| es | receta / recetas | — (cooking meaning dominant) |
| ru | рецепт / рецепты | — (leftover English "Recipe" in `initialization.recipes.title` / `toast.recipes.recipeSaved` → translate) |
| he | מתכון / מתכונים | — (cooking meaning dominant) |

Whatever the choice, **one concept = one noun within a locale**. Currently violated in:
- `fr` — "Recipe" (~97 keys, incl. nav) mixed with "recette" (~58 keys)
- `zh-CN` / `zh-TW` — 配方 (126/122 keys) mixed with 食谱 / 食譜 (14/17 keys, all in the
  *rematch* flow: `globalContextMenu.rematchRecipes.*`, `toast.recipes.rematch*`)
- `de` — "Rezept" (136 keys) mixed with leftover English "Recipe" (5 keys)
- `ja` / `ru` — leftover English "Recipe" in `initialization.recipes.title` ("Recipe Manager
  zu initialisieren" / «Инициализация Recipe Manager») and `toast.recipes.recipeSaved`

### R5 — One term, one rendering (within each locale)
Same source word must not be translated several ways in one file. Known offender areas
(see §5 for the full fix list): recipe, Checkpoint, Embedding, prompt, base model, preset,
workflow, hash, metadata, tags, bulk. Every locale currently mixes variants of at least one
of these — pick the preferred form in the §2 tables and normalize.

### R6 — Register consistency
- `zh-CN` / `zh-TW`: pick 你 or 您 once. Do not mix (zh-CN has 44×你 + 5×您; zh-TW has
  27×您 + 18×你).
- `de`: pick "du" or "Sie" once (currently 143×Sie + ~7×du).
- `es`: pick "tú" or "usted" once.

### R7 — Punctuation per script
- Full-width punctuation `：（）` is correct **only in CJK locales** (zh-CN, zh-TW, ja, ko).
- Latin/Cyrillic/Hebrew locales must use ASCII `: ()` — full-width colons leaked in there
  are machine-translation artifacts. Known: `fr toast.recipes.createError/createFailed`,
  `es toast.recipes.createError/createFailed` (e.g. "…de la receta：" should be "…de la receta:").
- `fr` apostrophes must be U+2019 `'` / ASCII `'`, never a straight double quote:
  `fr header.filter.allowSellingGeneratedContentTooltip` currently reads
  `vendre d"images` → fix to `d'images`. Do not mix `'` and `'` in one file (fr has 299 vs 15).
- Ellipsis: use ASCII `...` (project style). Don't introduce `…`.
- Keep the sentence-ending period/omission consistent with the source string where the
  language allows it.
- `he` is RTL: mix of Hebrew and Latin scripts is normal; keep Latin term ordering natural.

### R8 — No untranslated English leftovers
Full sentences left byte-identical to `en.json` are bugs (brand names and URL placeholders
are the exception). Every locale has them; see §6 for the per-locale checklist.
`[TODO: Translate]` placeholders are the sanctioned intermediate state during feature
development (see §7) — do not "fix" them unless the feature owner asked for translations.

### R9 — Mirror the source even when the source is wrong
If `en.json` itself contains an inconsistency (e.g. the `Civitai` vs `CivitAI` casing split,
or the `CivitArchive` typo in `modals.relinkCivitai.helpText.format4`), translate/transcribe
it as-is in your locale and instead **fix the source** in `en.json` (then propagate by
re-syncing and re-translating affected keys). Do not silently diverge in one locale only.

---

## 2. Per-language term maps

Preferred rendering per term. "Fix" means the locale currently contains the wrong variant
and must be normalized. `en` = keep the English word as-is.

### fr

| Term | Use | Fix |
|---|---|---|
| recipe | Recipe(s) | Replace all "recette(s)" (58 keys, e.g. `recipes.actions.deleteRecipeWithShortcut`, `toast.recipes.rematchComplete`) with "Recipe(s)" |
| Checkpoint | Checkpoint | `statistics.modelTypes.checkpoint` = "Point de contrôle" → "Checkpoint" |
| trigger words | mot(s)-clé(s) | unify: `modals.model.triggerWords.editWord` uses "mot déclencheur" — pick one |
| prompt / negative prompt | Prompt / prompt négatif | — |
| base model | modèle(s) de base | — |
| preset | préréglage | unify: `modals.model.usageTips.addPresetParameter` "prédéfini", `toast.presets.restored` "par défaut" |
| hash | hash | `conflictConfirm.message` "hachage" → "hash" |
| tags | tags | `settings.sections.priorityTags` "Étiquettes" → "Tags" |
| metadata | métadonnées | `loras.controls.refresh.fullTooltip` keeps English "metadata" |
| duplicates | doublon(s) | unify with "dupliqué(e)s" |
| bulk | groupé(e) | unify with "par lot / mode lot" variants |

### de

| Term | Use | Fix |
|---|---|---|
| recipe | Rezept/Rezepte | leftover English "Recipe" keys → Rezept (e.g. `toast.recipes.recipeSaved`) |
| base model | pick Basis-Modell or Basismodell | currently 27× hyphenated vs 15× closed |
| metadata | Metadaten | 4 keys use "Modelldaten" (`onboarding.steps.fetch.title/content`) → Metadaten |
| bulk | pick Massen- or Sammelmodus | `loras.controls.bulk.action` = "Massen" reads as "crowds" — use "Massenbearbeitung"/"Mehrfachauswahl" |
| register | Sie (formal) | 7 keys use "du/dein" (`settings.backup.managementHelp`, `modals.checkUpdates.message/tip`, `doctor.footer`, …) |

### es

| Term | Use | Fix |
|---|---|---|
| recipe | receta(s) | — |
| Checkpoint | Checkpoint | 5 statistics keys "Punto(s) de control" → "Checkpoints" (`statistics.metrics.checkpoints`, `statistics.insights.unusedCheckpoints.*`, `statistics.modelTypes.checkpoint`) |
| trigger words | palabra(s) de activación | 2 keys already use it; ~15 keys "palabra(s) clave" (reads as search keyword) → unify |
| base model | modelo base | — |
| preset | preajuste | 3 keys keep English "preset", 1 "preestablecido" → preajuste |
| workflow | pick flujo de trabajo or workflow | currently 21× "flujo de trabajo" vs 10× "workflow" |
| bulk | masivo / por lotes | unify; "Batch Import" → traducción |
| tags | etiquetas | — |

### ru

| Term | Use | Fix |
|---|---|---|
| recipe | рецепт(ы) | English leftovers: `initialization.recipes.title`, `recipes.batchImport.*`, `toast.recipes.recipeSaved` → translate |
| Checkpoint | Checkpoint (recommended) | 3 variants today: "Checkpoint" (17 keys), «Чекпойнт», «Контрольная точка» (statistics, 6 keys) — statistics MUST drop «Контрольная точка» |
| Embedding | Embedding | «Эмбеддинг» variant exists in `settings.priorityTags.modelTypes.embedding` — unify |
| prompt | промпт | 8 keys use «запрос» (reads as "database/HTTP request") → «промпт» |
| base model | базовая модель | — |
| preset | пресет | `header.theme.presets` "Предустановки" → пресеты |
| workflow | Workflow (recommended) | «рабочий процесс» used in 4 keys — unify |
| hash | pick хеш or хэш | both spellings co-occur |
| tag(s) | тег(и) | — |
| typos | — | `settings.misc.loraSyntaxFormatHelp`: «безпотерьного» → «беспотерьного» |

### he

| Term | Use | Fix |
|---|---|---|
| recipe | מתכון / מתכונים | — |
| Checkpoint | Checkpoint | 5 statistics keys «נקודת/נקודות ביקורת» (road/security checkpoint) → "Checkpoint(s)" (`statistics.metrics.checkpoints`, `statistics.modelTypes.checkpoint`, `statistics.insights.unusedCheckpoints.*`) |
| Embedding | Embedding | `statistics` keys use הטמעות → Embedding |
| prompt | pick הנחיה or פרומפט | 9 keys הנחיה vs 3 פרומפט — unify (recommend פרומפט, SD-community loanword) |
| preset | קביעה מראש | `header.filter.presetOverwriteConfirm` uses פריסט → unify |
| hash | pick one of האש / גיבוב / hash | 3 variants co-occur — unify (recommend hash or גיבוב) |
| metadata | pick מטא-דאטה or מטא-נתונים | 38 vs 17 keys — unify |
| model | מודל | 13 keys use דגם/דגמים — unify |
| bulk | pick one of 5 variants | 5 different renderings ("כמות גדולה", "המוני", "קבוצתי", "אצווה", …) — unify; `loras.controls.bulk.action` "כמות גדולה" reads as "large quantity" |

### ja

| Term | Use | Fix |
|---|---|---|
| recipe | レシピ | `initialization.recipes.title` keeps English "Recipe Manager" — translate to レシピマネージャー |
| Checkpoint | Checkpoint or チェックポイント (pick one) | 3 variants: Checkpoint (~14), checkpoint lowercase (4), チェックポイント (4, e.g. `settings.priorityTags.modelTypes.checkpoint`) |
| Embedding | Embedding | 4 keys lowercase "embedding" mid-sentence |
| bulk | 一括 | `modals.checkUpdates.tip` "バルクモード" → 一括モード |
| recipe counter | 件 or 個 | `globalContextMenu.rematchRecipes.success` uses 件, `.cancelled` uses 個 — unify |

### ko

| Term | Use | Fix |
|---|---|---|
| recipe | 레시피 | — |
| Checkpoint | Checkpoint (recommended) | 4 keys transliterate 체크포인트 (`settings.priorityTags.modelTypes.checkpoint`, `toast.recipes.missingCheckpointPath/missingCheckpointInfo/downloadCheckpointFailed`) |
| Embedding | Embedding | 3 keys 임베딩 (`settings.priorityTags.modelTypes.embedding`, `uiHelpers.nodeSelector.embedding`) |
| base model | 베이스 모델 | 6 keys «기본 모델» read as "default model" → 베이스 모델 (`settings.downloadSkipBaseModels.*`, `toast.loras.downloadSkippedByBaseModel`) |
| workflow | pick 워크플로 or 워크플로우 | 26 vs 6 keys — unify |
| bulk | 일괄 | `modals.checkUpdates.tip` "벌크 모드" → 일괄 모드 |
| tag logic | — | `header.filter.tagLogicAny` = "모든 태그 일치 (OR)" is **inverted** (should be "하나 이상의 태그 일치") and identical to `tagLogicAll` |
| particle | — | `modelCard.sendToWorkflow.checkpointNotImplemented`: "Checkpoint을" → "Checkpoint를" |

### zh-CN / zh-TW

| Term | zh-CN | zh-TW |
|---|---|---|
| recipe | 配方 (fix 食谱 → 配方, 14 keys in rematch flow) | 配方 (fix 食譜 → 配方, 17 keys in rematch flow) |
| Checkpoint | Checkpoint (fix 检查点 → Checkpoint, 5 keys: `toast.recipes.missingCheckpointPath/missingCheckpointInfo/downloadCheckpointFailed`, `modelCard.actions.checkpointNameCopied`, `modelCard.sendToWorkflow.checkpointNotImplemented`) | Checkpoint (fix 檢查點 → Checkpoint, 4 keys: `modelCard.actions.copyCheckpointName`, `toast.recipes.missing*`×2, `toast.recipes.downloadCheckpointFailed`) |
| base model | 基础模型 (fix 基模型 → 基础模型, 3 keys in `modals.model.versions.filters.*`) | 基礎模型 ✓ consistent |
| prompt | 提示词 ✓ | 提示詞 ✓ |
| preset | 预设 ✓ | 預設 ✓ |
| workflow | 工作流 ✓ | 工作流 ✓ |
| trigger words | 触发词 ✓ | 觸發詞 ✓ |
| hash | 哈希 (哈希值 variant OK) | 雜湊 ✓ |
| register | 你 (fix 5×您 → 你) | 您 (fix 18×你 → 您) |

### Theme accent color (custom accent feature)

Accent color is a New UI theme term (distinct from `header.theme.presets`,
which keeps each locale's established theme-preset noun). Reuse these renderings in
all accent-related labels, hints and accessible names; `he` / `ar` are omitted per
the community-maintained policy.

| Locale | Accent color | Custom accent |
|---|---|---|
| zh-CN | 强调色 | 自定义强调色 |
| zh-TW | 強調色 | 自訂強調色 |
| ja | アクセントカラー | カスタムアクセントカラー |
| ko | 강조 색상 | 사용자 지정 강조 색상 |
| de | Akzentfarbe | Eigene Akzentfarbe |
| fr | Couleur d'accentuation | Couleur d'accentuation personnalisée |
| es | Color de acento | Color de acento personalizado |
| ru | акцентный цвет (declines by case) | Свой акцентный цвет |

### Other Models feature (VAE / Upscaler / Text Encoder / CLIP Vision / ControlNet)

The `other` model type exposes five sub_types. They are **model-type names**, so they follow
R3 and stay in Latin in every locale. The `settings.folderSettings.subType*` values are
therefore **intentionally byte-identical to `en.json`** (same precedent as
`settings.priorityTags.modelTypes` / `checkpoints.modelTypes.checkpoint`) — a §6 sweep must
not "fix" them.

| Term | Rendering | Note |
|---|---|---|
| VAE | `VAE` everywhere | acronym, always upper-case |
| Upscaler | `Upscaler` everywhere | CivitAI `ModelType` name |
| Text Encoder | `Text Encoder` everywhere | de compounds as `Text-Encoder-Stammordner` |
| CLIP Vision | `CLIP Vision` everywhere | de compounds as `CLIP-Vision-Stammordner` |
| ControlNet | `ControlNet` everywhere | brand casing, capital N |

In prose these names sit next to localized nouns the same way `Diffusion Model` does
(zh `VAE 根目录`, ja `VAEルート`, ko `VAE 루트`, ru `Корневая папка VAE`).

**"Other Models" is the page/feature name, not a model type — translate it:**

| Locale | `other.title` | `header.navigation.other` |
|---|---|---|
| fr | Autres modèles | Autres |
| zh-CN | 其他模型 | 其他 |
| zh-TW | 其他模型 | 其他 |
| ja | その他のモデル | その他 |
| ko | 기타 모델 | 기타 |
| de | Weitere Modelle | Andere |
| es | Otros modelos | Otros |
| ru | Другие модели | Другое |
| he | מודלים אחרים | אחרים |

`settings.folderSettings.otherSubTypes` ("Managed Types") must name **model** types, matching
each locale's `header.filter.modelTypes` rendering (zh `管理的模型类型`, ja `管理するモデルタイプ`,
de `Verwaltete Modelltypen`, …).

The "no folders found" empty state (`other.noPaths.*`) uses two phrases that must stay
consistent whenever that copy is edited. `folder key` means the `folder_paths` key name
(`vae`, `upscale_models`, … — Latin per the table above); `on disk` means the folder must
physically exist:

| Phrase | Rendering |
|---|---|
| folder key | zh-CN 文件夹键 · zh-TW 資料夾鍵 · ja フォルダーキー · ko 폴더 키 · fr clé de dossier · de Ordnerschlüssel · es clave de carpeta · ru ключ папки · he מפתח תיקייה |
| on disk | zh-CN 在磁盘上 · zh-TW 在磁碟上 · ja ディスク上 · ko 디스크에 · fr sur le disque · de auf dem Datenträger · es en el disco · ru на диске · he בדיסק |

`settings.json` and `ComfyUI` stay verbatim in every locale; "reload this page" / "restart
LoRA Manager" reuse each locale's existing restart wording (`settings.extraFolderPaths.*`).

### Model source feature (Hugging Face / ModelScope / TensorArt)

A model file can be linked to the page of an external model site. **Hugging Face**,
**ModelScope** and **TensorArt** are brand names and stay Latin in every locale (R3); the
generic nouns around them are translated:

| Term | Rendering |
|---|---|
| model source | zh-CN 模型来源 · zh-TW 模型來源 · ja モデルソース · ko 모델 소스 · fr source de modèle · de Modellquelle · es fuente de modelo · ru источник модели · he מקור מודל |
| model page | zh-CN 模型页面 · zh-TW 模型頁面 · ja モデルページ · ko 모델 페이지 · fr page du modèle · de Modellseite · es página del modelo · ru страница модели · he עמוד המודל |
| model card | zh-CN 模型卡 · zh-TW 模型卡 · ja モデルカード · ko 모델 카드 · fr fiche de modèle · de Modellkarte · es ficha de modelo · ru карточка модели · he כרטיס מודל |
| AI enrichment (noun) | reuse the existing pair per locale: zh-CN 增强 · zh-TW 增強 · ja 補完 · ko 보강 · fr enrichissement (par IA) · de Anreicherung (KI-) · es enriquecimiento (con IA) · ru обогащение (с помощью ИИ) · he העשרה (AI) |

`modelCard.actions.viewOnSource` ("View on {source}") follows each locale's existing
`viewOnHuggingFace` pattern — de `Auf … ansehen`, ru `Открыть …`, he `צפייה ב-…`,
ja `… で見る`, ko `…에서 보기`, zh `在 … 查看`, fr `Voir sur …`, es `Ver en …`. `{source}` is
replaced at runtime with the untranslated platform name, so the brand never appears inside the
translated text.

`modals.linkModelSource.enrichNote` states the rule that only sites exposing a readable model
card can be enriched and names TensorArt as the current exception. Keep the parenthetical
exception in sync if another link-only source is ever added — the sentence is deliberately
phrased as a rule, not as an apology for one site.

The context-menu and bulk-operation enrichment entry points read **"Enrich Metadata with AI"**
in `en`, not "Enrich HF Metadata": they cover ModelScope as well, so no locale may reintroduce
an `HF` qualifier in `loras.contextMenu.enrichHfAgent` / `loras.bulkOperations.enrichHfAgent`
(the key names keep the historical `Hf`; only the values changed).

The gated/private-repository download support added `settings.huggingfaceApiKey*` (label,
placeholder, help, and the three status strings). "Access token" renderings, and the status
strings reuse each locale's existing `civitaiApiKey*` forms ("Configured" / "Not configured" /
"Set up") verbatim:

| Term | Rendering |
|---|---|
| access token | zh-CN 访问令牌 · zh-TW 存取權杖 · ja アクセストークン · ko 액세스 토큰 · fr jeton d'accès · de Access Token (Latin, like `CivitAI API Key`) · es token de acceso · ru токен доступа · he אסימון גישה |
| gated repository | zh-CN 受限（gated）仓库 · zh-TW 受限（gated）倉庫 · ja ゲート付きリポジトリ · ko 게이트가 설정된 저장소 · fr dépôt restreint (gated) · de gated Repository (loanword) · es repositorio restringido (gated) · ru закрытый (gated) репозиторий · he מאגר מוגבל (gated) |

The help text tells the user to create a **read-only** token at
`huggingface.co/settings/tokens` and to accept the repository's terms on its page first —
keep both clauses: a token alone does not unlock a gated repository.

### Folder sidebar feature (create / rename / delete folders, empty folders, view options)

The model-root sidebar manages on-disk folders. "Folder" reuses the noun already fixed in §2
(the `folder key` row); the rest is new surface:

| Term | Rendering |
|---|---|
| folder | zh-CN 文件夹 · zh-TW 資料夾 · ja フォルダ · ko 폴더 · fr dossier · de Ordner · es carpeta · ru папка · he תיקייה |
| model root (as in "no model root is configured") | zh-CN 模型根目录 · zh-TW 模型根目錄 · ja モデルルート · ko 모델 루트 · fr racine de modèle · de Modell-Stammverzeichnis · es raíz de modelo · ru корневая папка моделей · he שורש מודלים — note `sidebar.modelRoot` alone is the shorter 根目录 / 根目錄 / ルート / 루트 / Racine / Stammverzeichnis / Raíz / Корень / שורש |
| tree view / list view | zh-CN 树形视图 / 列表视图 · zh-TW 樹狀檢視 / 清單檢視 · ja ツリー表示 / リスト表示 · ko 트리 보기 / 목록 보기 · fr Vue arborescente / Vue liste · de Baumansicht / Listenansicht · es Vista de árbol / Vista de lista · ru Дерево / Список · he תצוגת עץ / תצוגת רשימה |
| sidebar | reuse each locale's `sidebar.hideOnThisPage` noun: zh-CN 侧边栏 · zh-TW 側邊欄 · ja サイドバー · ko 사이드바 · fr barre latérale · de Seitenleiste · es barra lateral · ru боковая панель · he סרגל צד |

Deleting a folder **never cascades over model files** — the backend refuses it and the
`sidebar.deleteFolderModal.notEmptyMessage*` keys state the rule in every locale, so keep that
clause (and its `—`) when the copy is edited. The three variants split by what the modal knows:
`notEmptyMessage` (no counts), `notEmptyMessageCount` (`{count}`, the blocking models are all
listed) and `notEmptyMessageExcluded` (`{count}` + `{excluded}`, at least one is hidden by the
`exclude` flag — the case where the folder legitimately looks empty). `checking` ("Checking the
folder contents...", ASCII ellipsis) shows while the backend dry run is pending, `busyTitle`
titles the already-pending-staged-delete state, and `notEmptyWithCount` mirrors
`deleteFolderResult.notEmpty` with the count for the stale-tree toast.

| Term | Rendering |
|---|---|
| excluded from the library | zh-CN 已从模型库中排除 · zh-TW 已從模型庫中排除 · ja ライブラリから除外 · ko 라이브러리에서 제외 · fr exclu de la bibliothèque · de von der Bibliothek ausgeschlossen · es excluido de la biblioteca · ru исключены из библиотеки · he מוחרגים מהספרייה |
| un-exclude (verb) | zh-CN 取消排除 · zh-TW 取消排除 · ja 除外を解除 · ko 제외를 해제 · fr annuler l'exclusion · de den Ausschluss aufheben · es anular la exclusión · ru снять исключение · he לבטל את ההחרגה |
| "Manage Excluded Models" quoted in prose | zh-CN “管理已排除的模型” · zh-TW 「管理已排除的模型」 · ja 「除外モデルを管理」 · ko '제외된 모델 관리' · fr « Gérer les modèles exclus » · de „Ausgeschlossene Modelle verwalten“ · es «Gestionar modelos excluidos» · ru «Управление исключёнными моделями» · he «ניהול מודלים מוחרגים» |

A UI label quoted inside prose follows each locale's existing help-text style (zh-CN “ ”,
zh-TW/ja 「 」, ko ASCII `' '`, fr/ru/es/he « », de „ “) — see `settings.hideEarlyAccessUpdates.help`
/ `settings.civitaiHost.help` as the precedent. `קובצי מודלים` is the Hebrew model-file noun
(`notEmptyMessage`); keep it identical in all four Hebrew keys.

The `{name}` / `{count}` / `{excluded}` / `{message}` tokens in `sidebar.createFolderResult.*`,
`sidebar.deleteFolderResult.*` and `sidebar.renameFolderResult.*` are verbatim §1-R2
placeholders. The keys carrying `{count}` are `successWithFiles`, `notEmptyMessageCount`,
`notEmptyMessageExcluded` and `notEmptyWithCount`; `notEmptyMessageExcluded` is the only key
carrying `{excluded}`.

#### Multi-root folder operations (resolution, copies, symlinks)

The sidebar's folder tree is a union over the model roots, so a relative folder can stand for
several directories at once. Copy is called **copy** (one directory per root), never "version"
or "instance"; a directory the backend refuses to touch is called out as a **symbolic link**,
and a per-row verdict reads **no models** when the copy is deletable:

| Term | Rendering |
|---|---|
| copy (one directory per root holding the same relative folder) | zh-CN 副本 · zh-TW 副本 · ja コピー · ko 복사본 · fr copie · de Kopie · es copia · ru копия · he עותק |
| symbolic link | zh-CN 符号链接 · zh-TW 符號連結 · ja シンボリックリンク · ko 심볼릭 링크 · fr lien symbolique · de symbolischer Link · es enlace simbólico · ru символическая ссылка · he קישור סמלי |
| recipe library (the protected `recipes/` storage dir) | zh-CN 配方库 · zh-TW 配方庫 · ja レシピライブラリ · ko 레시피 라이브러리 · fr bibliothèque de Recipes · de Rezept-Bibliothek · es biblioteca de recetas · ru библиотека рецептов · he ספריית המתכונים — the Recipe noun follows §1-R4 per locale; `protectedStatus` is a row verdict (fragment, no capitalization/period, keeps the locale's `—`/`——` dash style of the sibling `symlinkStatus`) |
| unchecked (row / note wording) | zh-CN 未勾选 · zh-TW 未勾選 · ja チェックを外した · ko 선택하지 않은 · fr non cochée · de nicht angehakt · es no marcada · ru неотмеченная · he שלא סומן |
| "no models" (row verdict) | zh-CN 无模型 · zh-TW 無模型 · ja モデルなし · ko 모델 없음 · fr aucun modèle · de keine Modelle · es sin modelos · ru моделей нет · he אין מודלים |
| model root — plural ("more than one model root", "from {count} model roots") | zh-CN 模型根目录（多个模型根目录）· zh-TW 模型根目錄（多個模型根目錄）· ja モデルルート（複数のモデルルート）· ko 모델 루트（여러 모델 루트）· fr racine de modèle (plusieurs racines de modèle) · de Modell-Stammverzeichnis (mehrere Modell-Stammverzeichnisse) · es raíz de modelo (más de una raíz de modelo) · ru корневая папка моделей (несколько корневых папок моделей) · he שורש מודלים (יותר משורש מודלים אחד) |

`{count}` / `{total}` / `{failed}` / `{excluded}` / `{name}` are verbatim §1-R2 placeholders in
`deleteFolderModal.confirmMulti`, `deleteFolderResult.successMulti` / `.partial` and
`folderRoot.notEmptyStatus` / `.notEmptyExcludedStatus`. The row verdicts are **fragments, not
sentences**: they sit under a path inside the chooser box, so no locale capitalizes them or adds
a period (`de` keeps its lowercase start, `fr` too). `folderRoot.rootsHint` ends with each
locale's colon (`：` for CJK, ASCII elsewhere). `partial` reuses the locale's "N of M" shape and
keeps the `—` before the failed count; `successMulti` keeps the locale's plain
`deleteFolderResult.success` verb and appends the root count.

### Settings directory picker (folder creation)

The settings folder picker can create one subfolder of the directory being browsed
(`POST /api/lm/create-directory`); the new folder is entered immediately so it can be
selected with one click. The renderings reuse the sidebar's folder vocabulary so the two
folder-creation surfaces stay consistent:

| Term | Rendering |
|---|---|
| new folder (button) | zh-CN 新建文件夹 · zh-TW 新增資料夾 · ja 新規フォルダ · ko 새 폴더 · fr Nouveau dossier · de Neuer Ordner · es Nueva carpeta · ru Новая папка · he תיקייה חדשה — identical to `sidebar.createFolder` |
| create (button) | zh-CN 创建 · zh-TW 建立 · ja 作成 · ko 만들기 · fr Créer · de Erstellen · es Crear · ru Создать · he צור |
| permission denied | zh-CN 权限不足 · zh-TW 權限不足 · ja 権限がありません · ko 권한이 없습니다 · fr Permission refusée · de Zugriff verweigert · es Permiso denegado · ru Доступ запрещён · he אין הרשאה |

`nameInvalid` is byte-identical to `sidebar.dragDrop.invalidFolderName`; `alreadyExists` is
`sidebar.renameFolderResult.targetExists` without its "here"; `createError` is
`sidebar.createFolderResult.failed` without the `{message}` suffix; `nameRequired` and
`newFolderPlaceholder` follow `sidebar.dragDrop.emptyFolderName` / `.newFolderName`.
The German rendering keeps the formal register ("Geben Sie ... ein"), Spanish the `tú` form.

### Settings Organization tab

The settings modal's fourth nav tab groups everything about how files are arranged on
disk: download path templates, priority tags, and auto-organize exclusions. The label is
the **noun for arranging files**, matching each locale's existing
`settings.sections.autoOrganize` rendering minus the "auto":

| Locale | `settings.nav.organization` |
|---|---|
| fr | Organisation |
| zh-CN | 整理 |
| zh-TW | 整理 |
| ja | 整理 |
| ko | 정리 |
| de | Organisation |
| es | Organización |
| ru | Организация |
| he | ארגון |

zh-CN/zh-TW use 整理 ("tidying/arranging"), not 组织/組織 (an organization as a group).

### Unsorted fallback folder feature (priority tag fallback)

The Priority Tags panel (settings Organization tab) gained a default-off toggle that files
models whose tags match no priority tag into one folder instead of a folder built from
`{first_tag}`; enabling it reveals a **folder name** field (default `unsorted`).

| Term | Rendering |
|---|---|
| match no priority tag | zh-CN 没有匹配到优先标签 · zh-TW 沒有符合優先標籤 · ja 優先タグに一致しない · ko 우선순위 태그와 일치하지 않는 · fr sans tag prioritaire · de ohne passenden Prioritäts-Tag · es sin etiqueta prioritaria · ru без совпадения с приоритетным тегом · he ללא התאמה לתגית עדיפות |
| folder (name) | zh-CN 文件夹 / 文件夹名称 · zh-TW 資料夾 / 資料夾名稱 · ja フォルダ / フォルダ名 · ko 폴더 / 폴더 이름 · fr dossier / nom du dossier · de Ordner / Ordnername · es carpeta / nombre de la carpeta · ru папка / имя папки · he תיקייה / שם התיקייה |
| organized again | zh-CN 重新整理 · zh-TW 重新整理 · ja 再整理 · ko 다시 정리 · fr réorganisé · de erneut organisiert · es se vuelva a organizar · ru организована заново · he יאורגן מחדש |

- **The label must not name the folder.** The folder is user-configurable, so the copy says
  "one folder" and lets the field supply the name; the first cut hardcoded 'Unsorted' and
  read wrong as soon as the user renamed it.
- **The two groups stay distinct**: models that *match no priority tag* go to the fallback
  folder, while models *with no tags* keep their current handling (`no tags`). Every locale
  keeps that second sentence — dropping it implies untagged models are moved too.
- `{first_tag}` and `{base_model}/{first_tag}` appear verbatim (R2). The folder-name part of
  the example is prose and is translated (`<文件夹名称>`, `<nom du dossier>`, …). Hebrew
  avoids angle brackets around the Hebrew phrase and spells the example out
  (`{base_model} ואחריו שם התיקייה`) so bidi does not mirror the brackets.
- The field's placeholder is the literal default `unsorted` — a path value, not prose, so it
  is never translated.
- Register follows each file's norm: 你 (zh-CN), 您 (zh-TW), Sie (de), tú (es), вы (ru).

### Sidecar storage feature (centralized `.metadata.json` / preview storage)

The Library settings tab hosts an optional mode that stores `.metadata.json` sidecars and
preview images either **alongside** each model file or in a single **centralized** mirror tree,
plus the manual migration that moves existing files between the two. Everything lives in
`settings.sections.sidecarStorage` (the section header inside the Library tab),
`settings.sidecarStorage.*` and `modals.sidecarMigrationConfirm.*`.

- **`sidecar` is a technical noun, not a brand**, so each locale either borrows it or uses its
  own companion-file word — one rendering per file:

| Term | Rendering |
|---|---|
| sidecar (noun) | zh-CN 附属文件 · zh-TW 附屬檔案 · ja サイドカーファイル · ko 사이드카 파일 · fr fichier sidecar · de Sidecar-Datei · es archivo sidecar · ru sidecar-файл · he קובץ לוואי |
| centralized storage | zh-CN 集中存储 · zh-TW 集中儲存 · ja 集中保存 · ko 중앙 집중식 저장 · fr stockage centralisé · de zentrale Speicherung · es almacenamiento centralizado · ru централизованное хранилище · he אחסון מרכזי |
| alongside model files | zh-CN 与模型文件放在一起 · zh-TW 與模型檔案放在一起 · ja モデルファイルの隣 · ko 모델 파일 옆 · fr à côté des fichiers de modèle · de neben den Modelldateien · es junto a los archivos de modelo · ru рядом с файлами моделей · he לצד קובצי המודלים |
| migrate (verb/noun) | zh-CN 迁移 · zh-TW 遷移 · ja 移動 · ko 이동 · fr migrer / migration · de verschieben / Migration · es migrar / migración · ru перенести / перенос · he להעביר / העברה |
| mirror (verb) | zh-CN 镜像 · zh-TW 對應 · ja ミラーリング · ko 미러링 · fr refléter · de spiegeln · es reflejar · ru повторять структуру · he לשקף |
| preview images | zh-CN 预览图片 · zh-TW 預覽圖片 · ja プレビュー画像 · ko 미리보기 이미지 · fr images d’aperçu · de Vorschaubilder · es imágenes de vista previa · ru изображения превью · he תמונות תצוגה מקדימה |
| (effective) storage location | zh-CN （实际）存储位置 · zh-TW （實際）儲存位置 · ja （実際の）保存場所 · ko （실제） 저장 위치 · fr emplacement de stockage (effectif) · de (tatsächlicher) Speicherort · es ubicación de almacenamiento (efectiva) · ru (фактическое) расположение хранилища · he מיקום האחסון (בפועל) |
| Open Folder (button) | zh-CN 打开文件夹 · zh-TW 開啟資料夾 · ja フォルダを開く · ko 폴더 열기 · fr Ouvrir le dossier · de Ordner öffnen · es Abrir carpeta · ru Открыть папку · he פתח תיקייה |
| installation folder | zh-CN 安装目录 · zh-TW 安裝目錄 · ja インストールフォルダ · ko 설치 폴더 · fr dossier d’installation · de Installationsordner · es carpeta de instalación · ru папка установки · he תיקיית ההתקנה |

- `ja`/`ko` follow the file's existing storage-relocation verb (ja 移動, ko 이동, from
  `settings.folderSettings.recipesPathMigrating`) rather than a transliteration of "migration";
  `ru` uses перенос for the same reason, and `de` keeps the loan noun `Migration` while the verbs
  use `verschieben`.
- **`.metadata.json`**, **`.civitai.info`** and the default-path literal
  `(<settings dir>/sidecars)` stay byte-identical in every locale — they are file names and a
  path, not prose (§6 exception). Hebrew drops the wrapping parentheses to avoid bidi mirroring
  and writes the literal bare.
- `migrationDeferred` names a navigation path ("Settings → Library → Sidecar Storage"), so each
  locale renders it with its **own** settings label and Library tab label
  (`common.actions.settings` + `settings.nav.library` + the new section label), using the same
  arrow and quoting style its other nav-path strings already use — zh-CN “设置 → 库 → …”,
  zh-TW/ja 「設定 > … > …」, ko `설정 → …` bare, fr/de/es bare
  (`Paramètres` / `Einstellungen` / `Configuración` → …), ru «Настройки → …»,
  he `הגדרות > …` bare (cf. `other.noPaths.descriptionStandalone`).
- The migrate-button label is quoted inside `confirmToCentralized` / `confirmToAlongside` with
  each locale's UI-label quoting style (zh-CN “ ”, zh-TW/ja 「 」, ko `' '`, fr/ru/es/he « »,
  de „ “), matching `settings.sidecarStorage.migrateButton` verbatim so the two never drift.

### Filename Templates feature

Per-model-type templates that name downloaded model files; "Apply to Library Now"
bulk-renames existing files, and an **empty template restores the recorded original
filenames** (recorded in each model's metadata at its first rename). "Template" follows
each locale's existing download-path-template noun (zh-CN 模板 vs zh-TW 範本 — note the
split); progress strings mirror `loras.bulkOperations.autoOrganizeProgress` verbatim with
the locale's "moved" verb swapped for its "renamed" verb, and the toasts mirror the
`autoOrganize*` / `downloadTemplates*` toast shapes.

| Term | Rendering |
|---|---|
| filename template(s) | zh-CN 文件名模板 · zh-TW 檔案名稱範本 · ja ファイル名テンプレート · ko 파일명 템플릿 · fr modèle(s) de nom de fichier · de Dateinamen-Vorlage(n) · es plantilla(s) de nombres de archivo · ru шаблон(ы) имён файлов · he תבנית שם קובץ / תבניות שמות קבצים |
| Apply to Library Now (button) | zh-CN 立即应用到库 · zh-TW 立即套用至模型庫 · ja ライブラリに今すぐ適用 · ko 지금 라이브러리에 적용 · fr Appliquer à la bibliothèque maintenant · de Jetzt auf Bibliothek anwenden · es Aplicar a la biblioteca ahora · ru Применить к библиотеке сейчас · he החל על הספרייה כעת |
| Restore original filenames (modal title / button) | zh-CN 恢复原始文件名？/ 恢复原始文件名 · zh-TW 要還原原始檔案名稱嗎？/ 還原原始檔案名稱 · ja 元のファイル名を復元しますか？/ 元のファイル名を復元 · ko 원본 파일명을 복원하시겠습니까? / 원본 파일명 복원 · fr Restaurer les noms de fichier d'origine ? / Restaurer les noms de fichier d'origine · de Ursprüngliche Dateinamen wiederherstellen? / Ursprüngliche Dateinamen wiederherstellen · es ¿Restaurar los nombres de archivo originales? / Restaurar nombres de archivo originales · ru Восстановить исходные имена файлов? / Восстановить исходные имена файлов · he לשחזר שמות קבצים מקוריים? / שחזר שמות קבצים מקוריים |
| "renamed" (progress/toast counter) | zh-CN 已重命名 · zh-TW 已重新命名 · ja リネーム · ko 이름 변경 · fr renommés · de umbenannt · es renombrados · ru переименовано · he שונו שמותם |
| the selection (scoped apply scope) | zh-CN 所选模型 · zh-TW 所選模型 · ja 選択中のモデル · ko 선택한 모델 · fr la sélection · de die Auswahl · es la selección · ru выбранным моделям · he הבחירה |
| this folder (scoped apply scope) | zh-CN 此文件夹 · zh-TW 此資料夾 · ja このフォルダ · ko 이 폴더 · fr ce dossier · de diesen Ordner · es esta carpeta · ru этой папке · he התיקייה הזו |

The two scope strings slot into the progress sentence `Applying filename template to {type}...`
(ru `к {type}`, de `auf {type}`), so ru/de use the case that fits that preposition
(выбранным моделям / этой папке, die Auswahl / diesen Ordner); the success toast
(`toast.loras.filenameTemplateScopedSuccess`) deliberately carries only `{count}` so the
scope never needs a second grammatical case.

### Logs viewer (`webui.logs.*`)

Runtime log viewer opened from the New UI brand menu. Log severity names in
level filters stay compact and recognizable; `LoRA Manager` is never translated (R3).

| Term | Rendering (maintained locales) |
|---|---|
| logs (title) | zh-CN 日志 · zh-TW 日誌 · ja ログ · ko 로그 · fr Journaux · de Protokolle · es Registros · ru Журналы |
| log level | zh-CN 日志级别 · zh-TW 日誌層級 · ja ログレベル · ko 로그 레벨 · fr niveau de journal · de Protokollstufe · es nivel de registro · ru уровень журнала |
| auto-scroll | zh-CN 自动滚动 · zh-TW 自動捲動 · ja 自動スクロール · ko 자동 스크롤 · fr Défilement auto · de Auto-Scroll · es Auto-desplazar · ru Автопрокрутка |
| log buffer | zh-CN 日志缓冲区 · zh-TW 日誌緩衝區 · ja ログバッファ · ko 로그 버퍼 · fr tampon de journal · de Protokollspeicher / Puffer · es búfer de registros · ru буфер журнала |
| live / paused | zh-CN 实时 / 已暂停 · zh-TW 即時 / 已暫停 · ja ライブ / 一時停止中 · ko 실시간 / 일시 중지됨 · fr En direct / En pause · de Live / Pausiert · es En vivo / En pausa · ru В реальном времени / Приостановлено |

### Chip reordering (model tags / trigger words)

Model tags and trigger-word chips share a single reorder affordance (drag the chip, or its
`⠿` grip where the chip body is click-to-edit), so the copy sits in `common.reorder.dragHandle`
instead of a feature namespace. It is used twice per editor: as the grip tooltip and as the
hint shown in the edit controls row. There is deliberately **no keyboard shortcut** — an
`Alt + Arrow` binding fought the browser's own Alt + Arrow handling and the modal's arrow-key
navigation, so reordering is pointer-only and the grip is a decorative, non-focusable
affordance. Do not reintroduce a shortcut or a "position X of Y" screen-reader string without
re-adding the corresponding keys.

`dragHandle` is a fragment, not a sentence: it labels both the grip and the hint, so keep it
short and imperative and do not append a keyboard hint in any locale.

| Term | Rendering |
|---|---|
| drag to reorder | zh-CN 拖拽以调整顺序 · zh-TW 拖曳以調整順序 · ja ドラッグして並べ替え · ko 드래그하여 순서 변경 · fr Glisser pour réordonner · de Zum Neuordnen ziehen · es Arrastra para reordenar · ru Перетащите, чтобы изменить порядок · he גרור כדי לשנות סדר |

The grip itself is an icon and is never translated.

### Download routing feature (unknown base model routing)

The `settings.unknownBaseModelRouting.*` keys (Settings → Library → Folder Settings) decide
which library a checkpoint download lands in when CivitAI reports a baseModel that is in
neither the known-checkpoint nor the known-diffusion-model list. The option labels reuse
each locale's `checkpoints.modelTypes.diffusion_model` / `.checkpoint` renderings
(model-type names, R3 — ja/ko keep the Latin loanword), pluralized only where the locale
pluralizes (de Diffusionsmodelle, es Modelos de difusión, fr Modèles de diffusion,
ru Диффузионные модели, he מודלי דיפוזיה; CJK stays singular, "Checkpoint(s)" follows
`header.navigation.checkpoints`).

| Term | Rendering |
|---|---|
| routing (noun, of a download into a library) | zh-CN 路由 · zh-TW 路由 · ja 振り分け · ko 라우팅 · fr routage · de Routing · es enrutamiento · ru маршрутизация · he ניתוב |
| unknown base model | zh-CN 未知基础模型 · zh-TW 未知基礎模型 · ja 不明なベースモデル · ko 알 수 없는 베이스 모델 · fr modèle de base inconnu · de unbekanntes Basismodell · es modelo base desconocido · ru неизвестная базовая модель · he מודל בסיס לא מוכר |
| destination type (download-modal toggle label) | zh-CN 目标类型 · zh-TW 目標類型 · ja 保存先タイプ · ko 대상 유형 · fr type de destination · de Zieltyp · es tipo de destino · ru тип назначения · he סוג יעד |

The baseModel family names in the help text (`SD 1.x/2.x/3.x, SDXL, Pony, Illustrious,
NoobAI`) are CivitAI baseModel values and stay verbatim in every locale.

The routing-override toggle (`modals.download.routingOverride.*`) sits on the checkpoints
page of the download modal; its two button labels come from `checkpoints.modelTypes.*`
directly (model-type names, R3). The tooltip quotes the `modals.download.useDefaultPath`
label verbatim with each locale's UI-label quoting style (zh-CN “ ”, zh-TW/ja 「 」,
ko `' '`, fr « … », de „ … “, es/ru/he «…»).

### Download root rules feature (per-type routing by base model / tag)

The settings Library tab hosts an ordered rule list per model type
(`settings.downloadRootRules.*`) that sends a download to a non-default root folder when
the model's base model or tags match; the download modal names the rule that matched
(`modals.download.routedByRule.*`). Rules are checked in order, the **first match wins**,
and unmatched downloads fall back to the default root. "Routing" itself reuses the
Download routing feature row above (zh 路由, ja 振り分け, ko 라우팅, …).

| Term | Rendering |
|---|---|
| rule | zh-CN 规则 · zh-TW 規則 · ja ルール · ko 규칙 · fr règle · de Regel · es regla · ru правило · he כלל |
| root (folder) | reuse each locale's `sidebar.modelRoot` noun: zh-CN 根目录 · zh-TW 根目錄 · ja ルート · ko 루트 · fr racine · de Stammordner · es raíz · ru корневая папка · he שורש |
| default root | zh-CN 默认根目录 · zh-TW 預設根目錄 · ja デフォルトルート · ko 기본 루트 · fr racine par défaut · de Standard-Stammordner · es raíz predeterminada · ru корневая папка по умолчанию · he שורש ברירת המחדל |
| first match wins | zh-CN 首个命中的规则生效 · zh-TW 首個命中的規則生效 · ja 最初に一致したルールが適用 · ko 첫 번째로 일치하는 규칙이 적용 · fr la première correspondance l’emporte · de der erste Treffer gewinnt · es gana la primera coincidencia · ru срабатывает первое совпадение · he ההתאמה הראשונה מנצחת |
| unmatched (downloads) | zh-CN 未匹配 · zh-TW 未匹配 · ja 一致しない · ko 일치하지 않는 · fr sans correspondance · de ohne Treffer · es sin coincidencia · ru без совпадения · he ללא התאמה |
| routed by rule | zh-CN 已由规则路由 · zh-TW 已由規則路由 · ja ルールで振り分け · ko 규칙에 따라 라우팅됨 · fr routé par règle · de per Regel geroutet · es enrutado por regla · ru маршрут по правилу · he נותב לפי כלל |

- The match-type **chips** are tiny badges: `BM` stays Latin everywhere; the tag chip uses
  the short tag noun (zh-CN 标签, zh-TW 標籤, ja タグ, ko 태그, fr/de Tag, ru Тег,
  he תגית). **es uses `Tag` on the chip** (not "etiqueta") because the full noun
  overflows the badge — the full term "Etiqueta" still appears in the `matchTypes.tag`
  tooltip.
- `types.*` are model-type names (R3) and `tagPlaceholder` is an example token list (§6):
  both stay byte-identical to `en.json` in every locale.
- `summary.*` are fragments inside the collapsed-row button — no trailing period, ASCII
  `...` per R7. `summary.more` joins after the first two matches as `a, b, <more>`;
  `{count}` may move (ru «ещё {count}», ja 「他 {count} 件」, zh-CN 还有 {count} 项,
  zh-TW 還有 {count} 項).
- `routedByRule.*` quote the matched value with each locale's UI-label quoting style
  (zh-CN “ ”, zh-TW/ja 「 」, ko `' '`, fr « … », de „ … “, es/ru/he «…»).
- Colon style in `defaultHint` / `saveFailed` / `routedByRule` follows each file's
  existing majority: full-width `：` for zh-CN/zh-TW/ja, ASCII `:` for ko and the
  Latin/Cyrillic/Hebrew locales (fr keeps its space before `:`).

### OpenModelDB feature

**OpenModelDB** is a brand name and stays Latin in every locale (R3, same as CivitAI /
CivArchive); `openmodeldb.info` is a URL and stays verbatim. **Upscaler** follows the
Other Models rule (model-type name, Latin everywhere). The label/help mirror each
locale's existing `settings.metadataArchive.enableCivarchiveApi(Help)` phrasing, and
"metadata" uses the §5 rendering per locale.

| Term | Rendering |
|---|---|
| catalogue (the OpenModelDB catalogue) | zh-CN 目录 · zh-TW 目錄 · ja カタログ · ko 카탈로그 · fr catalogue · de Katalog · es catálogo · ru каталог · he קטלוג |

### Civitai ids feature (model/version id in the model modal)

The model modal's hash footnote shows the Civitai **model id** and **version id** with
copy buttons (`modals.model.metadata.civitaiModelId` / `.civitaiVersionId` labels,
`modals.model.actions.copyCivitaiId` tooltip, `.civitaiIdCopied` toast). **"ID" stays
Latin in every locale** (same precedent as `recipes.*.copyId`), and `Civitai` is the
brand (R3) — it is never translated or transliterated; the casing mirrors `en.json`
verbatim (R9). The copy/copied strings reuse each locale's existing clipboard patterns
(`modals.model.actions.copyHash` / `openFileLocation.copied`).

| Term | Rendering |
|---|---|
| Model ID (label) | zh-CN 模型 ID · zh-TW 模型 ID · ja モデル ID · ko 모델 ID · fr ID du modèle · de Modell-ID · es ID del modelo · ru ID модели · he מזהה מודל |
| Version ID (label) | zh-CN 版本 ID · zh-TW 版本 ID · ja バージョン ID · ko 버전 ID · fr ID de version · de Versions-ID · es ID de versión · ru ID версии · he מזהה גרסה |

Hebrew uses its established מזהה ("identifier") noun instead of Latin `ID` in these
labels, matching `recipes.*.copyId` (העתק מזהה מתכון).

### Showcase layout feature (gallery / vertical list toggle)

The model modal's example images can switch between a one-at-a-time **gallery** and the
classic **vertical list**, via a Settings select (`settings.layoutSettings.showcaseLayout*`,
mirroring the `recipesLayout*` select shape) and an in-modal segmented toggle whose two
icon buttons are labelled by `modals.model.showcase.layoutGallery` / `.layoutList`
(kept short — they are icon-button tooltips).

"Showcase Layout" is rendered as the **example-images layout** in most locales (the
section's user-facing content), reusing each locale's fixed "example images" noun
(`modelCardFooterActionOptions.exampleImages`); ja keeps its established ショーケース
loanword instead. The `layoutList` tooltip reuses the fixed "list view" noun from the
folder-sidebar row (above), so it stays byte-consistent with `sidebar.listView` where
that form fits a tooltip (ru shortens both toggle labels to bare «Галерея» / «Список»).

| Term | Rendering |
|---|---|
| showcase layout (settings label) | zh-CN 示例图片布局 · zh-TW 範例圖片版面 · ja ショーケースのレイアウト · ko 예시 이미지 레이아웃 · fr Disposition des images d'exemple · de Beispielbilder-Layout · es Diseño de imágenes de ejemplo · ru Макет примеров изображений · he פריסת תמונות דוגמה |
| example images | zh-CN 示例图片 · zh-TW 範例圖片 · ja 例画像 · ko 예시 이미지 · fr images d'exemple · de Beispielbilder · es imágenes de ejemplo · ru примеры изображений · he תמונות דוגמה |
| gallery / vertical list (option labels) | zh-CN 画廊 / 纵向列表 · zh-TW 圖庫 / 垂直清單 · ja ギャラリー / 縦並びリスト · ko 갤러리 / 세로 목록 · fr Galerie / Liste verticale · de Galerie / Vertikale Liste · es Galería / Lista vertical · ru Галерея / Вертикальный список · he גלריה / רשימה אנכית |
| gallery view / list view (toggle tooltips) | zh-CN 画廊视图 / 列表视图 · zh-TW 圖庫檢視 / 清單檢視 · ja ギャラリー表示 / リスト表示 · ko 갤러리 보기 / 목록 보기 · fr Vue galerie / Vue liste · de Galerieansicht / Listenansicht · es Vista de galería / Vista de lista · ru Галерея / Список · he תצוגת גלריה / תצוגת רשימה |

### Card preview feature (hover cycling)

Cards with a static preview crossfade through the model's example images after a hover dwell,
configured by the Settings → Interface section `settings.sections.cardPreview` /
`settings.cardPreview.*` (a toggle plus an interval select). The copy reuses each locale's fixed
"card" noun and "example images" noun; "cycle" here is the automatic image rotation, so
zh-CN/zh-TW use 轮播 / 輪播 rather than the manual `help.shortcuts.entries.cycleMedia` "switch".
The interval options keep the locale's unit notation ("2 s" in the Latin locales, 2 секунды ru,
2 שניות he, 2秒 ja, 2초 ko, 2 秒 zh; 1.5 uses the locale's decimal separator — 1,5 in de/es/fr/ru,
1.5 elsewhere) and top out at "Relaxed" as a pace word
(Gemächlich, Pausado, Posé, Неспешный, נינוח, のんびり, 느긋함, 舒缓/舒緩).

| Term | Rendering |
|---|---|
| Card Preview (section title) | zh-CN 卡片预览 · zh-TW 卡片預覽 · ja カードプレビュー · ko 카드 미리보기 · fr Aperçu des cartes · de Kartenvorschau · es Vista previa de tarjeta · ru Превью карточек · he תצוגה מקדימה של כרטיסים |
| Video thumbnails (autoplay setting) | zh-CN 视频缩略图 · zh-TW 影片縮圖 · ja 動画プレビュー · ko 비디오 미리보기 · fr aperçus vidéo · de Video-Vorschauen · es vistas previas de video · ru превью видео |
| Cycle Example Images on Hover | zh-CN 悬停时轮播示例图片 · zh-TW 滑鼠懸停時輪播範例圖片 · ja ホバー時に例画像を切り替え · ko 호버 시 예시 이미지 전환 · fr Faire défiler les images d'exemple au survol · de Beispielbilder bei Hover durchblättern · es Cambiar imágenes de ejemplo al pasar el ratón · ru Переключать примеры изображений при наведении · he עבור בין תמונות דוגמה בריחוף |
| Cycle Interval | zh-CN 轮播间隔 · zh-TW 輪播間隔 · ja 切り替え間隔 · ko 전환 간격 · fr Intervalle de défilement · de Wechselintervall · es Intervalo de cambio · ru Интервал переключения · he מרווח החלפה |
| interval options (fast / normal / relaxed) | zh-CN 快 / 正常 / 舒缓 · zh-TW 快 / 正常 / 舒緩 · ja 速い / 標準 / のんびり · ko 빠름 / 보통 / 느긋함 · fr Rapide / Normal / Posé · de Schnell / Normal / Gemächlich · es Rápido / Normal / Pausado · ru Быстрый / Обычный / Неспешный · he מהיר / רגיל / נינוח |

### Scoped scan and root availability

A refresh can be restricted to one model root (the Refresh ▾ menu) or one folder (the sidebar
context menu). The menu labels a root and reports whether it can be read at all; the result
toasts report what the scan changed and what it deliberately left alone because a path could not
be read (an unreachable drive is no longer treated as deleted).

| Term | Rendering |
|---|---|
| `scopeSection` ("Scan one folder") | zh-CN 只扫描一个文件夹 · zh-TW 只掃描一個資料夾 · ja フォルダを 1 つだけスキャン · ko 폴더 하나만 스캔 · fr Analyser un seul dossier · de Nur einen Ordner scannen · es Escanear solo una carpeta · ru Сканировать только одну папку · he סרוק תיקייה אחת בלבד |
| `rootOffline` ("Offline") | zh-CN 离线 · zh-TW 離線 · ja オフライン · ko 오프라인 · fr Hors ligne · de Offline · es Sin conexión · ru Недоступен · he לא זמין |
| `rootModels` ("{count} models") | zh-CN {count} 个模型 · zh-TW {count} 個模型 · ja {count} 個のモデル · ko 모델 {count}개 · fr {count} modèles · de {count} Modelle · es {count} modelos · ru {count} модел(ей) · he {count} מודלים |
| `refreshCompleteScoped` ("Scanned {scope}: {added} new, {removed} removed") | zh-CN 已扫描 {scope}：新增 {added}，移除 {removed} · zh-TW 已掃描 {scope}：新增 {added}，移除 {removed} · ja {scope} をスキャンしました：新規 {added} 件、削除 {removed} 件 · ko {scope} 스캔 완료: 새 모델 {added}개, 제거 {removed}개 · fr {scope} analysé : {added} nouveau(x), {removed} supprimé(s) · de {scope} gescannt: {added} neu, {removed} entfernt · es {scope} escaneado: {added} nuevo(s), {removed} eliminado(s) · ru {scope}: просканировано — новых {added}, удалено {removed} · he {scope} נסרק: {added} חדשים, {removed} הוסרו |
| `refreshKeptUnreachable` ("{count} models kept: {paths} not reachable") | zh-CN 已保留 {count} 个模型：{paths} 当前不可访问 · zh-TW 已保留 {count} 個模型：{paths} 目前無法存取 · ja {count} 個のモデルを保持しました：{paths} にアクセスできません · ko 모델 {count}개 유지됨: {paths}에 접근할 수 없음 · fr {count} modèles conservés : {paths} inaccessible(s) · de {count} Modelle beibehalten: {paths} nicht erreichbar · es {count} modelos conservados: {paths} no accesible(s) · ru Сохранено моделей: {count} — {paths} недоступны · he נשמרו {count} מודלים: {paths} אינם זמינים |
| `scanRootUnreachable` ("{scope} is not reachable right now. Nothing was changed.") | zh-CN {scope} 当前不可访问，未做任何改动。 · zh-TW {scope} 目前無法存取，未做任何變更。 · ja {scope} に現在アクセスできません。変更は行われていません。 · ko {scope}에 현재 접근할 수 없습니다. 변경된 내용은 없습니다. · fr {scope} est actuellement inaccessible. Aucune modification n’a été apportée. · de {scope} ist derzeit nicht erreichbar. Es wurde nichts geändert. · es {scope} no es accesible ahora mismo. No se ha cambiado nada. · ru {scope} сейчас недоступен. Изменений не внесено. · he {scope} אינו זמין כעת. לא בוצעו שינויים. |

| `sidebar.scanFolder` ("Scan this folder") | zh-CN 扫描此文件夹 · zh-TW 掃描此資料夾 · ja このフォルダをスキャン · ko 이 폴더 스캔 · fr Analyser ce dossier · de Diesen Ordner scannen · es Escanear esta carpeta · ru Сканировать эту папку · he סרוק תיקייה זו |
| `sidebar.scanFolderResult.missing` | identical to `sidebar.renameFolderResult.missing` / `deleteFolderResult.missing` in every locale (the folder vanished between the menu opening and the click) — reuse that rendering rather than writing a third variant |

`{scope}` is a root label (`G: loras`) or a folder path, `{paths}` is a comma-joined list capped
at three entries, and both counts arrive pre-formatted. "Offline" describes a configured root
whose directory cannot be read right now (drive switched off, unmounted share) — it is a state of
the *root*, never a property of the models inside it, which stay in the library.

### Scan progress (walk phase)

The manual Refresh dialog renders its status line from `common.scanProgress.*`. During the
reconcile walk the backend does not know the real file count yet (counting *is* the walk), so
the client shows the roots being walked plus a running count instead of a `processed/total`
ratio: `Checking for changes... G:, Y: (12,345 files)`. The ETA appears on a separate line
below the bar. The bar covers 0-50 % for the walk and 50-99 % for the new-file pass.

| Term | Rendering |
|---|---|
| `walkFiles` ("{count} files") | zh-CN {count} 个文件 · zh-TW {count} 個檔案 · ja {count} 件のファイル · ko 파일 {count}개 · fr {count} fichiers · de {count} Dateien · es {count} archivos · ru {count} файл(ов) · he {count} קבצים |

`walkFiles` is a **fragment, not a sentence**: the root labels and the `(` `)` come from
`static/js/api/baseModelApi.js`, so no locale carries punctuation here (the ASCII parentheses
match the sibling `stages.process_models` count, `(5/10)`). The separate ETA element uses the
existing localized ETA strings without adding a separator. `{count}` is substituted with an already-formatted number
(`toLocaleString()`), so no locale adds its own digit grouping. "files" means the **model
files the walk looked at**, not every file on disk — the noun mirrors each locale's
`stages.count_models` rendering, and `ru` uses the `файл(ов)` form because the count ticks
live and can be any number (`notEmptyMessageCount` precedent).

### Filter count tooltips (hover text of counted chips / options / rows)

The number shown in a filter-panel chip, an All Types option or a Refresh scope row is
abbreviated from 10,000 up (above); its tooltip is **always** present and always exact, because
it also repeats the label that CSS may have ellipsized. Shape: `{name} — {count} <noun>` — the
two keys differ only in the noun, so a locale's word order for the count (ko `모델 {count}개`)
is applied once and reused. Dash follows the `sidebar.folderRoot.*Status` precedent: CJK uses
`——`, all other locales `—`. "models" reuses each locale's `loras.controls.refresh.rootModels`
noun; "recipes" uses the R4 noun in its plain plural (fr keeps `Recipes`).

| Term | Rendering |
|---|---|
| `header.filter.countTitle` ("{name} — {count} models") | zh-CN {name} —— {count} 个模型 · zh-TW {name} —— {count} 個模型 · ja {name} —— {count} 個のモデル · ko {name} —— 모델 {count}개 · fr {name} — {count} modèles · de {name} — {count} Modelle · es {name} — {count} modelos · ru {name} — {count} модел(ей) · he {name} — {count} מודלים |
| `recipes.filter.countTitle` ("{name} — {count} recipes") | zh-CN {name} —— {count} 个配方 · zh-TW {name} —— {count} 個配方 · ja {name} —— {count} 件のレシピ · ko {name} —— 레시피 {count}개 · fr {name} — {count} Recipes · de {name} — {count} Rezepte · es {name} — {count} recetas · ru {name} — {count} рецепт(ов) · he {name} — {count} מתכונים |

Both keys are passed a pre-formatted count (`formatCountExact`), so no locale adds its own
digit grouping; `ko` needs no `의` because the count follows the noun directly, as in
`rootModels`.

### First-run welcome page and fetch-status copy

The first launch gates the library scan behind a welcome page (`firstRun.*`, 30 keys): it lists
the scanned libraries with their model counts, offers the sidecar-storage choice, and starts or
defers the initial scan. The same feature series added the initialization failure state
(`initialization.error.*`), the bulk metadata fetch's rate-limit copy
(`modals.metadataFetchSummary.rateLimitedNotice`, `toast.api.metadataFetchRateLimited`), the
post-scan banner prompting the first fetch (`banners.bulkFetchPrompt.*`), the two download-modal
link errors (`modals.download.errors.linkedFile*`) and the duplicate-delete follow-ups
(`toast.duplicates.deletePartialFailed` / `.cacheUpdateFailed`).

Most of these strings are assembled from existing renderings rather than new terms:

| Term | Rendering |
|---|---|
| "Welcome to LoRA Manager" (`firstRun.title`) | byte-identical to `onboarding.languageSelection.title` in every locale |
| `firstRun.libraries.*` | the model-type names of `header.navigation.*` — zh-CN/zh-TW/ja/ko keep the **singular** `LoRA` / `Checkpoint` / `Embedding`, the Latin locales keep the plurals; `other` uses the "Other Models" `other.title` rendering |
| `firstRun.libraryStats` ("{count} models · {size}") | the "models" count shape of `loras.controls.refresh.rootModels` (ko `모델 {count}개`, ru `{count} модел(ей)`); the middle-dot separator stays verbatim |
| `estimate` scan time (`~{minutes} min`) | the `common.scanProgress.eta.minutes` abbreviation (de `Min.`, fr `min`, ru `мин`) |
| "recommended" | zh-CN 推荐 · zh-TW 建議 · ja 推奨 · ko 권장 · fr recommandé · de empfohlen · es recomendado · ru рекомендуется · he מומלץ |
| `rootMissing` ("Directory not found") | the `recipes.batchImport.directory` noun (zh-CN 目录 · zh-TW 目錄 · ja フォルダ · ko 폴더 · fr dossier · de Verzeichnis · es directorio · ru папка · he תיקייה) with the `sidebar.deleteFolderModal.missingTitle` "not found" shape |
| directory (of the centralized sidecar path) | zh-CN 目录 · zh-TW 目錄 · ja ディレクトリ · ko 디렉터리 · fr dossier · de Verzeichnis · es directorio · ru каталог · he תיקייה |
| metadata storage | zh-CN 元数据存储 · zh-TW 中繼資料儲存 · ja メタデータの保存 · ko 메타데이터 저장 · fr Stockage des métadonnées · de Metadaten-Speicherung · es Almacenamiento de metadatos · ru Хранение метаданных · he אחסון מטא-נתונים |
| rate limit (of the metadata provider) | zh-CN 速率限制 · zh-TW 速率限制 · ja レート制限 · ko 속도 제한 · fr limite de débit · de Ratenlimit · es límite de solicitudes · ru лимит запросов · he מגבלת קצב |
| bulk-fetch banner title | zh-CN 让你的模型库焕发生机 · zh-TW 讓您的模型庫煥發生機 · ja ライブラリに命を吹き込もう · ko 라이브러리에 생기를 불어넣으세요 · fr Donnez vie à votre bibliothèque · de Erwecken Sie Ihre Bibliothek zum Leben · es Dale vida a tu biblioteca · ru Вдохните жизнь в свою библиотеку · he החייה את הספרייה שלך |
| defer ("Later") / banner ("Maybe Later") | zh-CN 稍后 / 以后再说 · zh-TW 稍後 / 稍後再說 · ja 後で / また今度 · ko 나중에 / 나중에 하기 · fr Plus tard / Peut-être plus tard · de Später / Vielleicht später · es Más tarde / Quizás más tarde · ru Позже / Может быть, позже · he מאוחר יותר / אולי מאוחר יותר |

- The two rate-limit strings name the **Fetch** action in prose. Where `en` quotes it
  (`Re-run "Fetch from Civitai"`), the locale quotes its own `loras.controls.fetch.title`
  value verbatim with its UI-label quoting style (zh-CN “ ”, zh-TW/ja 「 」, ko `' '`,
  fr « … », de „ … “, es/ru/he «…») — zh-TW therefore quotes its existing
  「從 CivitAI 取得 metadata」 label rather than inventing a second rendering of it.
  `toast.duplicates.cacheUpdateFailed` quotes `loras.controls.refresh.full` the same way.
- `toast.api.metadataFetchRateLimited` keeps the en "updated {success} of {total}" clause in
  each locale's own "N of M" shape; `toast.duplicates.deletePartialFailed` mirrors
  `toast.duplicates.deleteFailed` with the `{failed}` count inserted before the `{type}` noun
  (ko puts the count after it, ja puts the count on the selected items).
- `firstRun.description`, `.sidecar.alongside.description` and `.centralized.description`
  name the sidecar files, so they use the Sidecar storage row's "sidecar" and "alongside model
  files" renderings plus the §5 "metadata" noun; the `.json` file suffix stays byte-identical.
  `firstRun.sidecar.*` is the same choice as `settings.sidecarStorage.modeOptions.*` made
  before the first scan, so the labels reuse those renderings and only the parenthetical
  changes (`(recommended)` instead of `(default)` / "centralized storage").
- `firstRun.language.label` reuses `common.language.select` (zh-CN keeps its 选择语言 verb
  label rather than introducing a second rendering of "Language").

### Workflows feature (page, folders, restore/update actions)

The Workflows page (`workflows.*`) lists the ComfyUI workflow JSON files kept in their own
library folders. **Workflow** is the §5 term per locale and never becomes a different noun;
"workflow management" is the feature name, built from that noun plus the locale's management
word (`Verwaltung` / `gestion` / `gestión` / `управление` / `ניהול`).

| Term | Rendering |
|---|---|
| Workflows (page title / nav) | zh-CN 工作流 · zh-TW 工作流 · ja ワークフロー · ko 워크플로 · fr/de/es/ru/he Workflows |
| workflow (noun in prose) | zh-CN 工作流 · zh-TW 工作流 · ja ワークフロー · ko 워크플로 · fr workflow · de Workflow · es workflow · ru workflow · he workflow |
| Workflow Management (settings toggle) | zh-CN 工作流管理 · zh-TW 工作流管理 · ja ワークフロー管理 · ko 워크플로 관리 · fr Gestion des workflows · de Workflow-Verwaltung · es Gestión de workflows · ru Управление workflow · he ניהול workflow |
| Workflow Folders / Workflow Paths | zh-CN 工作流文件夹 / 工作流路径 · zh-TW 工作流資料夾 / 工作流路徑 · ja ワークフローフォルダー / ワークフローパス · ko 워크플로 폴더 / 워크플로 경로 · fr Dossiers de workflows / Chemins de workflows · de Workflow-Ordner / Workflow-Pfade · es Carpetas de workflows / Rutas de workflows · ru Папки workflow / Пути workflow · he תיקיות workflow / נתיבי workflow |
| Open in ComfyUI (card action and context menu) | zh-CN 在 ComfyUI 中打开 · zh-TW 在 ComfyUI 中開啟 · ja ComfyUIで開く · ko ComfyUI에서 열기 · fr Ouvrir dans ComfyUI · de In ComfyUI öffnen · es Abrir en ComfyUI · ru Открыть в ComfyUI · he פתח ב-ComfyUI |
| Update from ComfyUI | zh-CN 从 ComfyUI 更新 · zh-TW 從 ComfyUI 更新 · ja ComfyUIから更新 · ko ComfyUI에서 업데이트 · fr Mettre à jour depuis ComfyUI · de Von ComfyUI aktualisieren · es Actualizar desde ComfyUI · ru Обновить из ComfyUI · he עדכן מ-ComfyUI |
| Restore Downloaded Version | zh-CN 恢复已下载版本 · zh-TW 還原已下載版本 · ja ダウンロード済みバージョンを復元 · ko 다운로드한 버전 복원 · fr Restaurer la version téléchargée · de Heruntergeladene Version wiederherstellen · es Restaurar versión descargada · ru Восстановить загруженную версию · he שחזר את הגרסה שהורדה |

- "CivitAI Workflow resources" keeps `Workflow` in Latin even in the CJK locales: it names
  CivitAI's resource type (the §2 "Other Models" rule for model-type names), not this page.
- `workflow_path` is a JSON key and stays byte-identical in every locale.
- The workflow library is a single folder (`workflow_path`), so `noPaths.*` copy is
  singular — "no workflow folder is configured", not "folders".
- `noPaths.description` points at the **Settings → Library** workflow folder input; the same
  input exists in plugin and standalone mode, so there is no mode-specific description.
  `noPaths.hint` notes that the folder is separate from ComfyUI's built-in workflow list.
  Neither mode shows a settings.json path or asks users to edit the file by hand.
- `disabled.*` mirrors `other.disabled.*` sentence by sentence ("management is off", "Enable it
  to …", "Failed to enable …"). `workflows.noPaths` keeps its own `openSettings` action and does
  not mirror the `other.noPaths.*` standalone/model-path buttons.
- Failure toasts carry `{message}` verbatim. CJK uses the full-width colon (`：`); ko and the
  Latin/Cyrillic/Hebrew locales use ASCII (fr with its space, ` : `). The `restoring` loading
  line follows each locale's existing "… in progress" shape (`recipesPathMigrating`).
- Card actions name the workflow explicitly.
  "Move Workflow to Folder": zh-CN 将工作流移动到文件夹 · zh-TW 將工作流移動到資料夾 · ja ワークフローをフォルダに移動 ·
  ko 워크플로를 폴더로 이동 · fr Déplacer le workflow vers un dossier · de Workflow in Ordner verschieben ·
  es Mover workflow a carpeta · ru Переместить workflow в папку · he העבר workflow לתיקייה.
  "Delete Workflow" (menu label *and* delete-dialog title): zh-CN 删除工作流 · zh-TW 刪除工作流 ·
  ja ワークフローを削除 · ko 워크플로 삭제 · fr Supprimer le workflow · de Workflow löschen ·
  es Eliminar workflow · ru Удалить workflow · he מחק workflow.
- The dialogs mirror each locale's model-dialog phrasing with the workflow noun: the delete
  copy follows `modals.deleteModel.message`, the bulk copy follows `modals.bulkDelete.*`
  ("Delete Multiple Workflows" / "workflows will be permanently deleted."), and the move root
  label follows `modals.moveModel.selectModelRoot` + `modals.download.selectRootDirectory`
  ("Select Workflow Root:" / "Select a workflow root directory"). The bulk move title is
  "Move {count} Workflows": zh-CN 移动 {count} 个工作流 · zh-TW 移動 {count} 個工作流 ·
  ja {count} 件のワークフローを移動 · ko {count}개의 워크플로 이동 · fr Déplacer {count} workflows ·
  de {count} Workflows verschieben · es Mover {count} workflows · ru Переместить {count} workflow ·
  he העבר {count} workflows.
- Relink toasts reuse the workflow noun ("Workflow successfully re-linked to CivitAI" /
  "… via CivitArchive") and keep each locale's existing `toast.contextMenu.relink*` shape.
- Workflows have no exclusion concept, so there is no `workflows.*` exclude/restore copy: the
  card menu, the global context menu entry and the excluded-view banner are all absent on that
  page (recipes are handled the same way).
- Page chrome names the collection, not models: the header filter panel title is
  `workflows.filter.title` ("Filter Workflows": zh-CN 筛选工作流 · zh-TW 篩選工作流 ·
  ja ワークフローをフィルタ · ko 워크플로 필터 · fr Filtrer les workflows · de Workflows filtern ·
  es Filtrar workflows · ru Фильтр workflow · he סינון workflows) and the bulk guard is
  `workflows.bulk.noSelection` ("No workflows selected"). The Recipes page mirrors this with
  `recipes.filter.title` ("Filter Recipes") and `recipes.bulk.noSelection`, following the §4
  Recipe noun per locale (配方 / 配方 / レシピ / 레시피 / Recipe / Rezept / receta / рецепт / מתכון).

### Wildcards feature (library folder, activation, resource cards)

Prompts reference a named value list through `__key__` syntax; those lists are *wildcards*, and
`wildcard` is the domain noun across the page, the nav entry, the settings toggle and the toasts.
It is not a model type or a brand, so R3 does not force Latin — but each locale fixes one
rendering and keeps it everywhere (R5):

| Term | Rendering |
|---|---|
| Wildcard(s) (noun, page title / nav) | zh-CN / zh-TW 通配符 · ja ワイルドカード · ko 와일드카드 · de Wildcard(s) · fr wildcard(s) · es comodín / comodines · ru вайлдкард(ы) · he ויילדקארד(ים) |
| Wildcard resource(s) | zh-CN 通配符资源 · zh-TW 通配符資源 · ja ワイルドカードリソース · ko 와일드카드 리소스 · de Wildcard-Ressource(n) · fr ressource(s) wildcard · es recurso(s) de comodines · ru ресурс(ы) вайлдкардов · he משאב(י) ויילדקארד |
| Wildcard key(s) / value(s) | zh-CN 通配符键 / 值 · zh-TW 通配符鍵 / 值 · ja ワイルドカードキー / 値 · ko 와일드카드 키 / 값 · de Wildcard-Schlüssel / Werte · fr clé(s) de wildcard / valeurs · es clave(s) de comodín / valores · ru ключ(и) вайлдкардов / значения · he מפתח(ות) ויילדקארד / ערכים |
| Activate / Deactivate | zh-CN 启用 / 停用 · zh-TW 啟用 / 停用 · ja 有効化 / 無効化 · ko 활성화 / 비활성화 · de aktivieren / deaktivieren · fr activer / désactiver · es activar / desactivar · ru активировать / деактивировать · he הפעל / השבת |
| Active / Inactive (filter chips) | zh-CN 已启用 / 未启用 · zh-TW 已啟用 / 未啟用 · ja 有効 / 無効 · ko 활성 / 비활성 · de Aktiv / Inaktiv · fr Actives / Inactives · es Activos / Inactivos · ru Активные / Неактивные · he פעילים / לא פעילים |
| Wildcard library folder (settings) | zh-CN 通配符库文件夹 · zh-TW 通配符庫資料夾 · ja ワイルドカードライブラリフォルダー · ko 와일드카드 라이브러리 폴더 · de Wildcard-Bibliotheksordner · fr Dossier de bibliothèque des wildcards · es Carpeta de biblioteca de comodines · ru Папка библиотеки вайлдкардов · he תיקיית ספריית ויילדקארד |

- Rendering rationale: Chinese translates it (通配符 is the established term), Japanese and Korean
  keep the loanword in kana/hangul (ワイルドカード / 와일드카드), German and French keep the loanword
  — German hyphen-compounds it like the existing `Wildcard-Muster` in
  `settings.autoOrganizeExclusions.help` (`Wildcard-Ressourcenverwaltung`,
  `Wildcard-Bibliotheksordner`, `Wildcard-Schlüssel`), French writes it lowercase (`wildcard`,
  plural `wildcards`, used as a modifier in compounds: *ressources wildcard*, *clés des
  wildcards*) — Spanish uses the native *comodín*, and Russian/Hebrew transliterate (вайлдкард /
  ויילדקארד) because the noun has to decline and pluralize in running prose (ru compounds take the
  genitive plural: *библиотека вайлдкардов*, *ключи вайлдкардов*).
- Activation is a state of a *resource*: "Activate" turns that resource's keys on for ComfyUI,
  "Deactivate" turns them off. The pair is its own verb set and does not reuse the generic
  enable/disable copy where that would read as a settings switch (zh-CN 启用/停用 for the resource
  rather than 启用/禁用; ja 有効化/無効化; ko 활성화/비활성화).
- "key" is a named wildcard entry (`characters/fantasy`), never a keyboard key or a password;
  "value(s)" is the list it resolves to. "prefix" renders as 键前缀 / 鍵前綴 / プレフィックス /
  접두사 / Schlüsselpräfix / préfixe de clé / prefijo de clave / префикс ключа / קידומת מפתח.
- Literal syntax stays verbatim: `__key__` (including the sentence in
  `wildcards.messages.unreferenceableKeys`) is byte-identical in every locale, and
  `wildcards.activation.namespacePlaceholder` keeps `characters/fantasy` — only the "e.g." part is
  localized (例如 / 例如 / 例： / 예: / z. B. / ex. / p. ej. / напр. / לדוגמה).
  `settings.folderSettings.wildcardFolderPlaceholder` is a path example and is byte-identical to
  `en.json` (§6).
- `wildcards.noPaths.description` points at **Settings → Library** and quotes that path the way
  the locale already quotes it in `other.disabled.hint`: “设置 > 库”, 「設定 > 模型庫」,
  「設定 > ライブラリ」, 설정 > 라이브러리, `Einstellungen > Bibliothek`,
  `Paramètres > Bibliothèque`, `Configuración > Biblioteca`, «Настройки > Библиотека»,
  הגדרות > ספרייה (plain, where the locale adds no quotes).
- Mode sentences: "Standalone mode" reuses the existing renderings (`Standalone-Modus`,
  `mode autonome`, `modo independiente`, `автономный режим`, `מצב עצמאי`, 独立模式 / 獨立模式,
  スタンドアロンモード, 독립 실행 모드); "ComfyUI plugin mode" follows the plugin wording of
  `settings.sidecarStorage.*` (Plugin-Modus / mode plugin / modo plugin / режим плагина /
  מצב תוסף / 插件模式 / 插件模式 / プラグインモード / 플러그인 모드).
- Failure strings carry `{message}` verbatim and follow the colon rule: full-width `：` in
  zh-CN / zh-TW / ja, ASCII `: ` in ko, de, es, ru, he and ` : ` in fr.
- Count fragments mirror the sibling modals: `wildcards.modals.bulkDelete.countMessage` is the
  continuation after a number the template renders itself, exactly like
  `modals.bulkDelete.countMessage` (通配符将被永久删除。 / 개의 와일드카드가 … /
  "wildcards will be permanently deleted."). Bulk toasts pluralize on `{count}`
  (`{count} Wildcard-Ressourcen aktiviert.`, `{count} ressources wildcard activées.`) and the
  CJK/ru/he count words follow the existing toast practice (`와일드카드 리소스 {count}개`,
  `Обновлено ресурсов: {count}`, `הופעלו {count} משאבי ויילדקארד`).
- "manual wildcards" (files dropped into the manual wildcards folder, outside the managed library)
  keeps each locale's word for manual (手动 / 手動 / 手動 / 수동 / manuell / manuel(s) /
  manual(es) / ручной / ידני), as in `wildcards.disabled.hint` and
  `settings.folderSettings.enableWildcardsHelp`.
- The card-grid redesign that replaced the standalone resource-library panel left 25 strings
  without a call site: the whole `wildcards.library.*` and `wildcards.add.*` objects, nine
  `wildcards.messages.*` toasts for the retired download/import/delete flows, plus
  `wildcards.card.values` and `wildcards.actions.delete` (the context menu uses
  `common.actions.delete`). They were removed from `en.json` and every locale
  (`sync_translation_keys.py` deletes obsolete keys). If that panel returns, its strings rendered
  "Resource Library" as 资源库 / 資源庫 / リソースライブラリ / 리소스 라이브러리 /
  Ressourcenbibliothek / Bibliothèque de ressources / Biblioteca de recursos / Библиотека
  ресурсов / ספריית משאבים.
- Two keys look unreferenced but are not: `wildcards.modals.bulkDelete.title` / `.message` /
  `.countMessage` are built at run time in `BulkManager.js` from `${keyPrefix}.*`. And
  `wildcards.standaloneNotice` really is unused — it is kept because it documents the
  standalone-mode limitation and reads like a missing render rather than dead copy.
- `wildcards.actions.activateWithOptions` ends with ASCII `...` (the "opens a menu" marker), not
  U+2026.

### Auto-organize preview feature (dry-run dialog)

The bulk auto-organize flow can preview a run before anything moves: a scope line
(`{scope} · {count} models`), Will move / Skipped / Issues stat cards, one tab per list (Moves,
Skipped, Issues) with search and `{from}–{to} of {total}` pagination, the organization rule
(path template or flat structure) and a footnote saying execution re-plans from the library's
current state. The dialog borrows its vocabulary instead of introducing new nouns: "Skipped"
from `modals.sidecarMigrationResult.statSkipped`, "Copy Report" from
`modals.rematchSummary.copyReport`, "Location" from `modals.model.metadata.location`, "Flat
Structure" from `settings.downloadPathTemplates.templateOptions.flatStructure`, and
auto-organize from `settings.sections.autoOrganize` / `loras.bulkOperations.autoOrganizeProgress`.

| Term | Rendering |
|---|---|
| `statWillMove` ("Will move") | zh-CN 待移动 · zh-TW 待移動 · ja 移動予定 · ko 이동 예정 · fr À déplacer · de Zu verschieben · es Por mover · ru Будет перемещено · he יועברו |
| `statIssues` ("Issues") | zh-CN 问题 · zh-TW 問題 · ja 問題 · ko 문제 · fr Problèmes · de Probleme · es Problemas · ru Проблемы · he בעיות |
| `movesTab` ("Moves") | zh-CN 移动 · zh-TW 移動 · ja 移動 · ko 이동 · fr Déplacements · de Verschiebungen · es Movimientos · ru Перемещения · he העברות |
| "planned move collision" (reason chip) | zh-CN 计划移动冲突 · zh-TW 計畫移動衝突 · ja 移動計画の衝突 · ko 이동 계획 충돌 · fr Collision de déplacements prévus · de Kollision geplanter Verschiebungen · es Colisión de movimientos previstos · ru Конфликт запланированных перемещений · he התנגשות בהעברות מתוכננות |
| "outside library roots" (reason chip) | zh-CN 库根目录之外 · zh-TW 模型庫根目錄之外 · ja ライブラリルート外 · ko 라이브러리 루트 밖 · fr En dehors des racines de la bibliothèque · de Außerhalb der Bibliotheks-Stammverzeichnisse · es Fuera de las raíces de la biblioteca · ru Вне корней библиотеки · he מחוץ לשורשי הספרייה |
| "cross-category move" (reason chip) | zh-CN 跨类别移动 · zh-TW 跨類別移動 · ja カテゴリ間の移動 · ko 카테고리 간 이동 · fr Déplacement entre catégories · de Kategorieübergreifende Verschiebung · es Movimiento entre categorías · ru Перемещение между категориями |

- The ten `reasons.*` chips are **fragments, not sentences**: they sit next to the model name
  in a small badge, so no locale adds a trailing period and each keeps the source's short
  phrasing (`already_organized` reuses the locale's own "organized" verb).
- `pageStatus` keeps the source's en dash (`{from}–{to} of {total}`) but the locale's own "N of
  M" shape: zh `第 {from}–{to} 项，共 {total} 项`, zh-TW `第 … 項，共 … 項`,
  ja `{total} 件中 {from}–{to} 件`, ko `전체 {total}개 중 {from}–{to}번째`, fr `… sur …`,
  de `… von …`, es `… de …`, ru `… из …`, he `… מתוך …`.
- `scope` keeps the middle dot `·` verbatim; its label is the locale's word for the range of
  affected models (zh-CN 范围 · zh-TW 範圍 · ja 対象 · ko 범위 · fr Périmètre · de Umfang ·
  es Alcance · ru Область · he היקף), and the two values it can receive are the locale's
  "selected models" / "all models" (`scopeSelected` / `scopeAll`, mirroring
  `modals.rematchSummary.scope_bulk` / `.scope_global`).
- "library root" composes each locale's existing library + root nouns (zh-CN 库根目录 ·
  zh-TW 模型庫根目錄 · ja ライブラリルート · ko 라이브러리 루트 · fr racine de la bibliothèque ·
  de Bibliotheks-Stammverzeichnis · es raíz de la biblioteca · ru корень библиотеки ·
  he שורש הספרייה). German keeps the hyphenated `Stammverzeichnis` compound used by
  `sidebar.modelRoot`; do not substitute a bare "Wurzel".
- `apply` is the locale's plain organize verb plus the count (zh 整理 · ja 整理 · ko 정리 ·
  fr Organiser · de Organisieren · es Organizar · ru Организовать · he ארגן); the disabled
  `noMoves` label negates the same verb. `copyReport` and `retry` stay byte-identical to their
  sibling keys in `modals.rematchSummary` / `initialization.error`.

### Duplicates manager (keeper controls and deletion safeguards)

The duplicates view (models and recipes share `DuplicatesViewManager`) selects cards for
deletion, deletes the selection as one undoable batch, and asks for explicit acknowledgement
when the selection would empty whole groups. The copy reuses the existing duplicate nouns
(`duplicates.found`, `recipes.duplicates.*`) and the folder sidebar's **copy** row (§2,
"Multi-root folder operations"); only the keeper button and the toolbar label are new surface.

| Term | Rendering |
|---|---|
| keep this (per-card button) | zh-CN 保留此项 · zh-TW 保留此項 · ja これを保持 · ko 이 항목 유지 · fr Garder cet élément · de Dieses behalten · es Mantener este elemento · ru Оставить этот элемент · he שמור פריט זה |
| keep latest versions (banner button) | zh-CN 保留最新版本 · zh-TW 保留最新版本 · ja 最新バージョンを保持 · ko 최신 버전 유지 · fr Garder les dernières versions · de Neueste Versionen behalten · es Mantener versiones más recientes · ru Оставить последние версии · he שמור גרסאות אחרונות |
| verify all hashes (banner button) | zh-CN 验证所有哈希 · zh-TW 驗證所有雜湊 · ja すべてのハッシュを検証 · ko 모든 해시 검증 · fr Vérifier tous les hash · de Alle Hashes verifizieren · es Verificar todos los hashes · ru Проверить все хеши · he אמת את כל ה-hashes |
| delete selected duplicates (dialog title) | zh-CN 删除已选重复项 · zh-TW 刪除所選重複項 · ja 選択した重複を削除 · ko 선택한 중복 삭제 · fr Supprimer les doublons sélectionnés · de Ausgewählte Duplikate löschen · es Eliminar los duplicados seleccionados · ru Удалить выбранные дубликаты · he מחק כפילויות נבחרות |
| exit duplicates (toolbar button) | zh-CN 退出重复项 · zh-TW 離開重複項 · ja 重複を終了 · ko 중복 종료 · fr Quitter les doublons · de Duplikate beenden · es Salir de duplicados · ru Выйти из дубликатов · he צא מכפילויות |
| item (a selected card) | reuse the undo copy: zh-CN 项目 · zh-TW 項目 · ja 項目 · ko 항목 · fr élément · de Element · es elemento · ru элемент · he פריט |

- `modals.deleteDuplicates.countMessage` is the continuation after the count span the template
  renders (same shape as `modals.bulkDelete.countMessage`), so it starts with the plural noun
  that follows the number. It quotes the Undo action with each locale's UI-label quoting style
  and reuses `toast.undo.action` (zh-CN “撤销”, zh-TW/ja 「復原」/「元に戻す」, ko '실행 취소',
  fr « Annuler », de „Rückgängig“, es «Deshacer», ru «Отменить», he «בטל»).
- `emptyGroupsWarning` carries `{count}` — the number of duplicate **groups** the selection
  would empty, not the number of selected items — and keeps the group noun of
  `duplicates.found`. `emptyGroupsConfirm` is the acknowledgement checkbox that enables the
  delete button; it is a full sentence with a period in every locale.
- `duplicates.deleting` is the loading line; it follows the count-with-verb shape of
  `toast.models.bulkUnfavoriteUpdating` (de "Lösche {count} …", fr "Suppression de {count} …",
  es "Eliminando {count} …", ru "Удаление {count} …", zh "正在删除 {count} …").
- `duplicates.exitDuplicates` replaces the "Find Duplicates" toolbar label while duplicate mode
  is on; the banner's `duplicates.exitMode` button is a separate, unchanged string. Keep it
  short — it is a toolbar label.
- `duplicates.noGroups` is the models page's empty state once the last group is resolved; the
  recipes page keeps `recipes.duplicates.noGroups`, which describes the matching basis instead.
- `duplicates.verifyAll` is the banner label and `verifyAllTooltip` says the SHA256 is
  recalculated from each file's full contents (SHA256 stays Latin; "hash" follows the §5
  rendering of each locale). `duplicates.verifyingAll` carries `{done}`/`{total}` and keeps
  the "N/M groups" progress shape with each locale's progressive verb form. The toasts reuse
  the duplicate-group noun of `duplicates.found`; `verificationAllMismatch` counts **files**
  in `{count}` (the `verificationCompleteMismatch` shape) while `verificationAllComplete` /
  `.verificationAllFailed` / `.verificationAllCancelled` count **groups**, so the two counts
  never share a key. The cancellation toast says the run stopped early, not that it failed.

### Precision override feature (weight precision / quantization level)

Precision is stored as `quantization` (`FP8`, `NVFP4`, `INT8`, `Q4_K_M`, …) with a
`quantization_source` of `auto` or `manual`. The card footer's quant badge and the context
menu's **Edit Precision** entry open one editor popover (`QuantizationEditor.js`); a manual
value is relink- and rescan-proof, and the badge's hover text says so (`quantManual`, identical
to `precisionManualHint`). The editor's strings live under `modals.model.*` because that is
where the popover was designed to hang, even though the visible entry points are the card and
the context menu. The source keeps two nouns on purpose: the editor surface says **Precision**,
while the older layout setting `settings.layoutSettings.showQuantizationOnCard` stays
**Quantization** because it names the badge itself — do not merge them in `en.json`.

| Term | zh-CN | zh-TW | ja | ko | fr | de | es | ru | he |
|---|---|---|---|---|---|---|---|---|---|
| Precision | 精度 | 精度 | 精度 | 정밀도 | Précision | Präzision | Precisión | Точность | דיוק |
| Auto (automatic detection) | 自动 | 自動 | 自動 | 자동 | Auto | Auto | Auto | Авто | אוטומטי |
| Reset to Auto (editor button) | 重置为自动 | 重設為自動 | 自動に戻す | 자동으로 재설정 | Réinitialiser sur Auto | Auf Auto zurücksetzen | Restablecer a Auto | Сбросить на «Авто» | החזר לאוטומטי |

- `precisionAuto` is the input **placeholder** (the field holds the current value, and the hint
  below it marks a manual one), so it reuses each locale's `header.theme.auto` rendering.
- The manual hint reuses the locale's existing **relink** and **scan** verbs instead of
  inventing per-feature ones: fr relier à nouveau / analyser, de erneutes Verknüpfen / Scannen,
  es volver a vincular / escanear, ru пересвязывание / сканирование, he קישור מחדש / סריקה
  חוזרת, ja 再リンク / 再スキャン, ko 다시 연결 / 다시 스캔, zh 重新关联 / 重新扫描 (zh-TW
  重新連結 / 重新掃描).
- Both `editPrecision` labels read the same in every locale: CJK has no capitalisation to carry
  the source's Title/sentence-case split, and the Latin and Hebrew locales sentence-case this
  action anyway.
- The toasts follow the sibling `baseModelUpdated` / `baseModelUpdateFailed` shapes.

### Model sampling presets feature (recommended / custom sampling parameters)

The model modal's sampling preset section shows a **Recommended** preset inferred from the
sampling metadata embedded in the model's example images, or a **Custom** one the user edits and
saves into the model's metadata; either can be pushed into a ComfyUI workflow. There are only
four fields: Steps / CFG / Sampler / Scheduler. The sampler and scheduler **values** are
ComfyUI's own internal names (`euler`, `dpmpp_2m_sde`, `karras`, …) and are never translated —
only the field labels are. "Steps", "Sampler" and "Scheduler" follow ComfyUI's own terminology
in each locale (zh-CN 步数/采样器/调度器, zh-TW 步數/取樣器/排程器, ja ステップ数/サンプラー/
スケジューラー, ko 스텝 수/샘플러/스케줄러, es Pasos/Muestreador/Programador, fr Étapes/
Échantillonneur/Planificateur), while de keeps the SD-community loanwords `Sampler` /
`Scheduler`, and `CFG` is Latin in every locale.

| Term | Rendering |
|---|---|
| sampling preset (section title) | zh-CN 采样预设 · zh-TW 取樣預設 · ja サンプリングプリセット · ko 샘플링 프리셋 · fr Préréglage d'échantillonnage · de Sampling-Voreinstellung · es Preajuste de muestreo · ru Пресет сэмплинга · he קביעה מראש לדגימה |
| recommended / custom (mode buttons) | zh-CN 推荐 / 自定义 · zh-TW 建議 / 自訂 · ja 推奨 / カスタム · ko 권장 / 사용자 지정 · fr Recommandé / Personnalisé · de Empfohlen / Benutzerdefiniert · es Recomendado / Personalizado · ru Рекомендуемый / Пользовательский · he מומלץ / מותאם אישית |
| Steps / CFG / Sampler / Scheduler (field labels) | zh-CN 步数 / CFG / 采样器 / 调度器 · zh-TW 步數 / CFG / 取樣器 / 排程器 · ja ステップ数 / CFG / サンプラー / スケジューラー · ko 스텝 수 / CFG / 샘플러 / 스케줄러 · fr Étapes / CFG / Échantillonneur / Planificateur · de Schritte / CFG / Sampler / Scheduler · es Pasos / CFG / Muestreador / Programador · ru Шаги / CFG / Сэмплер / Планировщик · he שלבים / CFG / דוגם / מתזמן |
| Send Preset to Workflow (tooltip) | zh-CN 发送预设到工作流 · zh-TW 傳送預設到工作流 · ja プリセットをワークフローに送信 · ko 프리셋을 워크플로로 보내기 · fr Envoyer le préréglage au workflow · de Voreinstellung an Workflow senden · es Enviar el preajuste al workflow · ru Отправить пресет в Workflow · he שלח קביעה מראש ל-Workflow |

- The two mode buttons sit in one segmented control, so **Recommended** / **Custom** are the
  adjectives that fit the header, not the "Recommended preset" sentence.
- The action button is mode-aware: in recommended mode `saveRecommended` /
  `savedRecommended` / `saveRecommendedFailed` cover editing the recommended preset in place,
  and `restoreField` / `restoreAll` revert to the inferred value, with `restoreFieldValue`
  carrying that value in the tooltip (`{value}`). In custom mode `saveCustom` is
  byte-identical to `common.actions.save`, while `update` uses each locale's imperative
  update verb (Mettre à jour, Aktualisieren, Actualizar, Обновить, עדכן) instead of the
  `modelCard.badges.update` badge noun, because the button overwrites an existing custom
  preset.
- `editedFields` (`{count}`) is a status-line fragment, not a sentence; it is appended after
  the inference status with ` · ` in every locale.
- `sendStandalone` is byte-identical to `toast.general.cannotInteractStandalone` in every
  locale (same sentence, same action).
- `inferred` / `inferredPartial` carry `{count}` = the number of example images that had
  sampling metadata. ru attaches the count in parentheses
  (`… в примерах изображений ({count})`) so the number never has to govern the image noun;
  ja/ko put the count before the noun (例画像 {count} 枚 / 예시 이미지 {count}개).
- The status line under the header is a fragment, not a sentence (`customSaved` holds
  "this model's metadata" with the §5 metadata noun). `saving` is the button's busy label and
  keeps the ASCII `...` of `common.status.loading`.

### Browser extension promotion

The permanent About/Support entries and shared introduction dialog promote the optional
**LM Civitai Extension**. The product name stays byte-identical in every locale, while the
site brand in surrounding prose is **CivitAI**. Recipe and Workflow follow the established
per-locale terms above. The trial note must retain all three facts: the 7-day full-feature
trial, the valid Supporter license required for continued use, and LoRA Manager's core
features not requiring the extension.

| Term | Rendering |
|---|---|
| extension (browser companion) | zh-CN 扩展 · zh-TW 擴充功能 · ja 拡張機能 · ko 확장 기능 · fr extension · de Erweiterung · es extensión · ru расширение |
| Supporter license | zh-CN 支持者许可证 · zh-TW 支持者授權 · ja サポーターライセンス · ko 서포터 라이선스 · fr licence Supporter · de Supporter-Lizenz · es licencia de Supporter · ru лицензия Supporter |
| Required Components | zh-CN 必需组件 · zh-TW 必要元件 · ja 必須コンポーネント · ko 필수 구성 요소 · fr composants requis · de erforderliche Komponenten · es componentes necesarios · ru необходимые компоненты |
| download queue | zh-CN 下载队列 · zh-TW 下載佇列 · ja ダウンロードキュー · ko 다운로드 대기열 · fr file d’attente de téléchargement · de Download-Warteschlange · es cola de descargas · ru очередь загрузок |

`connectedVersion` preserves `{version}` verbatim and the ` · v` separator. Statuses such as
French/Spanish *Connectée* and *Installée* agree with the feminine noun for extension.

### Trigger-word glosses (ComfyUI tag widget)

The ComfyUI tag widget can show a read-only "meaning" beside each trigger word: a short
translation resolved through Google Translate for the configured target language. The value is
displayed only — the trigger word, the workflow value and the generated prompt are never
rewritten — and the whole toolbar is hidden when the effective target language is `en`. These
strings live in the ComfyUI catalog (`locales/<lang>/main.json`) only; there is no web-UI copy.

| Term | Rendering |
|---|---|
| trigger word (reused noun) | zh-CN 触发词 · zh-TW 觸發詞 · ja トリガーワード · ko 트리거 단어 · fr mot-clé · de Trigger Word · es palabra de activación · ru триггерное слово |
| meaning (the gloss) | zh-CN 含义 · zh-TW 含義 · ja 意味 · ko 의미 · fr signification · de Bedeutung · es significado · ru значение |
| show meanings / hide meanings (toolbar toggle) | zh-CN 显示含义 / 隐藏含义 · zh-TW 顯示含義 / 隱藏含義 · ja 意味を表示 / 意味を非表示 · ko 의미 표시 / 의미 숨기기 · fr Afficher les significations / Masquer les significations · de Bedeutungen anzeigen / Bedeutungen ausblenden · es Mostrar significados / Ocultar significados · ru Показать значения / Скрыть значения |
| view meaning (context menu, one tag) | zh-CN 查看含义 · zh-TW 查看含義 · ja 意味を見る · ko 의미 보기 · fr Voir la signification · de Bedeutung anzeigen · es Ver significado · ru Просмотреть значение |
| resolve again (popover retry button) | zh-CN 重新获取 · zh-TW 重新取得 · ja もう一度取得 · ko 다시 확인 · fr Rechercher à nouveau · de Erneut ermitteln · es Obtener de nuevo · ru Определить заново |
| gloss target language (settings entry) | zh-CN 触发词含义的目标语言 · zh-TW 觸發詞含義的目標語言 · ja トリガーワードの意味の翻訳先言語 · ko 트리거 단어 의미 대상 언어 · fr Langue cible des significations des mots-clés · de Zielsprache für Trigger-Word-Bedeutungen · es Idioma de destino de los significados de activación · ru Целевой язык значений триггерных слов |
| gloss provider (settings entry) | zh-CN 触发词含义提供商 · zh-TW 觸發詞含義提供者 · ja トリガーワードの意味のプロバイダー · ko 트리거 단어 의미 제공자 · fr Fournisseur des significations des mots-clés · de Anbieter für Trigger-Word-Bedeutungen · es Proveedor de los significados de palabras de activación · ru Поставщик значений триггерных слов |
| Trigger Gloss (settings group heading) | zh-CN 触发词含义 · zh-TW 觸發詞含義 · ja トリガーワードの意味 · ko 트리거 단어 의미 · fr Significations des mots-clés · de Trigger-Word-Bedeutungen · es Significados de palabras de activación · ru Значения триггерных слов |
| AI Provider (the web-UI setting the error copy points at) | zh-CN AI 提供商 · zh-TW AI 提供者 · ja AI プロバイダー · ko AI 제공자 · fr fournisseur d'IA · de KI-Anbieter · es proveedor de IA · ru поставщик ИИ |
| translation service (Google Translate or the AI provider) | zh-CN 翻译服务 · zh-TW 翻譯服務 · ja 翻訳サービス · ko 번역 서비스 · fr service de traduction · de Übersetzungsdienst · es servicio de traducción · ru сервис перевода |
| rate limited (provider answered 429) | zh-CN 速率限制 · zh-TW 速率限制 · ja レート制限 · ko 속도 제한 · fr limite de débit · de Ratenlimit · es límite de solicitudes · ru лимит запросов |
| proxy | zh-CN 代理 · zh-TW 代理 · ja プロキシ · ko 프록시 · fr proxy · de Proxy · es proxy · ru прокси |
| group member count (`groupActiveCount`) | reuses each locale's `loraManager.widget.activeCountOn` rendering verbatim: zh-CN {active}/{total} 已启用 · zh-TW {active}/{total} 已啟用 · ja {active}/{total} 有効 · ko {active}/{total} 켜짐 · fr {active}/{total} activés · de {active}/{total} aktiv · es {active}/{total} activos · ru {active}/{total} включено |

- `glossSource` is the bare label (Quelle / Origen / Source / ソース / 소스 / Источник / 来源 /
  來源) because the caller appends ASCII `: Google Translate · <target>`; **Google Translate**
  stays Latin (R3).
- `glossLoading` (the busy label and the screen-reader status) keeps the ASCII `...` used by
  every other loading string in this catalog, even though the English source still carries U+2026.
- `glossSameText` ("same as the original trigger word") is shown when the provider returns the
  source text unchanged; it must reuse each locale's trigger-word noun from the table above.
- `glossShortUnavailable` is the inline chip fallback and must stay short; `glossUnavailable` /
  `glossUnknown` are the popover sentences (no reliable meaning, plus the "model-specific
  trigger word" advice).
- `glossUnavailableCount` is a fragment with `{count}` that is appended to the group summary and
  joined with ` / `; it is not a sentence (ja/ko put the count first, 件は意味なし / 개는 의미 없음).
- The four provider-error strings are status sentences, not fragments: they keep the
  imperative that tells the user what to do next (`Configurez` / `Konfigurieren Sie` /
  `请…`), and the register follows each catalog (`Sie`, `vous`, `tú`, `请`).
- `groupActiveCount` is the same `{active}/{total}` fragment as the LoRA row's
  `widget.activeCountOn`, so the word for "on/enabled" must match that key exactly; only the
  English source differs ("active" vs "on").
- The settings entry's 14 option labels are language names rendered **in the UI language**
  (e.g. de Japanisch, zh 日语), not endonyms; only the label is translated — the stored values
  (`ui`, `zh-CN`, `ja`, …) and the list itself never change. "Follow ComfyUI language" keeps
  **ComfyUI** Latin.
- The provider settings entry has two option labels: **Google Translate** stays Latin (R3) and
  "AI Provider" reuses each locale's noun from the table above; the stored values (`google`,
  `ai`) never change.

---

## 3. Cross-cutting confusion hot-spots (must-fix list)

All items below were **resolved** in the 2026-08 sweep — treat them as a regression
watch-list: do not reintroduce these renderings.

1. **Checkpoint rendered as a literal security/road checkpoint** — fr, es, ru, he, zh-CN,
   zh-TW all had 4–6 keys in the `statistics.*` domain reading as "control point"; reverted
   to "Checkpoint".
2. **"recipe" variants that break the one-noun rule** — fr "recette" → "Recipe", zh
   食谱/食譜 → 配方, de/ja/ru leftover English "Recipe" translated.
3. **ko `header.filter.tagLogicAny`** — was inverted ("모든 태그 일치 (OR)") and identical
   to `tagLogicAll`; now "어느 하나의 태그와 일치 (OR)".
4. **ja `modals.model.versions.actions.viewLocalTooltip`** — was the stale "近日対応予定"
   ("coming soon"); all 9 locales now describe the actual action.
5. **Stale help texts** — `settings.downloadSkipBaseModels.help`,
   `settings.aiProvider.apiBaseHelp`, `settings.hideEarlyAccessUpdates.help` retranslated
   in all locales to the current `en.json` wording.
6. **en.json source bugs** (fixed in source, then mirrored):
   - "Civitai" → "CivitAI" brand casing (values only; key names `relinkCivitai` etc. keep
     their lowercase form and must not be renamed)
   - `modals.relinkCivitai.helpText.format4` "CivitArchive" typo → "CivArchive"
   - `zh-CN recipes.controls.import.downloadLocationPreview` invented `{path}` removed

---

## 4. Placeholder contract deviations (current)

`{...}` token sets must match `en.json` per key. All deviations found in the 2026-08 sweep
were fixed, with one *intentional* exception:

**`toast.settings.mappingsUpdated`** — the caller passes a hardcoded English inflection
(`plural: count !== 1 ? 's' : ''`). Languages that cannot build a plural by appending that
`s` (zh-CN/zh-TW, ja, ko, de, ru, he) **drop `{plural}`** and render a count-friendly form
(`({count})` or a measure word); fr and es keep it (`mappage{plural}`, `mapeo{plural}`).

```python
# keep a copy of this rule next to the key if it ever moves:
#   fr/es:  "... ({count} mappage{plural})"
#   de/ru/he: "... ({count})"
#   zh-CN: "（{count} 条映射）" / zh-TW: "（{count} 個對應）" / ja: "（{count} マッピング）"
```

Do NOT add `{...}` tokens the source lacks (the caller will not supply them, and the literal
text renders in the UI), and do NOT rename source tokens (`{typePlural}` stays `{typePlural}`).

---

## 5. One term, one rendering — offender matrix

Cross-locale summary of §2 inconsistencies. "✓" = already consistent. All ✗ cells were
resolved in the 2026-08 sweep; the row shows the single rendering now in force per locale.

| Term | fr | de | es | ru | he | ja | ko | zh-CN | zh-TW |
|---|---|---|---|---|---|---|---|---|---|
| recipe | Recipe | Rezept | receta | рецепт | מתכון | レシピ | 레시피 | 配方 | 配方 |
| Checkpoint | Checkpoint | Checkpoint | Checkpoint | Checkpoint | Checkpoint | Checkpoint | Checkpoint | Checkpoint | Checkpoint |
| Embedding | Embedding | Embedding | Embedding | Embedding | Embedding | Embedding | Embedding | Embedding | Embedding |
| prompt | Prompt | Prompt | prompt | промпт | פרומפט | プロンプト | 프롬프트 | 提示词 | 提示詞 |
| base model | modèle de base | Basismodell | modelo base | базовая модель | מודל בסיס | ベースモデル | 베이스 모델 | 基础模型 | 基礎模型 |
| preset | préréglage | Voreinstellung | preajuste | пресет | קביעה מראש | プリセット | 프리셋 | 预设 | 預設 |
| workflow | Workflow | Workflow | workflow | Workflow | workflow | ワークフロー | 워크플로 | 工作流 | 工作流 |
| hash | hash | Hash | hash | хеш | hash | ハッシュ | 해시 | 哈希 | 雜湊 |
| metadata | métadonnées | Metadaten | metadatos | метаданные | מטא-נתונים | メタデータ | 메타데이터 | 元数据 | 中繼資料 |
| tags | Tags | Tags | etiquetas | теги | תגיות | タグ | 태그 | 标签 | 標籤 |
| duplicates | en double | Duplikate | duplicados | дубликаты | כפילויות | 重複 | 중복 | 重复项 | 重複項 |
| bulk | groupé | Massen- | por lotes | пакетный | בכמות גדולה | 一括 | 일괄 | 批量 | 批量 |

Watch: ja/ko keep the model-type names **Checkpoint/Embedding** and `Diffusion Model` in
Latin (consistent with their model-type sections) — do not transliterate them as
チェックポイント/체크포인트.

---

## 6. Untranslated English leftovers (status)

Values byte-identical to `en.json` that are actual UI sentences are bugs (brand names and
URL placeholders are the exception). As of the 2026-08 sweep, **all previously untranslated
blocks are translated** in every locale: `recipes.batchImport.*` + `toast.recipes.batchImport*`
(fr/de/es/ru/he/ja/ko), `banners.communitySupport.*`, `modals.model.license.*`,
`globalContextMenu.fetchMissingLicenses.*`, the `doctor.*` issue/action/label subset,
`toast.api.moveFailed`, `settings.extraFolderPaths.restartRequired`, `toast.recipes.recipeSaved`,
`sidebar.dragDrop.moveUnsupported`, `checkpoints.modelTypes.diffusion_model`
(ja/ko keep the English loanword), `initialization.recipes.title`.

The only values that remain intentionally identical to `en.json` are non-translatable:
URL/path placeholders (`https://…`, `C:/…`), numeric presets (`5 (1080p), 6 (2K), 8 (4K)`),
example token lists (`character, concept, style(toon|toon_style)`), service/provider names
(`CivitAI → CivArchive → Archive DB`), model-type names (`settings.priorityTags.modelTypes.*`,
`settings.folderSettings.subTypeVae` … `subTypeControlnet` — see §2), and the external playlist
title (`help.updateVlogs.playlistTitle`, de: translated to "LoRA Manager-Update-Playlist").

Rule for `uiHelpers.workflow.noPromptTargets`: the second line (`Mark as → Send Prompt
Target`) quotes literal ComfyUI context-menu items — keep those menu labels in English in
every locale because that is what the user actually sees in ComfyUI.

License labels (`modals.model.license.*`): the restriction labels are now translated in all
locales (the sibling `creditRequired` has always been translated).

---

## 7. Workflow for agents and translators

### Adding a new UI string
1. Add the key to `locales/en.json` only.
2. Run `python scripts/sync_translation_keys.py` — it inserts the key into every other
   locale file (as a `[TODO: Translate]` placeholder) preserving formatting. It also refreshes
   the embedded English of a placeholder whose source was reworded.
3. **During feature development, stop here.** While the UI copy is still in flux, leave the
   `[TODO: Translate]` placeholders as-is — translating churning strings into every locale is
   wasted work. Placeholders are a normal intermediate state, not a bug.
4. Once the wording is final and the feature owner explicitly asks for translations,
   translate **all** pending `[TODO: Translate]` keys in every **maintained** locale (not just
   the latest feature's), applying §1–§3 (placeholders verbatim, Recipe rule, term maps,
   register). Skip the community-maintained locales listed at the top of this document — their
   placeholders are permanent and render as English.
   Find pending keys with: `grep -c "TODO: Translate" locales/*.json`
5. If the new string contains new terminology, extend §2 tables (maintained locales only).

### Fixing a translation bug
1. Locate the key (dotted path) in the relevant locale file.
2. Check the corresponding `en.json` value and the actual caller (grep `static/js` or
   `web/comfyui` for the key) to learn which placeholders are passed.
3. Fix trivially; for normalization sweeps (e.g. "recette" → "Recipe"), do it file-wide for
   the offending keys only — do not touch unrelated lines.
4. If the bug is in `en.json` itself (R9), fix the source first, then re-sync and update all
   maintained locales.

### WebUI rewrite batch — completed 2026-12-27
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

### Verification
```bash
pytest tests/i18n                     # key parity, layout, sync refresh, placeholder fallback
python scripts/sync_translation_keys.py --dry-run   # shows which keys would change; add --verbose for per-key detail
npm test                           # frontend tests incl. i18n helpers
```

`pytest tests/i18n` only checks structure. Quality conventions in this document are not
machine-enforced — a human/agent review pass is required.

### Anti-patterns checklist
- [ ] Placeholders `{x}` / `{{x}}` differ from `en.json`
- [ ] Same source term translated 2+ ways in the same file (see §5)
- [ ] "Checkpoint" became a literal checkpoint; "recipe" became menu/prescription/food-cookbook
- [ ] Brand names translated or transliterated (LoRA, CivitAI, ComfyUI, …)
- [ ] Latin locale using full-width `：（）`; fr using `"` as apostrophe
- [ ] Mixed 你/您, du/Sie, tú/usted
- [ ] Full English sentences left behind (see §6)
- [ ] Register/typos/mojibake; source string is stale vs `en.json` (compare semantics, not
  just words)
