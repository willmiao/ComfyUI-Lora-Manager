# `/loras` page parity matrix and phased completion plan

Status: **proposal for review — no business code changed**. Prepared after a
read-only audit of classic `/loras` (`static/js/`, `templates/`, `py/routes/`) and
the Vue SPA (`webui/src/`) on branch `feature/webui-rewrite`.

Companion canvas: Open Artifacts design **LoRA Manager WebUI 重设计 · 工作台方案**
(`art_0mxy23euha0e51f0c5c61ffea`), page `screens` ("界面设计"), new artboards
**16–27** appended below the existing artboards in clear space. Existing boards
(`Main` 01, `Explore` 02, `Select` 04, `DetailImport` 13, `DetailStates` 15, …)
are untouched.

Scope: the `/loras` page and every modal, drawer, popover, context menu, bulk
action, detail-sheet action and background task that starts from it. Other pages
(Recipes, Checkpoints, Embeddings, Other, Workflows, Wildcards, Statistics,
full Settings/Doctor/Help pages) stay out of scope except where a shared surface
(Download Wizard, Task Dock, app self-update modal) is entered from `/loras`.

## 1. Ground rules discovered during the audit (read before prioritizing)

Several "obvious gaps" from a surface scan turn out to be non-gaps or traps:

1. **Search fields, fuzzy and `Ctrl/Cmd+F` are already Done.** SPA `AppHeader`
   implements all 5 scope chips (`filename`, `modelname`, `tags` default on;
   `creator`, `triggerWords` opt-in), ≥1-field validation, `loras_search_prefs`
   storage in classic's exact `{options}` shape, `fuzzy=true` and `Ctrl/Cmd+F`.
   (An earlier quick grep misread the constant defaults in `api/lora.ts`.)
2. **Alphabet bar is dormant in classic itself.** `alphabet_bar.html` is **not
   included** by `templates/loras.html`, `base.html` or any template, and its CSS
   is not imported. Live classic `/loras` renders no letter bar and binds no
   `Alt+letter` shortcuts; Roadmap-3 also explicitly excluded alpha navigation.
   **Recommendation: do not build for parity (`N/A`).**
3. **`view-mode-tree` / `view-mode-list` are sidebar folder modes, not card-grid
   layouts.** Tree = nested folder tree; List = flat list of relative folder
   paths (`LS:loras_displayMode` = `'tree'|'list'`, default `'tree'`). List mode
   forces `recursive=false` and disables the recursive toggle and Collapse All.
   Card layout is grid-only in both classic and SPA.
4. **`group_by_model` is backend version deduplication, not group headers.** It
   returns one representative card per CivitAI `modelId` (and `base_model` when
   `version_grouping==='same_base'`) with `version_count`. Its companion UI is a
   card `"N versions"` link that opens **View Local Versions (VLM)** mode
   (`civitai_model_id` query + sort `version_id:desc` + removable banner chip).
5. **Classic `preview` card menu item opens the OS example-images folder**, not
   MediaViewer. Its handler honors `example_images_open_mode` (`system`,
   `clipboard`, `uri_template`). Card footer folder icon instead probes
   `GET /api/lm/has-example-images?model_hash=` and either opens the folder or
   opens `#exampleAccessModal` (Download remote examples vs Import custom examples).
6. **There is no single "Edit metadata" form in classic.** Editing is inline
   per-field pencils inside the model modal (`model_name`, `civitai.name`,
   `file_name` via `/rename`, `base_model`, `tags`, `notes`, `usage_tips`,
   `trainedWords`, `creator`) plus small popovers on card/menu (`quantization`,
   `preview_nsfw_level`) and relink modals. A consolidated Edit drawer in SPA is
   a deliberate UX upgrade, not a 1:1 clone.
7. **Recipes-only features are often misattributed to LoRAs:**
   - `batch_import_modal.html` / `BatchImportManager` = **Recipes batch import**
     (`/api/lm/recipes/batch-import/*`), not LoRA safetensors import. On `/loras`
     local model discovery is simply **scan** (`GET /api/lm/loras/scan`).
   - `rematch-metadata` / `reimport-metadata` bulk actions and `rematch-recipes`
     are **recipes/embeddings** only (`BulkManager.actionConfig.loras` omits them).
   - `BulkMissingLoraDownloadManager` (`download-missing-loras`) downloads LoRAs
     *referenced by selected recipes*, not model updates; hidden on `/loras`.
   - `activate-all` / `deactivate-all` are wildcard-only.
   - Classic has **no bulk "download all updates" action** and **no "switch active
     version" button** (local versions are separate `.safetensors` files/cards).
8. **Backend queue/progress traps to design around:**
   - `/ws/batch-import-progress` is allowlisted in request security and dialed by
     recipe JS, but **not registered** in aiohttp (404); recipe import falls back
     to 1s REST polling. Real recipe batch-import progress also broadcasts on
     `/ws/fetch-progress` with `type:'batch_import_progress'`. Out of `/loras` scope.
   - SQLite `download_queue` / `download_history` endpoints
     (`/api/lm/downloads/queue*`, `/history*`) have **no server-side executor** —
     the companion browser extension drains them, and classic web UI never calls
     them. Classic downloads run as **sequential JS loops in the initiating tab**
     (closing the tab stops new downloads; the in-flight transfer runs to its HTTP
     completion). Do not present a persistent server queue without a runner.
   - Download `pause`/`resume`/`skip` endpoints (`GET /api/lm/pause-download`,
     `/resume-download`, `/skip-download` with `?download_id=`) exist and emit WS
     lifecycle events, but **classic web UI exposes only Cancel**
     (`GET /api/lm/cancel-download-get?download_id=`).
   - Header bell `notifications` in classic opens the **app self-update + banner
     history modal** (`update_modal.html`), **not** a background-task history. It
     has no store of completed downloads.

## 2. Legend, priorities and slice IDs

Status: **Done** · **Partial** (exists, specific gap noted) · **Missing** ·
**Bridge** (opens classic UI in new tab / same tab; current SPA uses
`/loras?ui=legacy`, which **always lands on classic's normal grid**, losing classic
in-page modes like Excluded and Duplicates).

Priority:
- **P0** — core daily browsing / workflow-action loop on `/loras`.
- **P1** — important daily/weekly workflow, should close before switching default
  UI for `/loras`.
- **P2** — infrequent maintenance, niche preference or polish; native later, or
  keep an explicit classic bridge.
- **Enh** — improvement beyond classic; optional and labelled as such.

Proposed delivery slices (details in §12):
- **S1** Browsing/URL foundation + quick high-frequency actions & menu primitives
- **S2** WS client + Task Dock foundation + action toasts + Bulk core + Delete/Exclude
- **S3** Filter inspector & presets + `group_by_model`/VLM + hover media preferences
- **S4** Metadata Edit drawer + detail/Lightbox workflow actions + keyboard split
- **S5** Download Wizard + full Task Dock/History + Batch Summary + example sync
- **S6** Updates check + enriched Versions + Link/Relink dialogs + native Excluded view + folder ops
- **P2/B** Bridge-only or deferred native items

Canvas board map (all on page `screens`):
| # | File | Covers |
| --- | --- | --- |
| 16 | `LoraMenus.dc.html` | Grouped card menu + Send/Link/Copy submenus, bulk context menu, global blank-area menu |
| 17 | `LoraBrowseControls.dc.html` | Sidebar View Options (tree/list, recursive, empty folders), folder inline create/rename, folder context menu, toolbar subtype & Updates caret menus |
| 18 | `LoraFilterInspector.dc.html` | Tri-state tag / auto-tag / license chips, ANY·ALL logic, model types, presets (save inline, active state, two-click delete), active-filter chips |
| 19 | `LoraBulkTags.dc.html` | Full bulk bar, Bulk `More` popover, Add/Replace tags dialog with suggestions and Replace warning |
| 20 | `LoraBulkMoveDelete.dc.html` | Shared Move dialog, single/bulk Delete confirm + Undo toast, Exclude confirm, model rating popover (incl. Multiple values) |
| 21 | `LoraPopoversAndLinks.dc.html` | Send node-selector popover (incl. Send to All / hide-type / standalone state), quantization popover, Relink CivitAI dialog, Link Model Source dialog |
| 22 | `LoraMetadataEdit.dc.html` | Consolidated Edit Metadata drawer (dirty tracking, usage tips, trigger words, notes, tags, creator, links, quant/rating) |
| 23 | `LoraDryRunDialogs.dc.html` | Auto-organize dry-run preview table; filename-template and delete-folder dry-run confirm specs |
| 24 | `LoraTaskDock.dc.html` | Bottom-right Task Dock (lifted clear of bulk bar), collapsed pill, header Bell Task Center (`Active`/`History`) with Retry, action toasts |
| 25 | `LoraDownloadWizard.dc.html` | Download Wizard stepper + Destination step + state rail (multi-URL validation, EA 401 error, In-library/EA/Paid/On-site badges) |
| 26 | `LoraVersionsUpdates.dc.html` | Enriched Versions tab with Download/N-files/Delete/Ignore and toolbar Ignore/Same base/View local versions; first-run Check Updates confirm; VLM chip |
| 27 | `LoraExcludedView.dc.html` | Native Excluded in-page mode (Back banner, reduced toolbar, Restore menu item, search+sort kept) |

---

## 3. Area A — Filters, search, sort, URL, view/display & grouping

Classic query params for `/api/lm/loras/list` (beyond SPA's current `page`,
`page_size`, `sort_by`, `folder`, `recursive`, `search`, `fuzzy`, `search_*`,
`favorites_only`, `update_available_only`, `group_by_model`): repeated
`base_model`, `tag_include`, `tag_exclude`, `tag_logic=any|all`,
`auto_tag_include`, `auto_tag_exclude`, `model_type`,
`credit_required=true|false`, `allow_selling_generated_content=true|false`,
repeated `license_permission=<key>:<include|exclude>`, and `civitai_model_id`
(VLM mode). Note `first_letter` exists in backend but has no live classic UI (see §1).

| Item | Classic contract & refs | Current SPA status & exact gap | API / behavior | Canvas | Priority / Slice |
|---|---|---|---|---|---|
| Filter panel shell & active count | Header funnel `#filterButton` + `#activeFiltersCount`; count sums baseModel+tags+autoTags+license+modelTypes; `Esc` closes (`FilterManager.js:910-935`) | **Missing.** Only a search chip is shown; `clearFilters()` clears search/fav/updates only (`LibraryView.vue:1028-1051,708-712`) | Existing `/base-models`, `/top-tags`, `/search-tags`, `/model-types` | **Yes — board 18** | **P0 · S3** |
| Filter persistence & Clear all | `LS:loras_filters` (omits search); restored on boot; Clear all resets incl. `tagLogic:'any'` and active preset (`FilterManager.js:955-1085`) | **Missing.** SPA ignores `LS:loras_filters` on boot | Restore into URL-backed filter model on bare `/loras` entry (mirror existing `folder`/`sort` seeding) | Board 18 | **P0 · S3** |
| Base model multi-filter | Chips + search + counts from `GET /api/lm/loras/base-models?limit=0` -> repeated `base_model=` | **Missing** (`buildLoraListQuery` lacks `base_model`) | Add `base_model` array param (GET query) | Board 18 | **P0 · S3** |
| Tri-state tag filter + ANY/ALL | Chips cycle `none -> include -> exclude`; `tag_include=` / `tag_exclude=`; `tag_logic=any\|all` applies to includes only, excludes always subtract; `top-tags?limit=20`, `search-tags?q=&limit=20` (150ms debounce, abort stale), `__no_tags__` chip (`FilterManager.js:205-399`, `model_query.py:319-361`) | **Missing** | Tri-state chips (accent `+` / red `−`) — board 02 `Explore` currently shows only 2-state chips, hence new board 18 | **Board 18** | **P0 · S3** |
| Model sub-types filter + toolbar quick dropdown | Panel chips from `GET /api/lm/loras/model-types?limit=20` (`lora`/`locon`/`dora`) + toolbar `#modelTypeDropdown` single/multi label (`model_type=` repeated); dropdown hidden when `≤1` subtype | **Missing** both dropdown and filter chips | Add `model_type` array param | Board 17 (dropdown), Board 18 (chips) | **P1 · S3** (dropdown can land S1 once param exists) |
| Auto-tag filter | Chips `I2V, T2V, TI2V, Lightning, Turbo` tri-state -> `auto_tag_include` / `auto_tag_exclude` (`FilterManager.js:769-813`) | **Missing** | Add params + tri-state section | Board 18 | **P1 · S3** |
| License permission filters | Primary `noCredit` (`credit_required`) & `allowSelling` (`allow_selling_generated_content`), collapsible More permissions (`sellModel`, `genServices`, `merges`, `mergeRelicense`) via `license_permission=key:inc\|exc` (`model_handlers.py:76-89`) | **Missing** | Add params; expand state `LS:license_advanced_expanded` | Board 18 | **P1 · S3** |
| Filter presets | Stored in backend `settings.filter_presets.loras` via `POST /api/lm/settings {filter_presets:{...}}`. Name ≤30 chars, rejects `[<>'&]`/control chars; inline `Add` input; duplicate -> confirm overwrite; click active chip clears; manual edit deactivates active preset (`LS:loras_active_preset`); `×` two-click confirm within 3s; applies base-model trailing `*` wildcards against `/base-models` (`__EMPTY_WILDCARD_RESULT__` -> 0 results locally). No rename/default feature in classic | **Missing.** `ui.settings.filter_presets` never read | Use existing settings POST; no new backend endpoint | Board 18 | **P1 · S3** |
| `?base_model=` launch param | Classic accepts repeated `?base_model=` + `folder` as temporary launch filter (`temporaryModelLaunch.js:3-50`) | **Partial bug.** SPA preserves `base_model` in URL as unknown key but **never passes it to `/list`** — ComfyUI/node deep links silently lose base-model filter | Wire repeated `base_model` query into filter state & chip strip | Board 18 chip strip | **P1 · S1/S3** (param plumbing S1) |
| Favorites & Updates toggles | `favorites_only` / `update_available_only` (`SS:show_favorites_only_loras` etc.) | **Done** via URL `?fav=1&updates=1` + counts badge. Missing **Check Updates** caret menu item on Updates button | `POST /api/lm/loras/updates/refresh` (see §9) | Board 17 (Updates caret menu) | Toggles **Done**; Check Updates **P1 · S6** |
| Search scope & fuzzy | 5 fields, `LS:loras_search_prefs`, fuzzy, `Ctrl/Cmd+F` | **Done** | — | No | **Done** |
| Sort menu & Random shuffle | 14 named values + `random` converted to `random:<seed>` for stable pagination, re-pick reshuffles (`PageControls.js:127-141`); classic default `name:asc`; grouped sort memory in `LS:loras_sort_grouped` | **Partial.** 14 named values present; `random` missing from menu; SPA default fallback is `date:desc`; `loras_sort_grouped` ignored | Add `random:<seed>` menu item + reshuffle on reselect; keep or change default sort (decision D2); read/write grouped key | No (existing sort menu) | Random **P2 · S1**; grouped key **P2 · S3**; default **D2** |
| Recursive folder filtering | `LS:loras_recursiveSearch` (default `true`); `recursive=true\|false` on `/list` & `/excluded`; `folder='' & recursive=false` = root-level files only (`model_query.py:217-230`) | **Missing.** Hardcoded `recursive: true` in `useLibraryData.ts:32,97` despite `buildLoraListQuery` supporting `false` | Read/write `LS:loras_recursiveSearch`; expose toggle in Sidebar View Options (only enabled in Tree mode; forced false in List mode) | Board 17 | **P1 · S1** |
| Sidebar Tree/List display mode | `view-mode-tree` / `view-mode-list` -> `LS:loras_displayMode` (`'tree'\|'list'`); flat relative paths `/` root in list mode | **Missing.** Rail always tree from `folder-index` | Client rendering mode over folder list; Tree needs unified tree when empty folders shown | Board 17 | **P1 · S3** (toggle plumbing S1) |
| `group_by_model` + VLM (`View local versions`) | `group_by_model` dedups versions by CivitAI modelId (+`base_model` per `version_grouping`); card shows clickable `N versions` (replaces version name, hides H/L & quant badges) -> VLM mode (`SS:vlm_*`, `GET /list?civitai_model_id=<id>` + optional `base_model`, sort `version_id:desc`, folder suspended, banner chip Clear restores folder/sort). Toggle via `POST /api/lm/settings {group_by_model}` + `LS:loras_sort_grouped` swap | **Partial.** Passes `group_by_model` from settings to API, but no toggle UI, no `N versions` link, no `civitai_model_id` query, no VLM banner/chip, no `version_id:desc` sort, no sort-key swap. Classic renders **no group headers** | Add `civitai_model_id` param; VLM chip reuses active-filter strip; settings POST for toggle | Board 17 (menu item), Board 26 (VLM chip strip) | **P1 · S3** |
| `card_info_display` (`always`\|`hover`) | Adds `hover-reveal` class on body when `'hover'` | **Missing.** Type declared, never applied | Pure CSS/data-attribute state on library shell | No | **P2 · S3** |
| `card_preview_cycle` + interval | Hover non-video preview after ~200ms intent (chrome hover cancels), starts after ~800ms continuous hover; cycles local example files (`/example-image-files`) preferred + CivitAI images/customImages (skips videos, NSFW if `show_only_sfw`); interval 0.5–3s (default 2s); crossfade ≤400ms; respects `prefers-reduced-motion`; instant reset on leave | **Missing.** Settings fields unused; static cover only | Lazy-fetch example frames on intent; overlay crossfade layer inside `card-cover` | No | **P2 · S3** |
| Video hover playback & NSFW re-blur | When `autoplay_video_previews=false` (default): **play on hover, pause+reset to 0 on leave**, offscreen pause; when `true`: muted loop autoplay paused offscreen. Classic card eye button re-blurs an already-revealed preview | **Partial bugs in SPA.** When autoplay false, `<video>` never plays on hover (`preload=metadata` only). NSFW once revealed (`nsfwRevealed`) cannot be re-blurred until file/level changes | Behavior-only `mouseenter`/`mouseleave`/IntersectionObserver handlers; toggle `nsfwRevealed` | No | **P1 · S1** (video hover), **P2 · S1** (re-blur) |
| `show_only_sfw` / `blur_mature_content` | Settings-only toggles (no toolbar toggle in classic); `show_only_sfw` enforced server-side in `/list`; `display_density` Done | **Consistent / Done** (Settings icon bridges to classic) | — | No | **Done / Bridge (P2 Settings UI)** |
| `active-filters` mirror for ComfyUI autocomplete | Classic PUTs `{activeFolder, recursiveSearch, filters}` debounced 300ms to **`PUT /api/lm/loras/active-filters`** so LoRA loader autocomplete reflects current library filters | **Missing** — browsing in SPA leaves ComfyUI autocomplete seeing stale classic filters | Add debounced watcher (no visual UI) | No | **P2 · S3** |
| Virtualized grid | Classic `VirtualScroller` with windowed DOM; page size 100 | **Pending (intentional).** SPA incremental DOM, 60/page + IntersectionObserver | Revisit before declaring 5k+ model perf gate met | No | **P1 · S6 / gate** |
| Breadcrumb sibling dropdowns | Classic breadcrumb `--` dropdowns list sibling/child folders | **Partial** — plain clickable crumbs + `<1120px` FolderPicker | Optional popover on crumbs | No | **P2 · P2/B** |
| Sidebar hide on desktop | Classic `LS:loras_sidebarDisabled` hides rail + left-edge restore tab; `≤1024px` outside-click close | **Partial** — rail hidden `<1120px` with FolderPicker; no desktop hide/restore | Toggle icon + persisted key | No | **P2 · P2/B** |
| Expanded folder persistence | Classic `LS:loras_expandedNodes` | **Partial** — `FolderRail` chevron/ancestors work but `expanded` is component-local `ref`, lost on reload | Persist Set to storage | No | **P2 · S1** |

---

## 4. Area B — Folder sidebar & folder context operations

Classic sidebar data comes from `GET /api/lm/loras/unified-folder-tree?include_empty=1`
plus `GET /api/lm/loras/folders` (cached) and `/folders?include_empty=1` (OS dirs).
Classic does **not** show per-folder model counts on nodes (SPA `folder-index`
counts are an SPA enhancement, but `folder-index` is built from cached models so
**empty directories never appear**). Folder context menu
(`#sidebarFolderContextMenu`) shows **all 7 items on `/loras`**: `scan-folder`,
`check-folder-updates`, `apply-filename-template`, `create-subfolder`,
`rename-folder`, `delete-folder` (6 + separator; note `auto-organize` and
`cleanup-example-images-folders` are **not** folder-menu items in classic — they
belong to bulk and global menus respectively). Context-menu right-click does not
change selected folder.

| Item | Classic flow & API | SPA status | Canvas | Priority / Slice |
|---|---|---|---|---|
| Create folder (header `+` and `create-subfolder`) | Inline row (Enter saves, Esc/blur cancels), name rejects `[\\/:*?"<>|]`; `GET /api/lm/loras/resolve-folder?folder=<rel>` to pick parent root else `default_lora_root`; `POST /api/lm/loras/create-folder {folder_path:<abs>}`; forces `showEmptyFolders=true` | **Missing** | Inline editable row + root hint — **board 17** | **P1 · S6** (UI state on 17; simple version S1) |
| Rename folder | Inline input (+ root `<select>` when multiple candidates); `GET /resolve-folder` -> `POST /api/lm/loras/rename-folder {folder_path:<abs>, new_name:<leaf>}`; rekeys active folder, `LS:loras_activeFolder`, `LS:loras_expandedNodes`; handles 409 `target_exists`/`busy` and symlink warnings | **Missing** | Inline row w/ root select — **board 17** | **P1 · S6** |
| Delete folder / forget stale folder | Probe `POST /api/lm/loras/delete-folder {folder_path:<abs>, dry_run:true}` per root candidate -> modal with per-root checkboxes and `not_empty`/`busy` blocker manifest -> `dry_run:false`; empty folder offers 20s Undo (`create-folder`); if absent on disk, `POST /api/lm/loras/forget-folder {folder:<rel>}` | **Missing** | Dry-run confirm spec — **board 23** | **P2 · S6/P2-B** (bridge acceptable initially) |
| Scan folder (`scan-folder`) | Resolve candidates then `GET /api/lm/loras/scan?full_rebuild=false&folder=<rel>` + `/ws/fetch-progress` `scan_progress` + `cancel-task` | **Missing** (SPA `scanLoras` wrapper supports `folder` already) | Folder context menu item + shared scan task card | Folder menu **P1 · S1/S6** (needs menu component) |
| Check folder updates (`check-folder-updates`) | `POST /api/lm/loras/updates/refresh {folder_path:<rel>, force:false}` (relative path!), `cancel-task`, toast + reload | **Missing** | Menu item + task toast/dock card | **P2 · S6** (trivial native once update wrapper exists) |
| Apply filename template on folder (`apply-filename-template`) | `resolve-folder` -> all abs roots -> `POST /api/lm/loras/apply-filename-template {folder_paths:[...], dry_run:true}` -> summary confirm -> `{dry_run:false}` + WS `filename_template_progress` | **Missing**; template editor itself lives in Settings | Dry-run confirm spec — **board 23** | **P2 · P2/B** (recommend bridge or More-menu item initially) |

Folder context menu component itself is **Missing** (`FolderRail` has no
`@contextmenu`). Canvas: **board 17**.

---

## 5. Area C — Card context menu, quick card actions & card chrome

Classic `#loraContextMenu` items and conditions (`context_menu.html:1-84`,
`LoraContextMenu.js`, `ModelContextMenuMixin.js`): HTML comments out `detail` and
`civitai` rows (handlers remain). Items are not hidden by `has_civitai` (they
toast-warn on missing modelId). Only stateful swaps: `exclude` ↔ `restore` in
excluded view, and `enrich-hf-llm` disabled unless source supports enrichment
(HuggingFace, ModelScope, OpenModelDB — not TensorArt/unlinked). Submenus open on
hover (250ms close grace, viewport flip) — SPA `ModelContextMenu.vue` is a flat
custom button list with **no submenu support, no disabled-with-reason tooltips and
no red danger styling**. Upgrade to Reka `DropdownMenu` with `DropdownMenuSub` or
extend current menu primitives with flyout submenus (Reka is already a dependency).

| Classic action / entry | Backend API & UX | SPA status | Canvas | Priority / Slice |
|---|---|---|---|---|
| Open details (SPA extra) / card click | Opens detail sheet `?model=` | **Done** | Done | **Done** |
| Copy syntax (`copyname` in classic!) | `buildLoraSyntax`: `<lora:name:strength[:clip]>` from `usage_tips`; `lora_syntax_format` default is **folder-included** unless setting equals `'legacy'`; when `include_trigger_words` enabled appends trained-word groups separated by `\n-----------------\n` | **Partial bug.** SPA `onCopySyntax`/`lib/syntax.ts` omits trigger words and defaults `lora_syntax_format` to `'legacy'` (`LibraryView.vue:407-414`) | No (toast already exists) | **P0 · S1** (fix contract bug) |
| `sendappend` / `sendreplace` (Send to workflow) | Same `sendLoraToWorkflow` helper (`uiHelpers.js:884-1094`): `GET /api/lm/get-registry` -> filter compatible nodes -> 0 nodes warn toast, 1 node send immediately, >1 open `#nodeSelector` popover -> `POST /api/lm/update-lora-code {lora_code, mode:'append'|'replace', node_ids:[{node_id, graph_id}]}`. Backend forwards via ComfyUI PromptServer `send_sync('lora_code_update')` to ComfyUI browser tabs (`lora_loader.js` updates widget and fires callback). **Does not run `/prompt`.** Standalone: `/get-registry` returns 503 `{error:'Standalone Mode Active'}` -> classic warning toast; SPA can pre-disable with reason tooltip | **Missing** (no Send on card, menu or detail; no API wrappers) | Node Selector popover + submenu — **board 21**, Board 16 | **P0 · S1** |
| Bulk `send-to-workflow-*` / `copy-all` | Bulk joins `<lora:...>` with `", "`; `copy-all` copies that string (no trigger words appended) | **Missing** | Bulk menu — **board 16** | Send **P0 · S2**, Copy all **P1 · S2** |
| `preview` (label "Open Examples") | `POST /api/lm/open-example-images-folder {model_hash}` -> OS folder, clipboard copy, or URI per `example_images_open_mode`; 404 -> error toast if folder missing | **Missing** | Menu item — **board 16** | **P1 · S1** |
| Card footer icon (`model_card_footer_action`) | Default `example_images` -> folder icon: probes `GET /api/lm/has-example-images?model_hash=`; if yes open folder, else `#exampleAccessModal` offering **Download remote examples** or **Import custom examples**. Or `replace_preview` -> image icon opening file picker | **Missing** (SPA meta row has no action button) | Reuse existing Import dialog + a 2-choice action sheet (can use board 20 small card or simple modal) | **P1 · S2** |
| `replace-preview` (menu / footer icon) | Hidden file input `image/*,image/webp,video/mp4` -> `POST /api/lm/loras/replace-preview` multipart fields **in order** `preview_file`, `model_path`, `nsfw_level` (classic sends `0` and overwrites rating!) | Wrapper **already exists** (`replacePreview` in `lora.ts` with exact field order + `preview_source`) — just not wired to card/menu. **Cache note:** response `preview_url` can reuse path; append `&t=Date.now()` or use returned mtime-busted URL | Native input + progress toast, no modal | **P0 · S1** (recommend preserve current `preview_nsfw_level` unless changed — improvement over classic 0-reset) |
| Drag image/MP4 onto card cover | `.drag-over` highlight; skips internal model-card drags (`application/x-lora-manager-model-card`); first file only; image or `video/mp4` else error toast; same `replace-preview` upload (classic resets NSFW to 0) | **Missing** in `ModelCard.vue` | Card drop-target overlay (small visual state, shown in board 16 note or inline) | **P1 · S1/S2** |
| `set-nsfw` (model-level content rating) | Popover `#nsfwLevelSelector` -> `POST /api/lm/loras/save-metadata {file_path, preview_nsfw_level: 1|2|4|8|16}` (PG/PG13/R/X/XXX) -> toast + preview blur update. Distinct from detail per-example rating | **Missing** at card/model level | Small popover — **board 20** | **P1 · S1/S2** |
| `edit-precision` (quantization) | Anchored `QuantizationEditor` popover: text input ≤32 chars + datalist presets (`FP8, NVFP4, INT8, Q4_K_M, Q5_K_M, Q6_K, Q8_0`), manual-override note (`quantization_source==='manual'`), **Reset to Auto** (`quantization:null`) and Save -> `save-metadata {quantization}` returns authoritative `quantization`, `quantization_source` | **Missing** (menu item + clickable card quant badge both absent) | Popover — **board 21** | **P1 · S1** |
| Metadata submenu `link-model`: `relink-civitai` | Modal URL input (CivitAI `models/{id}` optional `modelVersionId`, or CivArchive) -> `POST /api/lm/loras/relink-civitai {file_path, model_id, model_version_id, source?}`; warning callout (overwrites metadata, may change hash); in-place card patch | **Missing** | Dialog — **board 21** | **P1 · S6** |
| Metadata submenu `link-model`: `link-hf` | Modal URL input (HF, ModelScope, TensorArt, OpenModelDB; supported list from `GET /api/lm/model-sources`) -> `POST /api/lm/set-hf-url {file_path, source_url}` | **Missing** | Dialog — **board 21** | **P1 · S6** |
| `refresh-metadata` | `POST /api/lm/loras/fetch-civitai {file_path}` -> re-fetch by SHA (recalcs hash if needed), patch card in place + toast, no confirm | **Missing** (`scan` refresh is whole library only) | Menu item + task toast/dock item | **P1 · S2** |
| `check-updates` (card) | `POST /api/lm/loras/updates/refresh {model_ids:[modelId], force:false}` -> toast count; warns when no CivitAI modelId | **Missing** | Menu item + toast/task dock | **P1 · S6** |
| `move` (Move to folder) | Move modal -> `POST /api/lm/loras/move_model {file_path, target_path, use_default_paths}` (see §6 Move spec) | **Missing** | Move dialog — **board 20** | **P1 · S2** |
| `exclude` / `restore` | Exclude: confirm modal (`Model`, `File path`, hidden-from-library note) -> `POST /api/lm/loras/exclude {file_path}`. Restore (excluded view only): **no modal**, `POST /api/lm/loras/unexclude {file_path}` then exits excluded view to active library | **Missing** | Exclude confirm — **board 20**; Restore item — **boards 16, 27** | **P1 · S2 (exclude)** / **S6 (excluded view + restore)** |
| `delete` | Confirm modal (`Model`, full path, size freed MB, recoverable warning) -> `POST /api/lm/loras/delete {file_path}` -> **staged delete with `batch_id` and 20s Undo toast** calling `POST /api/lm/undo-delete {batch_id}` (`pending_delete_routes.py:22`) | **Missing** (no route wrapper, modal or Undo-capable toast) | Delete confirm + Undo toast — **board 20** | **P1 · S2** (core removal loop) |
| `enrich-hf-llm` (AI agent enrich) | Agent WS skill `enrich_hf_metadata`; disabled unless linked supported source; checks LLM configured; enhanced progress + card patches | **Missing** | Bridge or leave to Task Dock later | **P2 · P2/B** (bridge OK) |
| Card hover pill & meta chips | Classic hover buttons: Star (favorite), Globe (source), **Paper-plane Send (click Append, Shift+click Replace)**, Copy syntax. Meta row: HIGH/LOW `auto_tags` pills, version name OR clickable `"N versions"` link, clickable `quant` badge (opens quant popover), usage count `N×` when sorting `usage*`, update badge (SPA has `UPDATE`), `skip_metadata_refresh` ban badge & `exclude` badge | **Partial.** Hover pill has Star/Globe/Copy/Pencil (pencil bridges classic) but **no Send**. Meta row is `BASE · VERSION · SIZE` + tiny star: **no quant pill, H/L chips, version-count link, usage count, skip/excluded badges**. Top-left subtype chip has subtype only (base model in meta line — intentional Studio layout). Footer icon absent | Send icon in hover pill + quant/H-L/version-count meta treatment (small chip state shown on board 20/26 or inline in S1) | Send **P0 · S1**; quant badge **P1 · S1**; footer icon **P1 · S2**; H/L & usage count **P2 · S3** |
| NSFW blur toggle & `include_trigger_words` copy | Eye button on card re-blurs after reveal | Re-blur missing (see §3); copy trigger words gap above | No | **P2 · S1** |
| Drag card to sidebar folder to move | Classic `draggable` card sets `MODEL_CARD_DRAG_MIME_TYPE` and sidebar folders accept drop -> move flow | **Missing** (and conflicts with preview drop unless internal MIME ignored) | No dialog | **P2 · P2/B** |

---

## 6. Area D — Bulk selection & bulk operations

Classic selection semantics (`BulkManager.js`):
- Enter with `B` or toolbar button; `Ctrl/Cmd+A` enters bulk and selects all
  loaded items additively; `Esc` exits bulk.
- Shift+click uses Explorer range semantics from fixed anchor (replaces selection
  with anchor→target range; consecutive Shift+clicks re-derive from same anchor).
  SPA selection store already implements anchor + shift range + `selectIds` — ready for marquee.
- **Marquee (drag rectangle)**: mousedown on blank page area; requires ≥100ms hold
  and ≥5px move (auto-enters bulk if off); box <10px reverts selection and exits;
  unions with pre-drag selection; auto-scrolls within 30px of edges (12–40px/frame);
  can select off-screen items via layout positions. Plain click on blank area
  clears selection and exits bulk mode. **SPA marquee missing**, and toolbar hint
  already advertises `"drag to marquee"` (`LibraryView.vue:1005`).
- **Selection persistence across filters**: classic keeps `state.selectedModels`
  when changing search, folder or sort (cleared on exit, blank click, Clear or
  successful bulk mutation which also auto-exits bulk). **SPA currently clears
  selection on any filter/folder/sort change** (`watch(narrowKey)`). Decision D4.
- Classic right-click on **selected** card in bulk opens `#bulkContextMenu`; on
  **unselected** card in bulk `preventDefault()` with **no menu**. SPA has no bulk
  menu at all.
- Classic bulk mutations are **client-side per-item loops** (no server bulk-tag
  endpoint on LoRAs) with cancellable progress overlay and **exit bulk mode on
  success**. SPA may use bounded concurrency (4–8) with the same progress/cancel/exit semantics.

| Bulk operation (`data-action`) | API contract | Dialog / UI surface | SPA status | Canvas | Priority / Slice |
|---|---|---|---|---|---|
| Bar visibility & count | Bar shows `N selected`; actions reachable | Keep BulkActionBar visible throughout bulk mode even at `0 selected` (shows hint `Click cards or drag to select`), disabled action buttons when `count===0` except Exit/Clear | SPA renders bar **only when `count>0`** (`LibraryView.vue:1213`) | **Board 19** (bar states) | **P0 · S2** |
| Favorite / Unfavorite (`set-favorite`) | Per file `save-metadata {file_path, favorite}` | Dynamic label: all fav -> `Unfavorite`; mixed -> `Set Favorite (k/n)`; none -> `Favorite`; exits bulk on success | **Partial bug:** SPA `onBulkFavorite` only sets `true`, never unfavorites, stays in bulk | No (bar button label) | **P0 · S1** (easy fix) |
| Add / Replace tags (`add-tags`) | Append: per file `POST /api/lm/loras/add-tags {file_path, tags:[...]}`; Replace: per file `POST /api/lm/loras/save-metadata {file_path, tags:[...]}`. Suggestions from `GET /api/lm/priority-tags` + tag suggestions; max length/dup validation; pending input auto-committed | Modal with chips input, grouped suggestion dropdown/chips (greys out already-added), **Append vs Replace** mode switch with explicit Replace destructive warning (classic has no remove-tags bulk op) | Disabled in bar (`disabledActions=['tags',...]`), More -> toast only | **Board 19** | **P0 · S2** |
| Move all (`move-all`) / Single move (`move`) | Bulk `POST /api/lm/loras/move_models_bulk {file_paths, target_path, use_default_paths}`; single `POST .../move_model`. Response `{success, success_count, failure_count, results:[{...,success,message}]}` | **Shared Move modal** (`moveModal` opened in `'bulk'` vs single mode): `useDefaultPath` toggle, model-root `<select>` (roots API), path input autocomplete + `+ New folder` (`POST /api/lm/loras/create-folder`), breadcrumbs + folder tree (`FolderTreeManager` in modal); partial failures warning toast with up to 3 failing names + reasons | Disabled in bar (`FolderPicker.vue` exists but is not a Move modal) | **Board 20** | **P1 · S2** |
| Delete selected (`delete-all`) | `POST /api/lm/loras/bulk-delete {file_paths}` -> `{deleted_count, batch_id}` (merged) or `batch_ids[]` fallback; Undo restores via `POST /api/lm/undo-delete {batch_id}` per batch; exits bulk | `#bulkDeleteModal` count message (`<N> LoRAs will be deleted`), recoverable/Undo window note, red Delete CTA; **Undo toast with countdown/action** | Disabled in bar; SPA toasts **do not support action buttons** | **Board 20** (confirm + Undo toast) | **P1 · S2** |
| Set base model (`set-base-model`) | Per file `save-metadata {file_path, base_model}` | Modal with searchable `BaseModelPicker` combobox (`GET /api/lm/loras/base-models`), filename-inferred suggestions, Cancel/Save | Missing | **Board 19** small option row or board 20 compact modal (see note) | **P1 · S2** |
| Set content rating (`set-content-rating`) | Per file `save-metadata {file_path, preview_nsfw_level}` | Shared rating popover; active check only when uniform else subtitle `"Multiple values"`; exits bulk on success | Missing | **Board 20** | **P1 · S2** |
| Send to workflow Append/Replace | Same registry + `/update-lora-code` with joined syntaxes; uses Node Selector popover; exits bulk on success | Submenu in bulk menu + `More` menu; Node Selector popover (**board 21**) | Missing | **Boards 16, 21** | **P0 · S2** |
| Copy all syntax (`copy-all`) | Clipboard join `", "` (no trigger words) | Toast with copied count | Missing | Menu item on **board 16/19** | **P1 · S2** |
| Check updates for selected | `POST /api/lm/loras/updates/refresh {model_ids:[...], force:false}` (no first-run confirm modal for selected, unlike global check); warns on missing modelIds; exits bulk + reloads | Menu item + progress + result toast | Missing | Menu item on **board 19** | **P1 · S6** |
| Refresh metadata for selected (`refresh-all`) | Sequential `POST .../fetch-civitai` loop with cancellable progress; summary toast all/partial/none; exits bulk | Progress card in Task Dock + summary toast | Missing | Task card on **board 24** | **P1 · S2** |
| Skip / Resume metadata refresh | Per file `save-metadata {skip_metadata_refresh:bool}`; menu shows Skip only if none skipped, Resume only if all skipped, both w/ counts when mixed; adds skip badge on cards | Menu items + toast; small ban icon chip on card | Missing | Menu items on **board 19**; chip trivial | **P2 · S2** (menu easy; card badge P2) |
| Auto-organize selected (`auto-organize`) | Dry-run `POST /api/lm/loras/auto-organize {file_paths, dry_run:true, exclusion_patterns?}` -> preview modal (moves/skips/conflicts counts, tabs, search, 50/page pagination table source→dest, Copy list, Refresh preview, Apply) -> `{dry_run:false}` + WS `auto_organize_progress` -> toast, exit bulk | Large **dry-run preview modal** | Missing | **Board 23** | **P1/P2 · S6 or P2** (decision D10; canvas ready either way) |
| Apply filename template (bulk) | `POST /api/lm/loras/apply-filename-template {file_paths, dry_run:true}` -> confirm -> `{dry_run:false}` + WS progress | Dry-run summary confirm | Missing | **Board 23** small confirm card | **P2 · P2/B** (bridge recommended) |
| Example images download / reprocess | Bulk menu submenu collects selected hashes -> `downloadExampleImages` endpoints (see §9); progress in Task Dock | Menu entries + Task Dock Example Sync card | Missing | **Boards 16, 24** | **P1 · S5** |
| Explicit non-goals on `/loras` | `rematch-metadata`, `reimport-metadata`, `activate-all`, `deactivate-all`, `download-missing-loras`, bulk `exclude` (not in classic) | — | N/A | Do not draw | **N/A** |

---

## 7. Area E — Metadata editing, `/save-metadata` contract & detail enhancements

### `/save-metadata` exact contract (`POST /api/lm/loras/save-metadata`)

- Body `{file_path, ...patch}`: every top-level key except `file_path` is a sidecar
  update key. Path must be inside library roots (400 otherwise; 409 if model file
  missing on disk).
- Merge: **one-level shallow merge** when both existing and incoming values are
  plain dicts (`civitai:{name}`, `civitai:{trainedWords}`, `civitai:{creator}` are
  safe and do not clobber `civitai.images` or `civitai.model`); otherwise replace
  (arrays, strings, numbers, booleans, `null`).
- Field normalization:
  - `tags`: trim -> lowercase -> dedupe preserving order; recomputes `auto_tags`.
  - `usage_tips`: **stringified JSON string** in payload (e.g.
    `JSON.stringify({strength:0.8, clip_strength:0.8, clip_skip:2})`), never a raw
    object if mirroring classic (check backend tolerance, match classic string).
    `strength_range` (`x.x-y.y`) expands to `strength_min`/`strength_max`.
  - `civitai.creator`: `{username, image:null|string, source:'manual'}` or `null`
    to remove; server strips leading `@`, collapses whitespace, enforces username
    length/control-char rules, forces `source:'manual'`.
  - `quantization`: string -> `quantization_source:'manual'`; `null` resets to Auto
    (recomputes detected quant, removes manual flag).
  - `preview_nsfw_level`: `1|2|4|8|16` (also `0`).
  - `skip_metadata_refresh`: boolean.
- Writes `.metadata.json` only (**never `.civitai.info`**), updates single-row
  cache and `cache.resort()` when `model_name` changed.
- Response `200 {success:true, auto_tags}` plus `quantization` and
  `quantization_source` when quant patched — **not** the full model object; client
  merges patch + response extras into cached `LoraModel`/detail query data.

### Field-by-field editing map

| Field | Classic editor | Endpoint & payload | SPA today | Canvas |
|---|---|---|---|---|
| `model_name` (display name) | Header contenteditable Enter/blur save, Esc cancel | `save-metadata {model_name}` | Read-only title | Board 22 (Basics) |
| Version name (`civitai.name`) | Version pencil | `save-metadata {civitai:{name}}` | Read-only version | Board 22 (Basics) |
| File rename on disk | File Name pencil | **`POST /api/lm/loras/rename` `{file_path, new_file_name}`** -> returns `new_file_path`, `new_preview_path` (updates disk file, sidecar paths, preview). **Must update open detail URL `?model=` to `new_file_path`.** Separate call from `save-metadata` | Read-only file name | Board 22 (File row marked `Renames file on disk`) |
| `base_model` | Searchable `BaseModelPicker` | `save-metadata {base_model}` (`GET /api/lm/loras/base-models`) | Read-only base chip | Board 22 combobox |
| `tags` | Tag chip editor + priority tag suggestion dropdown (`/priority-tags`) | `save-metadata {tags:[...]}` (or `/add-tags` append) | Read-only top-12 chips | Board 22 (Tags section w/ suggestion chips) |
| `notes` | contenteditable plain text (Enter saves, Shift+Enter newline; 95px collapse w/ Show more) | `save-metadata {notes}` | **Hidden when empty** (`v-if="detail.notes.trim()"`), read-only otherwise | Board 22 Notes textarea + Show notes/add notes when empty |
| `usage_tips` | Preset selector (`strength_min`, `strength_max`, `strength_range`, `strength`, `clip_strength`, `clip_skip`) + removable chips | `save-metadata {usage_tips: JSON.stringify(obj)}` | Read-only chips | Board 22 structured rows |
| Trigger words `civitai.trainedWords` | Chip editor with reorder + suggestions from model's words/classTokens | `save-metadata {civitai:{trainedWords:[...]}}` (order preserved) | Read-only copy chips | Board 22 (reorderable chips) |
| Creator `civitai.creator` | CreatorPicker popover (library suggestions + avatar URL + clear) | `save-metadata {civitai:{creator:...}}` | Creator chip pencil / `+ Add creator` + `CreatorPickerPopover` (library search/counts/avatars, new name, remove) | Board 22 Creator row/popover |
| `quantization` | Quantization popover (card/menu, not modal grid) | `save-metadata {quantization}` or `null` | Missing | Board 21 popover + field in Board 22 |
| `preview_nsfw_level` | Rating popover (menu/bulk) | `save-metadata {preview_nsfw_level}` | Missing at model level | Board 20 popover + Board 22 segmented row |
| Source links / relink | Context menu `Link model` only (not in classic info grid) | `relink-civitai`, `/set-hf-url` | Only classic edit bridge | Board 22 links rows with Relink/Link buttons opening board 21 dialogs |
| License flags | Display-only icons (`allowNoCredit`, `allowCommercialUse`, `allowDerivatives`, `allowDifferentLicense`) — **not editable** in classic | Fetched from CivitAI; bulk fetch missing licenses (global menu) | Partially shown | No editor (parity) |

### Detail sheet & Lightbox remaining items

- **Send image to workflow** from MediaViewer / Showcase: classic MediaViewer has a
  Send-image button (hidden in `standalone_mode` and for videos) that runs registry
  node selection then **`POST /api/lm/send-image-to-workflow` `{source: imageUrlOrPath, node_ids: references}`** (`uiHelpers.js:1406,1551-1562`).
  Our new `ShowcaseLightbox` has Open original, prev/next, NSFW reveal but **no
  Send image** button. Also classic showcase tiles have per-tile param copy
  overlays (our metadata panel already has prompt copy).
  Canvas: add a `Send image` action button state on Lightbox note — small toolbar
  button reusing existing action-button style (shown in board 22 side note or
  small specimen on board 21). Priority **P1 · S4**.
- **Lightbox zoom/pan**: classic MediaViewer has **no zoom/pan** either (only
  wrap-around prev/next, counter, Esc, preload, video controls/autoplay/loop/muted).
  So zoom/pan would be `Enh` (optional), not parity.
- **Detail ArrowLeft/ArrowRight semantics**: classic modal `←/→` opens
  **previous/next model** (`ModelModal.js:1663-1686`); `Delete` key opens delete
  model confirm (skipped when nested dialog/typing). Our detail sheet binds
  `←/→` to **stage showcase items** (`ModelDetailSheet.vue:1600-1619`), and
  `ShowcaseLightbox` binds `←/→` to media (matches MediaViewer). Decision **D3**.
- **`?model=` vs `#model=` deep links**: **Done** (SPA native `?model=`, consumes
  and strips legacy `#model=`). Note `openLegacyDetail` bridge opens a new browser
  tab with classic `#model=` — once native edit exists, pencil buttons stop
  spawning tabs.

---

## 8. Area F — WebSocket, progress & notification surfaces

### Backend WebSocket and task control contracts

| Channel | Connection & messages | Task control endpoints |
|---|---|---|
| **`/ws/fetch-progress`** | Broadcast to all sockets; **no replay on connect**. Payload families: `type:'scan_progress'` (`status`, `model_type:'lora'`, `stage`, `full_rebuild`, `progress`, extras); bulk metadata fetch frames (**no `type` field**, distinguished by `status` in `started/processing/completed/cancelled/rate_limited/error` + `total, processed, success, failure_count, skipped_count, offline_skipped, current_name, elapsed_seconds, failures`); `type:'example_images_progress'` (`processed, total, status:'running'/'completed'/'error'/'paused'...`, `current_model`, `errors`, `last_error`); auto-organize (`status: started/processing/cleaning/completed/cancelled/error`); filename template; `type:'models_changed'`; `type:'cache_health_warning'`; recipe rematch (`type` fields to ignore for LoRA). | Cancel generic task: **`POST /api/lm/{prefix}/cancel-task`** (`{prefix}=loras`). Example sync: `POST /api/lm/stop-example-images`, `/pause-example-images`, `/resume-example-images`. |
| **`/ws/download-progress?id=<download_id>`** | Keyed by `id` (sends `{"type":"download_id","download_id":...}` immediately on connect). Frames: byte progress `{status:'progress', progress:0..100, download_id, bytes_downloaded, total_bytes, bytes_per_second}`; lifecycle `{status:'cancelled'|'skipped'|'paused'|'downloading', progress, download_id, message, ...}`; post-transfer `{status:'metadata', stage, platform, progress:100, download_id}` (metadata/indexing phase). Cached progress per socket; cleaned 5 min after close once `progress>=100`. HTTP fallback polling: `GET /api/lm/download-progress/{download_id}`. | Cancel: `GET /api/lm/cancel-download-get?download_id=<id>`. Pause/Resume/Skip endpoints exist (`GET /api/lm/pause-download`, `/resume-download`, `/skip-download?download_id=`) but classic web UI has no buttons for them — see decision D7. |
| `/ws/init-progress` | Replays cached `{stage, progress, details}` on connect (first-run/init screens; out of `/loras` normal browsing scope). | — |

**Classic UI progress surfaces are fragmented** (and mostly blocking):
1. `#loading-overlay` **modal blocking overlay** for URL downloads, per-model/bulk
   example downloads, metadata fetch (`fetch-all`), per-card/bulk metadata refresh,
   check updates (indeterminate spinner — **no percentage or WS channel** for
   update check!) and auto-organize.
2. Sequential downloads run in JS loops in the initiating tab; end with
   `DownloadBatchSummaryModal` (total/completed/failed, error messages, source
   links, **Retry failed**).
3. Only global example-images download gets a **non-blocking floating panel**
   (`#exampleImagesProgress`, polls `GET /api/lm/example-images-status?compact=1`
   every 2s, Pause/Resume/Stop, ETA, failure summary + recent errors, collapsible
   state in `LS:progress_panel_collapsed`, auto-hides after 5s clean / 10s issues).
4. Toasts are ephemeral; classic delete uses Undo toast (`undoHelpers`).

**SPA today**: zero WebSocket connections (`runtime.wsUrl()` helper exists unused);
toasts auto-dismiss in 3.6–5.2s with **no action buttons and no history**; header
Bell `<a>` is a plain link to classic (`AppHeader.vue:388-396`) with no badge;
sidebar status popover shows collection stats and bridges Doctor.

**Proposed Studio Console unified surface (canvas board 24)** — deliberately
**non-blocking** (improvement over classic's modal loading overlays):
- **Bottom-right Task Dock** (`width:380px`, `right:24`, default `bottom:20`; when
  Bulk action bar is open — centered `bottom:18`, `height:50` — dock **lifts to
  `bottom:80`** so they never overlap; on narrow viewports dock docks full-width
  minus margins above bar). Replaces both `#loading-overlay` (for these flows)
  and `#exampleImagesProgress`.
  - Collapsed pill (`N tasks · M active` + mini ring) when minimized; `Clear completed`.
  - Task card types: Download batch/item (`bytes`, `bytes/s`, `%`, phase
    `Downloading` vs `Indexing metadata…`, Cancel; Pause/Resume only if enabled per D7),
    Metadata fetch (`processed/handled/total`, Updated/Failed/Skipped, current
    name, Cancel, **Download failure CSV** action on completion — classic feature),
    Example sync (`completed/total`, current model, elapsed/ETA, Pause/Resume +
    Stop buttons, expandable failure summary & recent errors, works for both
    single/bulk via WS and global via 2s status polling behind one task adapter),
    Scan (`scan_progress` bar, stage, folder/root scope, Cancel),
    Updates check (indeterminate state + Cancel via `cancel-task`).
- **Header Bell Task Center popover** (`Active` / `History` tabs + app-update
  indicator link): Active tasks mirrors dock items; History keeps in-memory (and
  optionally session/localStorage bounded) completed/failed downloads and checks
  with **Retry** / open error details / dismiss. Keep classic's **App self-update
  (channel check & `perform-update`) and Banners** clearly separated — bridge to
  classic Update modal (or link `Updates` tab entry) rather than mixing with LoRA
  downloads. Classic bell's `update_modal.html` itself is **P2 · Bridge** on `/loras`.
- **Action-capable Toast store upgrade**: optional `{actionLabel, onAction, durationMs,
  variant}` (needed for Undo delete with ~20s countdown, Retry failed, "Show
  updates" after Check Updates, "View failures" after example sync).

Priority: **P0 Task store + WS multiplexer + Task Dock (compact cards + Cancel)**
in **S2** (pulled before downloads/bulk long loops so Bulk refresh/tags/move and
S1→S2 flows never rely on blocking overlays). Full Header Task History + Retry +
Pause/Resume + failure CSV polish: **P1 · S5**. Classic Update/Banner modal: **P2 · Bridge**.

---

## 9. Area G — Download wizard, example sync, updates, Versions & import/rematch

> **Authoritative status override (S8 update, after implementation of S1–S8):** The `SPA today`
> column in the Area G tables below was the **pre-implementation baseline** and is superseded
> by this note. Native download wizard (multi-URL batch review with per-item version selection,
> multi-select versions in Review, checkbox multi-file selection with routing-group lock and
> per-file `In library` disable backed by `downloadedFiles`, shared Destination with folder
> tree browsing + `+ New folder` + persisted `use_default_path_loras` + epoch race guard), sequential
> in-tab download runner with Task Dock cards (Cancel stops current and remaining batch, honest
> `Cancelling…` state), non-modal full-success info/success toasts (summary modal opens only on
> failures, Retry unfinished for failed+cancelled, Copy report and per-failure source links),
> global metadata fetch summary modal (Copy report + classic-format Download CSV on failures),
> global example sync Task cards with Pause/Resume/Stop, `D` shortcut for the wizard, and the
> enriched detail Versions tab (`In library` green ✓ badge + left green stripe, WCAG AA badge
> contrast, multi-select version batch download, inline single-file download with row progress,
> `N files` File step, Delete local, Ignore) are **all implemented and native** (no classic bridges).
> Remaining non-parity items intentionally not treated as built-in: server-side SQLite download
> queue execution (backend has no runner — in-tab runner per D6), and global right-click background
> menu on empty grid (global actions such as `Clean up example folders` live in the toolbar More menu).


### Download from URL (`download_modal.html`, `DownloadManager.js`)

Entry points: toolbar Download + `D` key (`D` in SPA currently navigates away to
classic page instead of opening a modal — bug/bridge gap). Wizard is
model-type aware; on `/loras` title `Download LoRA`.

| Step / feature | Classic behavior & API | SPA today | Canvas | Priority / Slice |
|---|---|---|---|---|
| Step 1 URLs | `<textarea>` supports **multiple newline-separated URLs** (paste appends newline). Accepts CivitAI model/version/download URLs (incl. CivArchive resolution) and HuggingFace, ModelScope, TensorArt URLs. Mixed source families in one batch rejected; multi-URL only within same family | **Missing** (Download button bridges classic) | URL input state in board 25 state rail | **P0/P1 · S5** (see sequencing note §12 — P0 flow grouped with Task Dock in S5, or pull forward if user prefers downloads first) |
| Step 2 Batch review (multi-URL) | Parallel version resolution, dedup by modelId/versionId/fileId; item cards w/ thumb, version, base model, size, `In library` / `Partially downloaded` badges, `Change` version button (jumps to version step for that item), remove ×. External repos group collapsible files w/ checkboxes; error rows removable | **Missing** | Stepper `1 URLs → 2 Review → 3 Version → 4 Files → 5 Destination` shown on board 25 (Review shown as compact summary strip / stepper state) | **P1 · S5** |
| Step 3 Version picker | Version cards: thumb, name, baseModel, date, size, badges **`Early Access`**, **`In Library`** (disables Next -> `Already in library` unless multi-file has remaining files), **`Previously downloaded`**, **`N files`** badge opens file step. Explicit `modelVersionId` in URL preselects version else latest (`versions[0]`) | **Missing** | Badges spec on board 25 state rail (and Versions board 26 shares badge language) | **P1 · S5** |
| Step 4 File variants (conditional) | Weight files only (`isModelWeightFile`); `In Library` disabled; format/fp tags and GB size; single routing-group lock (`model` vs `diffusion` group — other group checkboxes disabled) | **Missing** | Step in stepper + routing lock note on board 25 | **P1 · S5** |
| Step 5 Destination | Use default path toggle (`LS:use_default_path_<type>`); model root `<select>` preselected from `default_lora_root` or **`download_root_rules`** rule (`POST /api/lm/download/routing` body `{model_type, base_model, file_types, tags}` -> `resolved_root`, `matched_rule` hint `"Routed by rule: base model X / tag Y"`, `is_diffusion_model`); manual path input autocomplete + `+ New folder` (`create-folder`) + breadcrumbs + folder tree; path preview | **Missing** | Main modal on **board 25** | **P1 · S5** |
| Execute download & reconcile | LoRA weights: **`POST /api/lm/download-model`** body `{model_id, model_version_id, model_root, relative_path, use_default_paths, use_save_dir_as_root, download_id, source, file_params:{id,name,type,format,size,fp}\|null}`. External source files: **`POST /api/lm/download-model-source`** `{platform, repo, filename, revision, model_root, relative_path, use_default_paths, download_id}` (file list via `GET /api/lm/model-source-files`). `download_id` passed to `/ws/download-progress?id=<download_id>`. `skipped:true` (base-model rule skip) -> warning toast; `already exists in` -> info toast (no summary modal); other failures -> summary modal w/ Retry failed; success reconciles cards in place without full reload | None in SPA (`scanLoras` exists) | Task Dock download card on **board 24** | **P1 · S5** |
| Early Access / Paid / On-Site Only | EA badge on versions. Download HTTP **401** -> `{success:false, error:"Early Access Restriction: This model requires purchase. Please buy early access on Civitai.com."}` -> summary modal error row (classic wizard has no purchase modal; Versions tab shows `priceBuzz`/`listPriceBuzz`/`acceptsBlueBuzz` and disables `usageControl !== 'Download'` On-Site Only). Rate limit HTTP **429** `rate_limited` | None | EA 401 alert + Open on CivitAI button in board 25 state rail | **P1 · S5** |
| Download Batch Summary modal | Total/completed/failed counts, failed rows w/ error & clickable source link, **Retry failed** | **Missing** (no Retry-capable toast/dialog) | Companion card on **board 25** (or board 24 side card — place summary mini-card in board 25 companion rail) | **P1 · S5** |
| Persistent queue / history API | SQLite `/api/lm/downloads/queue*`, `/history*`, `/stats` exist for browser extension; **no server executor** | Not used | Do **not** mock server queue draining as built-in; if queue UI desired later, label runner requirement | Board 24 History is **task history**, not queue | **P2 / Enh** (decision D6) |

### Example images download/sync & global `fetch`

Exact endpoints (`example_images_route_registrar.py:20-33` + model registrar):

| Entry / action | Endpoint & body | Progress & controls | SPA today | Canvas | Priority / Slice |
|---|---|---|---|---|---|
| Card/bulk `Download missing examples` | `POST /api/lm/download-example-images` `{model_hashes:[sha...], output_dir, optimize, force:false, model_types}` (`model_types` from helper / lora) | Classic per-model/bulk used **blocking overlay + `/ws/fetch-progress`** `type:'example_images_progress'` + Cancel (`stop-example-images`). In SPA unify into **Task Dock Example Sync card** (WS + status polling reconcile) | **Missing** (no wrappers or menu entries) | Task card on **board 24** + menu items on **boards 16, 19** | **P1 · S5** |
| Card/bulk Force reprocess examples | `POST /api/lm/force-download-example-images` (card/bulk force path) `{model_hashes:[...], ...}` | Same progress + Cancel/Stop | **Missing** | Same card + menu entries | **P1 · S5** |
| Global `Download missing` / `Reprocess` from global menu | `POST /api/lm/download-example-images` `{force:false\|true, optimize: settings.optimize_example_images, model_types}` (**no `model_hashes`** for whole library; note classic global force also hits `/download-example-images` with `force:true`, not `/force-download-example-images`) | Classic floating panel polls `GET /api/lm/example-images-status?compact=1` every 2s -> `{is_downloading, is_migrating, status:{status, completed, total, current_model, ...failures}}`; Pause `POST /api/lm/pause-example-images`, Resume `/resume-example-images`, Stop `/stop-example-images` (Stop confirmed). Progress persisted in `<example_images_path>/.download_progress.json` | **Missing** | Task card with Pause/Resume/Stop on **board 24** | **P1 · S5** |
| Missing `example_images_path` prerequisite | Warning prompt -> open Settings → Library to set `example_images_path`; `optimize_example_images` and `auto_download_example_images` (30-min interval auto check) are settings | — | SPA import dialog already has blocked state (`example_images_path` hint + Open Settings) — **reuse that pattern for sync download** | Existing dialog style (small note on board 24) | **P1 · S5** |
| Global `fetch` (`data-action="fetch"` on toolbar!) | **Is metadata fetch, NOT example download.** `POST /api/lm/loras/fetch-all-civitai` + `/ws/fetch-progress` frames without `type` (`processed/handled/total`, failures, skipped, rate limit); HTTP 409 if already running; Cancel `cancel-task`; **downloadable failure CSV report** on completion. Classic also has Banner prompt for unmatched candidates via `GET /api/lm/metadata-fetch-candidates` -> `{counts:{loras}}` | **Missing** (no toolbar button and not even bridged in SPA More menu) | Menu item in More menu / global menu; progress card on **board 24** (with Download failure CSV action on completion) | **P1/P2** (menu bridge now, native Task Dock integration **S5/S6**) |
| `cleanup-example-image-folders` (global menu) | `POST /api/lm/cleanup-example-image-folders` (no body) -> `{moved_total, move_failures, partial_success}` -> toast only | Missing | No modal (menu item + toast) | **P2 · P2/B** (trivial native POST or bridge) |

### Model updates check & Versions tab actions

- **Check updates flow**: Toolbar Updates button caret has `Check Updates`
  (main button is Updates filter toggle which SPA already has). Also global menu
  `check-model-updates` and card `check-updates` and folder `check-folder-updates`
  and bulk `check-updates`.
  - Global/all flow (`updateCheckHelpers.js:66-357`): **first-time confirmation
    modal** `#checkUpdatesConfirmModal` (`LS:ack_check_updates_for_all_models`) ->
    indeterminate loading (**no WS percentage**) -> `POST /api/lm/loras/updates/refresh`
    `{force:false}` (or `{model_ids:[...], force}` for card/bulk, or `{folder_path:<rel>, force}` for folder) ->
    Cancel via `POST /api/lm/loras/cancel-task` -> response `{success, records, events}`:
    toast `"N updates found"` + gate/price transition summary (`became_free`, `new_gate`)
    -> reload. **No results modal**: user views updates by turning on `updatesOnly`
    filter (our action toast can offer `[Show updates]` CTA setting `?updates=1`).
  - SPA today: Updates filter toggle + count Done; **no check trigger at all**.
  - Canvas: first-run confirm + VLM strip + result action toast on **board 26**;
    indeterminate task card fits **board 24**. Priority **P1 · S6**.

- **Enriched Versions tab vs SPA raw list**:
  - Classic data: `GET /api/lm/loras/updates/versions/{model_id}?refresh=false` ->
    `{success, record:{modelId, modelName, shouldIgnore, versions:[...]}}` with
    `isInLibrary`, `filePath`, `fileCount`, `hasBeenDownloaded`, `shouldIgnore`,
    `isEarlyAccess`, `earlyAccessEndsAt`, `isPaid`, `priceBuzz`, `listPriceBuzz`,
    `acceptsBlueBuzz`, `usageControl` (`'Download'` vs On-Site Only), `releasedAt`,
    `sizeBytes`, `previewUrl`.
  - SPA currently fetches **`GET /api/lm/loras/civitai/versions/{modelId}`** (raw
    CivitAI list: name/baseModel/date/download count/CivitAI link + Current badge)
    — read-only, no `In Library` badges/paths, no actions.
  - Classic tab toolbar: model-level **Ignore updates / Resume update notifications**
    (`POST /api/lm/loras/updates/ignore` `{model_id, should_ignore}` — verify exact
    field names from `baseModelApi.setModelUpdateIgnore` during implementation),
    **Same base / All versions** filter toggle (filtered client-side on `baseModel`),
    **View local versions** (`view-local` -> VLM mode `civitai_model_id`), View on CivitAI,
    refresh. (Respects settings `hide_early_access_updates` in list display — keep note.)
  - Per-version actions:
    - **Download** (only when `!isInLibrary`; disabled when `usageControl !== 'Download'`
      On-Site Only; ⚡ Early Access + Buzz price tooltip): resolves current local
      version's `modelRoot` and folder, calls `downloadVersionWithDefaults` ->
      `/api/lm/download-model` for default/primary file + `/ws/download-progress`.
    - **`N files`** badge (`fileCount > 1`): opens Download Wizard directly at
      **Step 4 File selection** (`openFileSelectionForVersion`).
    - **Delete** (only `isInLibrary && filePath`): confirm modal w/ thumb + version +
      file info -> `POST /api/lm/loras/delete {file_path}` (returns batch/Undo info).
    - **Ignore / Unignore version**: `POST /api/lm/loras/updates/ignore-version`
      (toggles `shouldIgnore` per version + toast).
    - Row external link: CivitAI modelVersion URL in new tab. Current file marked
      `Current` (matches current versionId), other local copies `In Library`.
  - **No active-version switch** (see §1). "Open local version" can be supported by
    `?model=<filePath>` navigation directly between loaded local copies when we have
    `filePath` from enriched record — cleaner than classic's VLM-only jump (can offer
    `View local versions` per classic for parity).
  - Canvas: **board 26**. Priority **P1 · S6** (Delete/Ignore easy parts can land S4/S2).

- **Duplicates mode (`Find Duplicates`)**:
  - `GET /api/lm/loras/find-duplicates` (forwards active `base_model`, `tag_*`,
    `model_type`, `folder`, `favorites_only` — groups same `sha256` with ≥2 models),
    badge `count` toggleable with `LS:show_duplicates_notification` (default `true`).
  - Duplicates mode: `#duplicatesBanner` (`Verify All`, `Keep Latest`, `Delete
    Selected (N)`, `Show notification` switch, `Exit Mode`), group sections
    (`Duplicate Group #i`, hash, `Metadata Hash` vs `Verified` badges, `Verify
    Hashes` -> `POST /api/lm/loras/verify-duplicates {file_paths}` recalculates disk
    SHA and unselects mismatches, `Select All`, `Keep Latest` selects all but highest
    `modified`, per-card checkbox & `Keep This`), delete via `/bulk-delete` + Undo.
  - SPA: **completely missing**; no URL param in classic to deep-open duplicates mode.
  - Recommendation: **P2 native** (specialized maintenance UI); **interim bridge
    needs classic help to be useful**: a plain link to `/loras?ui=legacy` lands on
    the normal grid, forcing the user to find Find Duplicates themselves. Propose
    either (a) small optional classic bootstrap param (e.g. `?ui=legacy&open=duplicates`
    or `&open=excluded`) handled in classic `loras.js`/`PageControls` (~20 lines in
    legacy JS, no new backend endpoint) so bridge links open the exact mode, or
    (b) build native Excluded now (cheap, P1) and bridge Duplicates with clear
    label. Decision **D9**. Native Duplicates not drawn on canvas now (explicitly deferred).

---

## 10. Cross-cutting primitives required before feature slices

1. **Action-capable Toast store + Undo toast** (`ToastHost.vue`, `stores/toasts.ts`):
   add `{actionLabel, onAction, durationMs, sticky?}`; supports Undo delete
   (`POST /api/lm/undo-delete {batch_id}` for single/bulk `batch_id`/`batch_ids`),
   Retry failed downloads, "Show updates" filter action. Canvas specimen on **boards 20 & 24**.
2. **Context menu primitives**: Reka `DropdownMenu` + `DropdownMenuSub` (submenu
   chevrons, 250ms grace or Reka pointer grace, viewport collision padding), checkable
   items (`DropdownMenuCheckboxItem`), disabled-with-reason (`title`/`aria-describedby`),
   danger red item variant. Reuse for Card menu, Bulk menu, Folder menu, Global menu,
   `More` dropdown and Sidebar View Options (can be one shared menu theme class).
3. **WS manager + Task store (`stores/tasks.ts`)**: single `/ws/fetch-progress`
   connection with reconnect/backoff fanning out to typed handlers (scan, metadata
   fetch without `type`, `example_images_progress`, auto-organize, filename template,
   `models_changed`, `cache_health_warning`); per-download sockets `/ws/download-progress?id=`
   keyed by `download_id` (or one active download socket pool with cleanup); HTTP
   fallback polling for example sync status and failed WS connects. Note **no replay
   on `/ws/fetch-progress` connect** -> REST status re-sync on reconnect for example
   sync (`example-images-status`) and scan state.
4. **File/rename side-effects in SPA state**: `/rename` and `move_model` change
   `file_path` -> update open `?model=` URL, selection keys (keyed by path in
   `selection` store!), favorite overrides and query caches (`['lora','detail',path]`,
   `['loras','list']`) so moving/renaming doesn't orphan an open detail sheet.
5. **Preview cache busting on card Replace preview**: `replacePreview` response
   `preview_url` or list `preview_url` must bust browser `<img>` cache (`&t=<now>` or
   backend `&v=mtime` — verify `/details` and list responses use
   `config.get_preview_static_url` which already appends `&v=mtime_ns` on disk stat;
   classic still appended `&t=` for list cache). Keep multipart field order
   `preview_file`, `model_path`, `nsfw_level`, `preview_source`.

---

## 11. Product & UX decisions to confirm (each has a recommendation)

| ID | Decision | Recommendation |
|---|---|---|
| **D1** | Copy syntax contract: SPA currently defaults to basename-only (`legacy`) and omits trigger words; classic defaults to folder path (`folder/name`) and appends trigger words when `include_trigger_words` is set | **Align classic** (read `lora_syntax_format` and `include_trigger_words` from settings; exact `\n-----------------\n` separator) |
| **D2** | Default sort on bare `/loras`: SPA `date:desc` vs classic `name:asc` | **Keep classic `name:asc`** when seeding for the first time (after user chooses a sort, keep persisted/URL choice) — or confirm if Studio's `date:desc` is deliberate |
| **D3** | Detail `←/→` keys: classic modal switches **prev/next model**; current SPA detail switches **stage images** | **Context split**: `ShowcaseLightbox` open or focus inside stage/image -> `←/→` switch media; otherwise (focus on detail sheet body/tabs/buttons) `←/→` switch **prev/next model**, matching classic modal muscle memory. Provide tooltip on prev/next buttons showing `←`/`→` when applicable |
| **D4** | Bulk selection on filter/folder/search change: classic persists selected items across filters; SPA clears them | **Adopt classic persistence** (selection survives filtering; Bulk bar always visible in bulk mode with `N selected · Clear` so off-filter items can be found/cleared). Safer once bulk delete/move show counts and confirm dialogs |
| **D5** | Metadata edit UX: classic per-field inline pencils vs consolidated **Edit drawer** with dirty footer `Cancel / Save changes` | **Consolidated Edit drawer** (board 22) for detail + small **quant/rating popovers** on card/menu; file rename clearly separated (`Renames file on disk` inline action or separate confirm so Save batch never surprises). Keep a low-emphasis "Open classic editor" item in More/bridge while iterating |
| **D6** | Download runner ownership: classic runs sequential downloads in the browser tab (stops if tab closed); backend SQLite queue has no runner | **Match classic in-tab runner for parity** (non-blocking Task Dock instead of modal overlay). Add a clear note in History/Dock when no downloads active; treat server-side queue executor as separate future backend project, not parity scope |
| **D7** | Expose Pause/Resume download buttons? Endpoints exist, classic web UI doesn't show them | **Ship Cancel only in first pass** (verified path); enable Pause/Resume in Task Dock only after sandbox verification with real aria2/coordinator downloads (endpoints stay in canvas dock design marked conditional) |
| **D8** | Replace preview NSFW level: classic card upload/drop resets `nsfw_level` to `0` (PG); detail Set-as-preview passes example's level | **Preserve current preview `nsfw_level`** on card upload/drop instead of resetting to 0 (avoids accidental NSFW unblur); user can change rating explicitly via rating popover |
| **D9** | Duplicates mode & P2 maintenance bridging: classic Excluded/Duplicates are in-page modes not reachable via URL, so `/loras?ui=legacy` bridge lands on normal grid | Build **Excluded view natively (P1, cheap)**. For Duplicates bridge interim, add a tiny classic bootstrap param (`?ui=legacy&open=duplicates` ~20 lines in legacy JS, opt-in) OR label bridge `"Open classic UI to find duplicates"` with one-click instruction. Recommend the tiny `open` param for Duplicates + Auto-organize Settings-related tools (no full legacy modal changes) |
| **D10** | Auto-organize dry-run preview modal: native now vs bridge (P1 vs P2) | Canvas ready (board 23). Recommend **bridge in S2** to keep Bulk core slices tight, then **native in S6** (or P2 batch with filename template) since preview table + pagination + conflicts is substantial |
| **D11** | Bulk loops concurrency & exit behavior: classic sequential per-item requests + auto-exit bulk on success | Keep **auto-exit bulk on full/partial completion** (parity) and use **bounded concurrency (4–8)** with cancellable progress task card and per-item failure summary toast (faster while preserving outcome contract) |
| **D12** | Classic app self-update / Banners / Settings / Doctor / Help on `/loras` | **Keep bridged to classic** for `/loras` parity slices (Settings, Doctor, Help shortcuts, app self-update modal + Banners). Only make bridges open a specific tab/section where classic supports query params |

Also note for later documentation hygiene: canvas `DetailStates` (board 15) still
contains pre-fix showcase copy ("在 Showcase 里只占预览位一次") from before
`65b21ad5`; we left existing boards untouched per request, and can refresh that one
caption when implementing `S1` if desired.

---

## 12. Recommended phased implementation order (after canvas confirmation)

All four user-selected priority areas are covered below. The order resolves
**shared dependency order** (URL/params -> menus & WS/toast primitives -> Bulk and
Filters -> editors -> downloads -> updates/versions) rather than leaving any of
the four areas behind. Each slice ships with Vitest unit/component tests, backend
pytest where routes/legacy params are touched, and sandboxed E2E only (no real-library writes).

### S1 — Browsing/URL foundation + high-frequency actions without new modals (P0/P1 quick wins)
- Query & state plumbing: `recursive` (`LS:loras_recursiveSearch`), repeated
  `base_model` (also fixes `?base_model=` deep links immediately and feeds filter
  panel later), `model_type`, `random:<seed>` sort item, expanded-folder persistence
  (`LS:loras_expandedNodes`), folder sidebar View Options menu (board 17; tree/list
  toggle can land S1 or S3 — recommend S1 for recursive + tree/list client switch,
  S3 for empty-folder unified-tree source), `active-filters` PUT watcher (tiny).
- Copy syntax fix (D1: trigger words + `lora_syntax_format` default), card video
  hover playback + NSFW re-blur toggle, bulk Favorite/Unfavorite label toggle (no dialog).
- Upgrade menu primitives (submenu, disabled hint, danger red, checkable) and ship
  **grouped Card context menu (board 16)** items that need no new dialog:
  Send to ComfyUI Append/Replace (**registry + `/update-lora-code` + Node Selector
  popover board 21** + card hover Send icon click-append/Shift-replace + standalone 503 handling),
  Replace preview via file picker (**board/preview cache bust**, `preview_nsfw_level` preserved per D8),
  Edit precision popover (**board 21**), Set model content rating popover (**board 20**),
  Open example images folder (`open-example-images-folder`), Refresh metadata
  (with progress toast / simple task item once S2 WS lands; interim cancellable promise).
- Exit: all covered actions work in plugin mode; standalone disables/warns Send
  cleanly; typecheck + vitest + targeted sandbox read/undo-safe checks (preview
  replacement tested in sandbox only, restored).

### S2 — WS + Task Dock foundation + Action Toasts + Bulk core + Delete/Exclude (P0/P1)
- WS client multiplexer (`/ws/fetch-progress`) + per-download socket helper +
  `stores/tasks.ts` + **bottom-right Task Dock compact state** (board 24, lifts above
  Bulk bar) + **action-capable Toast store** (board 20/24 Undo toast).
- Bulk completion: bar always visible in bulk mode incl. 0 selected; marquee drag
  selection (100ms/5px guard, edge auto-scroll); selection persistence per D4;
  **Bulk context menu (board 16)** for selected cards; **Add/Replace tags dialog
  (board 19)** with `/priority-tags` suggestions and Replace warning; **shared Move
  dialog (board 20)** (`move_model` + `move_models_bulk` + partial-failure summary);
  bounded-concurrency per-file loops (4–8) with progress/cancel and auto-exit per D11;
  bulk Copy all syntax, bulk Send to workflow via S1 node selector.
- Single & bulk destructive/organize: **Delete model (`/delete`) and Bulk delete
  (`/bulk-delete`) with 20s Undo (`/undo-delete`)** (board 20 confirms), **Exclude
  model** with confirm dialog (`/exclude`) and card skip/excluded badges minimal.
- Exit: E2E on sandbox models — select/marquee -> tags append/replace -> move ->
  bulk delete -> Undo restores files/sidecars; delete/exclude single model restores
  via Undo/unexclude (in sandbox Excluded listing verified via API).

### S3 — Filter inspector, presets, group/VLM & hover media preferences (P0/P1 filter block)
- URL + `LS:loras_filters` seeding model extended cleanly on top of S1's
  `base_model`/`model_type`/recursive params: `tag_include`/`tag_exclude`/`tag_logic`,
  `auto_tag_*`, `license_*` (`credit_required`, `allow_selling_generated_content`,
  `license_permission`), `model_type` multi.
- **Docked Filter Inspector (board 18)** replacing/extending Explore 02's 2-state
  chips with true tri-state chips, ANY/ALL include logic, tag search (`/search-tags`
  150ms debounce + abort) + `__no_tags__`, model sub-types, auto tags, license +
  More permissions collapse, active-filter chip strip (distinct `+tag` / `−tag`
  styles, Clear all), active-count funnel badge in header search.
- **Presets in `settings.filter_presets.loras`** via `POST /api/lm/settings`:
  inline Add naming validation, duplicate overwrite confirm, apply with base-model
  `*` wildcard resolution + `__EMPTY_WILDCARD_RESULT__` empty state, active preset
  indicator/deactivation on manual edit, two-click `×` delete (3s window).
- **Toolbar model subtype dropdown (board 17)** + **Group by model toggle + card
  `N versions` link + native VLM mode (`civitai_model_id` + `version_id:desc` +
  VLM banner chip + `loras_sort_grouped` swap)** (board 26 chip).
- Hover media polish: `card_info_display` CSS state, `card_preview_cycle` local/remote
  crossfade respecting reduced-motion & `show_only_sfw`, sidebar `showEmptyFolders`
  (switch folder source to `unified-folder-tree`+`folders` when enabled, or backend
  `folder-index` extension — prefer classic endpoints without backend change),
  breadcrumb dropdowns (P2 optional).
- Exit: filter combinations verified against classic backend list counts in
  sandbox; presets round-trip settings; URL reload/back restores all filter state.

### S4 — Metadata Edit drawer + detail/Lightbox workflow actions (P1)
- Widen `saveModelMetadata` TS type and normalize cache merge helper (`auto_tags`,
  quant authoritative fields, shallow `civitai` merge in query cache).
- **Edit Metadata drawer (board 22)** on detail sheet (opened from pencil button,
  replacing classic tab bridge on primary pencil): Basics, Prompting (trigger words
  reorder + usage tips structured editor -> stringified JSON), Tags & Notes
  (suggestions + lowercase preview + Show-notes empty state), Links & Creator
  (opens S6 Relink/Link modals — until S6 lands keep those two rows as explicit
  buttons wired or S6 pulled just before this row), Media & precision (quant + rating).
  Dirty tracking + batched one `save-metadata` patch on Save; **file rename via
  `/rename`** as separate confirmed action updating `?model=` URL & caches.
- Card clickable quant badge + HIGH/LOW / usage meta chips optional (quant badge
  priority), card footer icon per `model_card_footer_action` (folder icon ->
  `/has-example-images` -> OS open or 2-choice Download/Import sheet reusing wizard/dialogs).
- Lightbox/Showcase **Send image to workflow** (`POST /api/lm/send-image-to-workflow`
  after registry target selection; hidden/disabled in standalone and videos);
  detail `←/→` context split per D3 + `Delete` key confirm guard per classic.
- Exit: sandbox edit round-trip verifies `.metadata.json` updated and
  `.civitai.info` untouched (hash/mtime check), trigger/usage tips flow into Copy
  syntax and Send to workflow.

### S5 — Download Wizard + complete Task Dock/History + Batch Summary + Example sync (P0/P1 download block)
*(If "download model" is your #1 pain point, pull this block ahead of S3/S4 — it
only depends on S2's Task Dock and S2's dialogs, and S2 already provides Task Dock.)*
- Full Download Wizard 5 steps (board 25): multi-URL validation & source-family
  check, batch review w/ version changes/dedup, version cards (`In library`,
  `Partially downloaded`, `Previously downloaded`, EA/Paid/On-site badges, `N files`),
  conditional file variant picker with routing-group lock, Destination with
  `download/routing` rule hint + roots + folder browser + `create-folder` +
  autocomplete + Use-default-path toggle. Entry points: toolbar Download, `D` shortcut
  (opens native wizard instead of classic page), Versions `Download` / `N files` (S6).
- In-tab sequential download runner (D6) -> `/ws/download-progress?id=` in Task
  Dock (`Downloading` vs `Indexing metadata…` phase, byte speed/ETA, Cancel via
  `cancel-download-get`), post-transfer cache reconcile; EA 401 and On-Site Only
  handling; **Download Batch Summary dialog with Retry failed** (board 25 rail spec).
  Pause/Resume download only if verified per D7.
- Header **Bell Task Center popover** (board 24) `Active` / `History` tabs with
  Retry / dismiss; history kept bounded client-side (no fake server queue).
- **Example images download/sync** (card/bulk missing & force routes, global
  missing/reprocess routes, unified Task Dock Example Sync adapter combining WS
  `example_images_progress` with 2s `example-images-status` polling and Pause/
  Resume/Stop endpoints, failure summary + errors, missing-path dialog reusing
  Import dialog blocked style) + menu items on card/bulk/global menus + detail
  Showcase toolbar action if desired. Toolbar `Fetch` (`fetch-all-civitai`)
  integrated as native Task Dock metadata-fetch task with **Download failure CSV**
  action (or bridged first within S5 and native in S6).

### S6 — Updates, enriched Versions, Link/Relink, native Excluded & folder ops (P1 close-out)
- **Check updates** actions (global/caret menu on board 17, card/bulk/folder):
  first-run confirm dialog (`LS:ack_check_updates_for_all_models`, board 26),
  indeterminate Task Dock card with `cancel-task`, result toast with
  `N updates` + gate (`became_free`/`new_gate`) summary + **`Show updates` action**
  setting `?updates=1`.
- **Enriched Versions tab (board 26)** switching data source to
  `/api/lm/loras/updates/versions/{model_id}?refresh=false`: `Current`/`In Library`/
  EA countdown/Paid Buzz/`Ignored`/`On-site only` badges, Download (resolving current
  root/folder -> S5 download runner), `N files` -> opens S5 wizard at File step,
  Delete local version confirm (reuses S2 delete modal + Undo), Ignore/Unignore
  version + model-level Ignore updates, Same base/All toggle, `View local versions`
  (uses S3 VLM), external link, refresh.
- **Relink CivitAI / Link Model Source dialogs (board 21)** wired from context menu
  Link submenu and Metadata drawer link rows (`/relink-civitai`, `/set-hf-url` via
  `/model-sources` hints), in-place card patch.
- **Native Excluded view (board 27)**: `viewMode='excluded'` shell state + banner
  with Back (restores prior folder/fav/updates/bulk snapshot), hides breadcrumb/filters/
  bulk/download/fav/updates/toolbar extras like classic, uses `/excluded` endpoint
  (`group_by_model` stripped server-side), card menu swaps `Exclude` -> **`Restore`**
  (`/unexclude`, exits excluded view on success per classic) and keeps Delete.
- **Folder context ops native finish**: header `+` and context menu (**board 17**):
  inline create-subfolder (`resolve-folder` + `create-folder`), inline rename-folder
  (multi-root select + rekey `folder` URL/LS/expandedNodes), `scan-folder`
  (scoped scan + Task Dock scan progress), `check-folder-updates` (POST + toast);
  folder `apply-filename-template` & `delete-folder` dry-run modals (board 23) either
  native here if approved or left on the P2 bridge list.
- **Virtualization perf gate** before declaring `/loras` default-ready on large
  libraries (virtual grid or validated windowing for 5k+ models).
- Exit: full `/loras` native parity checklist green except explicit P2/Bridge items.

### P2 / Bridge list (explicitly deferred or bridged, with UX rules)
- **Duplicates native mode**: deferred P2. Interim `More`/global menu `Find
  duplicates (classic UI)` link — pair with tiny classic `?ui=legacy&open=duplicates`
  bootstrap hook (D9) so link actually opens Duplicates mode.
- **Apply filename template** (library/folder/bulk) & **Delete folder dry-run modal**:
  P2 bridge (or native late S6 with board 23 specs ready).
- **AI agent enrich (`enrich-hf-llm` / bulk)**: P2 bridge / menu item disabled with
  reason until agent flow migrated.
- **Global `apply-filename-template`, `fetch-missing-license`**: P2 bridge menu items
  in global context menu / More menu (or trivial native POST + toast for license fetch).
- **Settings, Doctor, Help (`?` shortcuts cheatsheet can be small native dialog later),
  App self-update (`update_modal`) + Banners, `/statistics`, other pages**: keep
  explicit bridges to classic for `/loras` slices.
- **Enhancements beyond classic (optional, not parity requirements)**: server-side
  persistent download queue runner, bulk "Download all updates" sheet, Lightbox
  zoom/pan, Lightbox param copy sidebar.
