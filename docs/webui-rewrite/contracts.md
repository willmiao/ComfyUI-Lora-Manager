# LoRA Library parity contract (legacy → Studio Console)

Evidence: audit of legacy LoRA page (`templates/loras.html`, `static/js/loras.js`, `static/js/components/controls/LorasControls.js`) on commit `fae15b87` plus read-only GET probes against live `http://127.0.0.1:8188` (2026-12-22: **939 LoRAs / 2 roots**). Preview-gate lines describe the implemented `py/routes/webui_next.py` + `webui/` slice on this branch. Paths are repo-relative.

## 1. Routes, URLs, reverse proxy, storage

**Page routes.** `GET /loras` renders legacy `loras.html` via `ModelPageView` (`GET /{prefix}`, `py/routes/model_route_registrar.py:165`); `GET /loras/recipes` is the separate legacy Recipes page; `GET /loras/` is 404 (observed) — keep links slashless. Legacy `/loras` ignores its query server-side; static mounts are `/loras_static` → `static/`, `/locales` → `locales/` (`py/lora_manager.py:169-175`).
Parallel preview gate (`py/routes/webui_next.py`): allowlist is **only** `/loras` (not `/loras/recipes`). `?ui=next` serves the manifest-built Vite shell and sets `lm_ui_next=1` (`Path=/`, `HttpOnly`, `SameSite=Lax`, 30 days); subsequent `/loras` GET/HEAD with that cookie serve the shell. `?ui=legacy` bypasses to the legacy handler for that request **without** clearing the preview cookie (safe per-request bridge for legacy detail/settings/download links); `?ui=exit` bypasses and clears the cookie (the SPA's “Leave preview” action); `?ui=legacy&clear_preview=1` does the same. Missing/invalid manifest or assets logs a warning and falls back to legacy **without** setting the cookie. Shell is `Cache-Control: no-store`, COOP `same-origin`/COEP `require-corp`, assets relative (`{{rel_prefix}}loras_static/webui/...`), theme pre-paint reads `lora_manager_theme` / `lora_manager_theme_preset`; no legacy base-path monkey-patch is inlined because the SPA runtime adapter prefixes API/media/WS URLs itself. APIs/static are untouched.

**Reverse proxy/base path.** Legacy Jinja uses `relative_root_prefix` (`py/utils/url_utils.py:6-18`: `/loras`→`""`, `/loras/recipes`→`"../"`). `templates/components/base_path_bootstrap.html:18-30` derives `window.LM_BASE_PATH` from known page suffixes (`/loras/recipes`, `/loras`, `/checkpoints`, …) and patches `fetch`/XHR/WebSocket and URL attribute setters, so root-absolute `/api/lm/...` and `/loras_static/...` work under `/comfyui`, `/ComfyBackendDirect`, etc. The current shell renderer includes no base-path bootstrap; the SPA must prefix root-absolute API/media/ws/router URLs itself (`webui/src/runtime/adapter.ts` does). JSON `preview_url` values are root-absolute and mount-relative, not CDN URLs.

**URL patterns.** Legacy keeps folder/filters/search/sort in localStorage, not URL. Cold load accepts a one-shot `?folder=<rel>` and repeated `?base_model=<name>` (`temporaryModelLaunch.js`): sets folder/base-model filters for the first load only; absent `folder` = library-wide, absent `base_model` = no base filter. Deep link `#model=<encodeURIComponent(absolute file_path)>`: on load and `hashchange`, `loras.js:10-28` fetches `GET /api/lm/loras/details?name=...`, opens the modal, then `history.replaceState(null, '', pathname + search)` (hash stripped, query kept). Recipes use `#recipe=<id>`. The new SPA additionally syncs `?folder=&q=&sort=&fav=&updates=` (`webui/src/features/library/libraryQuery.ts`) — a new contract, not legacy; keep `#model=` and `?ui=` working.

**localStorage** (`lora_manager_` prefix added by `static/js/utils/storageHelpers.js`; unprefixed legacy keys migrate on read).
- Theme: `lora_manager_theme` ∈ `auto|light|dark` (default `auto`). Shared `lora_manager_theme_preset` accepts the 15 Studio Console IDs (`default|nord|midnight|monokai|dracula|solarized|terracotta|obsidian|linen|celadon|matcha|sakura|sumi|dusk|phosphor`); legacy only applies its 6 classic IDs and visually falls back to `default` for unknown IDs without overwriting the stored value (`gruvbox`→`midnight` migration still writes). New UI normalizes unknown IDs to `default` on read and applies preset CSS via `<html data-theme="light|dark" data-theme-preset="...">` (`templates/base.html`, `uiHelpers.js`, `webui/src/runtime/theme.ts`; all three pre-paint bootstraps normalize the attribute). Optional `lora_manager_custom_accent` (new UI only, configured in Settings Interface) stores a custom accent seed and `lora_manager_custom_accent_derived` caches its derived light/dark token maps for pre-paint application; legacy ignores both keys.
- LoRA page keys: `loras_activeFolder` (rel folder; `''` = root), `loras_expandedNodes` (string[]), `loras_displayMode` (`tree` default | `list`), `loras_recursiveSearch` (bool, default `true`), `loras_showEmptyFolders` (bool, default `true`), `loras_sidebarDisabled` (bool; default visible for loras), `loras_sort` and `loras_sort_grouped` (independent prefs per `group_by_model`), `loras_filters` (JSON snapshot; search and `__EMPTY_WILDCARD_RESULT__` excluded), `loras_search_prefs` (`{options:{filename,modelname,tags,creator,triggerWords}}`), `loras_preview_versions` (file_path→version), `_sidebar_migration_done`, `loras_alphabetBarCollapsed` (excluded scope).
- sessionStorage (`lora_manager_` prefix): `recipe_to_lora_filterLoraHash(es)`, `filterRecipeName`, `viewLoraDetail`, `vlm_model_id/name/base_model/page_type/prev_sort`, `vlm_prev_folder_<page>`; transient only.
- **Backend settings, not localStorage** (`GET /api/lm/settings` → `{success, settings, messages}`): `display_density` (`default|medium|compact`), `card_info_display` (`always|hover`), `model_name_display` (`model_name|file_name`), `blur_mature_content` (`true`), `mature_blur_level` (`PG13|R|X|XXX`, default `R`), `show_only_sfw` (`false`), `card_blur_amount` (`8`), `autoplay_video_previews` (`false`), `card_preview_cycle` (`true`), `card_preview_cycle_interval` (`2`), `show_version_on_card` (`true`), `show_quantization_on_card` (`true`), `model_card_footer_action` (`replace_preview` in backend defaults; `example_images` valid; live was `replace_preview`), `group_by_model` (`false`), `sticky_controls` (`false`), `language` (`en`). Defaults: `py/services/settings_manager.py:177-230`; live user values may differ (live probe had `model_name_display=file_name`, interval `0.5`, centralized sidecars). Density = grid class `default|medium|compact-density`; hover mode = `body.hover-reveal`.

## 2. API contract (read-only probes)

### `GET /api/lm/loras/list`
Response: `{items, total, page, page_size, total_pages}`. Query params (defaults when omitted are in parentheses; repeatable noted):

| group | params |
|---|---|
| pagination/sort | `page` (1), `page_size` (20 server; legacy client sends 100; capped at 100), `sort_by` (server `name` = `name:asc`; legacy page always sends explicit `key:order`) |
| scope | `folder` (library-relative; `folder=` **empty string** matters: with `recursive=false` it returns only root-level models — live 2, whereas omitting `folder` returns 939), `recursive` (`true`; legacy sends explicit bool), repeatable `folder_include`/`folder_exclude` (page unused) |
| text | `search`, `fuzzy=true` (LoRA route aliases it to `fuzzy_search=true`; legacy sends when search non-empty) or `fuzzy_search=true`; with search legacy sends `search_filename=true`, `search_modelname=true`, `search_tags=true`, `search_creator=false`, `search_trigger_words=false`. Backend defaults: filename/modelname true; tags/creator/trigger_words/wildcard_keys false. Server strips a known model extension from the query; exact hash/id matching is always on (sha256, first 10, autov3, CivitAI modelId/id). `search_tags` is fuzzy with `fuzzy`; trigger words are substring-only, never fuzzy (`model_query.py:448-575`). |
| flags | `favorites_only=true`, `update_available_only=true`, `group_by_model=true` (live totals: 939, 4, 12, 751) |
| facets | repeatable `base_model=<exact name>`, `model_type=<lora\|locon\|dora>` (also `civitai_model_type`), `tag_include` / `tag_exclude` / `auto_tag_include` / `auto_tag_exclude`, `tag_logic=any\|all` (default `any`), `credit_required=true\|false`, `allow_selling_generated_content=true\|false`, `license_permission=<key>:<include\|exclude>` with keys `sellModel`, `genServices`, `merges`, `mergeRelicense` |
| special | `civitai_model_id=<id\|hf:...>` (VLM; suppresses normal folder/group), `first_letter=#\|A-Z\|@\|漢` (alphabet, excluded scope), `lora_hash` / `lora_hashes=csv` (recipe), `hash` / `hashes` (JSON array), `name_pattern_include` / `name_pattern_exclude` / `name_pattern_use_regex` |

List item shape (verified keys): `model_name, file_name, preview_url, preview_nsfw_level, base_model, folder, sha256, hash_status, autov3, quantization, quantization_source, file_path, file_size, modified, tags, from_civitai, usage_count, usage_tips, notes, favorite, exclude, update_available, skip_metadata_refresh, sub_type, civitai, auto_tags, version_count, source_platform, source_url, source_model_id, source_version_id, hf_url`.
- `preview_url` = `/api/lm/previews?path=<urlencoded absolute path>&v=<mtime_ns>` or `""` (6/939 live); client fallback `/loras_static/images/no-preview.png`. `preview_nsfw_level` is a bitmask; live distribution `{0:78, 1:617, 2:161, 4:54, 8:19, 16:9, 32:1}`.
- `file_size` bytes (live min 9,910 / max 7,605,507,256); `modified` unix seconds float; `folder` library-relative; `file_path` absolute with `/`.
- `civitai` (list = minimal; `py/services/base_model_service.py:1131 filter_civitai_data`): `{id (version id), modelId (model id), name (version name), creator:{username,image?}, trainedWords?}`; `{}` when none (16/939), present-but-no-`name` 4/939 (e.g. trainedWords-only), `trainedWords` present 648/939. `publishedAt`/`images` are **not** in list payload (0/939; sorting by `published` still works).
- `sub_type` lowercase: live `lora` 891, `locon` 42, `dora` 3, **`checkpoint` 3** (those 3 are in list total 939 but absent from `/model-types`, whose counts sum 936). `auto_tags` non-empty 55/939 (e.g. `HIGH`/`LOW`); `quantization` non-empty 3/939.
- `version_count` is `null` unless `group_by_model=true`; grouped mode dedupes by CivitAI modelId (+base model when `version_grouping=same_base`), returns newest representative + integer `version_count` (live total 751; e.g. 16 versions).

### Other endpoints
| endpoint | request / response (observed) |
|---|---|
| `GET /api/lm/loras/folders` | `?include_empty=1` (or `true`) adds OS-empty dirs; `{folders:[...]}` flat, sorted, includes root `""`; live 141 entries (incl. `""`; folders directly holding models) vs 192 with empties (`Anima/empty` etc.). |
| `GET /api/lm/loras/folder-index` | optional `?use_active_filters=true`; `{success, root:{count, folders:{name:node}, items:[{relative_path, model_name}]}}`; node `count` = subtree total, items = direct models only; excludes `exclude:true`; always non-empty folders, no `include_empty`. Live root 939, 175 tree nodes; `Anima` 85 (root items 7), `Flux.1 D` 292, `Illustrious` 246 — match `/list?folder=X&recursive=true`; root items 2. `use_active_filters=true` rebuilds from the server-side active-filters store (legacy `PUT /api/lm/loras/active-filters`), not from list query params. |
| `GET /api/lm/loras/unified-folder-tree` | `?include_empty=1`; `{success, tree:{name:{children...}}}` nested maps, leaves `{}`, no counts; merges roots into relative paths. |
| `GET /api/lm/loras/roots` | `{success, roots:[abs...], root_details:[{path,label,reachable,available,models}]}`; live 2 roots (`.../models/loras` 79 + `.../extra_loras` 860 = 939). |
| `GET /api/lm/loras/base-models` | `?limit=20` (max 100; invalid resets 20); `{success, base_models:[{name,count}]}`; live top: Flux.1 D 296, Illustrious 250, Anima 86, Pony 67, SDXL 1.0 47, NoobAI 43… |
| `GET /api/lm/loras/model-types` | `?limit=20` (1–100; invalid resets 20); `{success, model_types:[{type,count}]}`; lowercase valid LoRA subtypes only (live 891/42/3). |
| `GET /api/lm/loras/top-tags` | `?limit=20` (max 200; invalid resets 20); `{success, tags:[{tag,count}]}`; live style 538, anime 269, woman 216… |
| `GET /api/lm/loras/search-tags` | `?q=&limit=20`; `{success, tags:[{tag,count}]}` for tag autocomplete. |
| `GET /api/lm/loras/details` | `?name=<file_name\|stem\|rel path\|abs file_path>`; `{success, metadata, use_new_license_icons}`; 404 `{success:false,error:"LoRA not found in the local library"}`. **`metadata` is the raw cache entry, not the list shape**: `size` not `file_size`, `sub_type` may be missing, full `civitai` (incl. images/model/description), `description`, `modelDescription`, `license_flags`, `metadata_source`, `db_checked`, `last_checked_at`, `civitai_deleted`; `preview_url` is the static URL. Used by `#model=` deep links. |
| `GET /api/lm/loras/metadata` | `?file_path=<abs>`; `{success, metadata, partial, offline}`; full CivitAI metadata for the detail modal (`baseModelApi.js:2312`); merge into list data, never drop list fields; `partial`/`offline` drive the banner. |
| `POST /api/lm/loras/save-metadata` | body `{file_path, ...patch}`; patch keys used by UI: `favorite`, `notes`, `tags`, `base_model`, `model_name`, `preview_nsfw_level`, `skip_metadata_refresh`, `quantization`, `usage_tips`, `modelDescription`, `civitai:{name}`, creator; response `{success:true, auto_tags:[...]}` (+`quantization`, `quantization_source` when sent); 400 path outside roots; 409 missing file (`"Model file no longer exists; refresh the model list before editing metadata"`). |
| `GET /api/lm/loras/scan` | **state-changing GET**: `full_rebuild=false\|true` (default false), repeated `roots=<abs root>`, `folder=<rel>`; scope + `full_rebuild=true` → 400; unknown root → 400; `{status:"success"\|"cancelled", message, ...summary}` (`summary` = added/removed/reconcile counts and scanned_roots/scope_label/skipped_roots/unavailable_paths/kept_unreachable; full rebuild may omit summary). Progress on WS `/ws/fetch-progress` (`scan_progress`); cancel `POST /api/lm/loras/cancel-task`; then reload list + sidebar. |
| `GET /api/lm/loras/excluded` | `?page=&page_size=&sort_by=&search=&fuzzy=`; list-shaped response; service applies only search/sort/pagination (`group_by_model` stripped; folder/base/tag/favorite flags ignored); items have `exclude:true`; live total 4. |

Adjacent calls used by legacy: `POST /api/lm/loras/fetch-all-civitai` (batch metadata fetch, WS progress, 409 if running); `POST /api/lm/loras/updates/refresh` + `GET .../updates/status` (update check); `GET /api/lm/loras/letter-counts` (excluded alphabet); `GET /api/lm/loras/civitai/versions/{modelId}` / `.../model/version/{id}`; mutations `POST exclude|unexclude|delete|bulk-delete|rename|move_model|move_models_bulk|add-tags|create-folder|delete-folder|rename-folder|forget-folder`; `GET .../resolve-folder?folder=`; `GET /api/lm/has-example-images?model_hash=`; download wizard uses `POST /api/lm/download-model` (`{model_id, model_version_id, model_root, relative_path, use_default_paths, use_save_dir_as_root, download_id, source?, file_params?}`) and `POST /api/lm/download-model-source` for HF/ModelScope, progress WS `/ws/download-progress?id=`. Misc: `GET /api/lm/version-info` → `{success, version:"1.3.4-fae15b8", has_git:true}`; `GET /api/lm/init-status` → `{status:"complete", progress:100, details}`; `GET /api/lm/stats/collection-overview` → `{success, data:{total_models:1000, lora_count:939, checkpoint_count:55, embedding_count:6, total_size:642465644592, lora_size:172018858053, total_generations:2568, unused_loras:827, model_types_distribution:{...}}}`.

## 3. Legacy behaviors to preserve or consciously drop

- **Layout/state.** Sticky topbar controls + breadcrumb, folder sidebar, card grid (`#modelGrid`), virtual-scroll/infinite scroll, `page_size=100`. Sidebar defaults: tree view, recursive on, empty folders shown, expanded nodes persisted; root selected via sidebar header title (`Root`), nested folders via tree node; chevron expands without selecting (both persisted). Selecting a folder updates `loras_activeFolder`, reloads from page 1; breadcrumbs navigate; list view is flat; recursive toggle only in tree mode. Empty folders are dimmed when empty-folder display is on. `refresh` re-reads tree + selection. Folder context menu: scan folder, check updates, apply filename template, new subfolder, rename, delete. Drag card → folder moves (later milestone).
- **Favorites/updates toggles.** Header buttons toggle state only (not persisted), append `favorites_only`/`update_available_only`, reload from page 1, update active styling; both can be active; cleared on entering excluded view. Live: 4 favorites, 12 updates.
- **Search.** Header input + options panel; `Ctrl/Cmd+F` focuses/selects; 300 ms debounce; `Escape` in input clears and reloads; at least one option stays active (toast otherwise); `minSearchLength: 2` exists but is **not** enforced. Effective default search fields: **filename, modelname, tags ON; creator, triggerWords OFF** (`templates/components/header.html:275-280`; backend defaults tags=false — the page always sends the flags with non-empty search). LoRAs always send `fuzzy=true`; search is transient (not in `loras_filters`), only `loras_search_prefs` is persisted.
- **Sort.** Legacy default `name:asc` (not `date:desc`). Options/labels: `name:asc` A–Z, `name:desc` Z–A, `date:desc` Newest, `date:asc` Oldest, `published:desc/asc` Newest/Oldest, `size:desc` Largest, `size:asc` Smallest, `usage:desc/asc` Most/Least, `tag_order:asc/desc` Configured/Reverse order, `versions_count:desc/asc` Most/Fewest versions, `random` Randomize. Picking Random re-seeds `random:<seed>` every time and reselecting it re-rolls; sort value `version_id:desc` is injected only for View Local Versions. Legacy accepts old stored `name|date|size` and converts; grouped mode swaps between `loras_sort` and `loras_sort_grouped`. Backend accepts all of these (`model_cache.py:14-30`, `model_query.py:128-155`).
- **Card anatomy.** Click opens the modal (unless bulk mode). Top-left: sub-type badge (`LoRA/LYCO/DoRA`; display names are **`LoRA`, `LyCORIS`, `DoRA`** in `constants.js:104-124`) + base-model **abbreviation** (`Flux.1 D`→`F1D`, `Illustrious`→`IL`), update/skip-refresh/excluded badges. (Legacy never prints the raw base-model name or file size on the card.) Header actions: favorite star, CivitAI globe (or source/HF URL when no CivitAI id), send-to-workflow (click append / shift-click replace; tooltip says so), copy LoRA syntax. Footer: display name (`model_name_display`), version row with `HIGH`/`LOW` auto-tag pills, **version name = `civitai.name`** (omitted when empty or `show_version_on_card=false`), or in grouped mode a **`N versions`** link (`version_count>1`) replacing version name/badges; quantization badge if set; `N×` usage count if >0; footer action = `example_images` folder/access modal or `replace_preview` per setting. `file_size` appears only in the modal (`formatFileSize`, 1 decimal, B–GB; 0 → `N/A`).
- **Preview/hover.** `preview_url` empty or load error → `/loras_static/images/no-preview.png`. Hover: card lift/shadow/border; if `card_info_display=hover`, header/footer fade in on card hover (body `.hover-reveal`); static previews cycle example images on hover when `card_preview_cycle=true` (interval seconds setting); videos hover-play; `autoplay_video_previews` controls autoplay.
- **NSFW blur.** `blur_mature_content` default `true`; threshold from `mature_blur_level` default `R`=4; condition `blur_mature_content && preview_nsfw_level >= threshold`; levels are bitmask 1 PG / 2 PG13 / 4 R / 8 X / 16 XXX / 32 BLOCKED; CSS blurs preview 25 px; overlay text (`Mature Content`, `R-rated Content`, `X-rated Content`, `XXX-rated Content`), per-card eye toggle and `Show` button are in-memory only (not persisted). `show_only_sfw` default false is a **backend** list filter (`preview_nsfw_level` absent or `< R`), not a card-blur flag. Do not force blur just because `show_only_sfw` is on.
- **Bulk mode.** `B` or Bulk button toggles; `Ctrl/Cmd+A` enters bulk + selects all currently loaded (virtual-scroller) items; inside bulk plain card click toggles selection and sets the anchor, `Shift+click` selects the inclusive range from the anchor in list order (replacing selections outside the range), `Ctrl/Cmd+A` selects all loaded, `Esc` exits, clicking blank page content clears selection and exits; card action icons hidden, selected cards highlighted. Right-click a selected card opens the bulk menu; right-click an unselected card in bulk opens nothing. Bulk actions (all via right-click): add tags, set base model, set favorite, set content rating, refresh metadata, check updates, rematch/reimport (recipes), skip/resume metadata refresh, send/copy, move all, auto-organize, apply filename template, download example images, delete selected. Shortcuts are ignored while typing in inputs; modal-open suppresses page shortcuts.
- **Context menus.** Normal right-click on a card → per-card menu (refresh metadata, check updates, edit precision, link CivitAI/model source, copy syntax, send append/replace, open/download examples, replace preview, set content rating, move to folder, exclude/restore, delete). Right-click blank page content → global menu (download example images, check model updates, apply filename template, fetch missing licenses, cleanup example images, manage excluded models, group by model, rematch recipes). Right-click outside `.page-content` opens nothing.
- **Refresh/scan.** `R` and Refresh = incremental scan of all roots (`GET scan?full_rebuild=false`); dropdown "Rebuild Cache" = `full_rebuild=true`; per-root rows come from `/roots` `root_details` (`roots=<abs>`; offline disabled + toast); sidebar folder "Scan folder" uses `folder=<rel>`. GET scan is side-effectful; show progress from WS and allow cancel; reload list + sidebar afterwards. `Fetch` is the separate bulk CivitAI metadata fetch (`POST fetch-all-civitai`), not a scan.
- **Download dialog.** `D` or Download opens the unified modal for the active type: URL → optional multi-URL batch → version → optional file selection → location/root → start; `POST /api/lm/download-model`; progress WS. Preserve if P0 scope includes writes; otherwise keep the button leading to the legacy bridge.
- **Detail modal.** Card click opens the shared model modal; it loads full metadata from `/metadata?file_path=` and renders info, tags, examples, notes/usage tips, etc. `#model=` deep link uses `/details?name=`, then the same modal; remove only the hash from the URL. There is a `hashchange` listener so new deep links open without reload.
- **Excluded view.** Entered from global context menu → Manage Excluded Models via `pageControls.enterExcludedView()`; snapshot active sort/folder/filters/flags, then call `/excluded` with search/sort/pagination only; hide fetch/download/bulk/duplicates/favorites/updates/filters/breadcrumb/alphabet; show a banner with Back that restores the snapshot. Live 4 items.
- **Explicit roadmap exclusions** (not present in new app): alphabet bar, `Alt+letter` shortcuts, `@`/CJK filters. Note legacy **does** have them: A–Z + `#` numbers + `@` special + `漢` CJK chips + counts from `GET /api/lm/loras/letter-counts`; `Alt+A–Z`, `Alt+0`/`)` for `#`, `Alt+2`/`@` for special, `Alt+C` for CJK; `first_letter` query; persisted `loras_alphabetBarCollapsed` (`static/js/components/alphabet/AlphabetBar.js:134-171`, `templates/components/alphabet_bar.html`). Leave `/letter-counts` and `first_letter` server-side for Quick Pick/legacy; do not build new UI for them.

## 4. i18n

- Catalog: `locales/en.json` (canonical; 2-space JSON), other locales in `locales/*.json`; served raw at `GET /locales/<locale>.json` (`application/json`, live 175 KB for en) and loaded by the legacy client from `locales/`; server `py/services/server_i18n.py` loads the same files for Jinja. New SPA can fetch `/locales/<locale>.json` (locale from `settings.language`, default `en`; fallback to `en`).
- `[TODO: Translate] ` prefix marks untranslated strings; both server (`server_i18n.py:8-25`) and client (`static/js/i18n/todoPlaceholders.js`, SPA `webui/src/i18n/index.ts`) strip the leading marker recursively so untranslated entries degrade to embedded English. Live catalog: `en` 0 TODO, `de`/`es`/`fr`/`ja`/`ko`/`ru`/`zh-CN`/`zh-TW` 0, `ar` 48, `he` 41 (at probe). Keys are nested, interpolated as `{name}`.
- Small key set the new app should reuse:
  - Header/nav: `header.appTitle` "LoRA Manager"; `header.navigation.{loras,recipes,checkpoints,embeddings,other,workflows,wildcards,statistics}` = "LoRAs"/"Recipes"/"Checkpoints"/"Embeddings"/"Other"/"Workflows"/"Wildcards"/"Stats"; `header.search.placeholder` "Search"; `header.search.options` "Search Options"; `header.search.searchIn` "Search In:"; `header.search.filters.{filename,modelname,tags,creator,triggerWords}` = "Filename"/"Model Name"/"Tags"/"Creator"/"Trigger Words"; `header.theme.{toggle,presets,mode,light,dark,auto}` = "Toggle theme"/"Theme Presets"/"Mode"/"Light"/"Dark"/"Auto".
  - LoRA controls: `loras.controls.sort.*` (values under `locales/en.json`; table above mirrors labels); `loras.controls.favorites.title` "Show Favorites Only"; `loras.controls.updates.title` "Show models with updates available"; `loras.controls.updates.check` "Check updates"; `loras.controls.refresh.title` "Refresh model list"; `loras.controls.refresh.full` "Rebuild Cache"; `loras.controls.bulk.title` "Bulk Operations"; `loras.controls.fetch.action` "Fetch" / `.title` "Fetch metadata from CivitAI"; `loras.controls.download.action` "Download" / `.title` "Download from URL"; `loras.controls.modelType.{title,all,multiple}` = "Filter by model type"/"All Types"/"{count} types".
  - Sidebar: `sidebar.modelRoot` "Root"; `sidebar.treeView` "Tree view"; `sidebar.listView` "List view"; `sidebar.recursiveOn` "Include subfolders"; `sidebar.showEmptyFolders` "Show empty folders"; `sidebar.createFolder` "New folder"; `sidebar.collapseAll` "Collapse All Folders"; `sidebar.hideOnThisPage` "Hide sidebar on this page".
  - Cards/blur: `modelCard.actions.{toggleBlur,show,addToFavorites,removeFromFavorites,viewOnCivitai}` = "Toggle blur"/"Show"/"Add to favorites"/"Remove from favorites"/"View on CivitAI"; `modelCard.nsfw.{matureContent,rRated,xRated,xxxRated}` = "Mature Content"/"R-rated Content"/"X-rated Content"/"XXX-rated Content"; `modelCard.footer.versionCount` "{count} versions".
  - Bulk/context: `loras.bulkOperations.selected` "{count} selected"; `loras.bulkOperations.addTags`, `.setBaseModel`, `.setFavorite`, `.setContentRating`, `.skipMetadataRefresh`, `.moveAll`, `.deleteAll` ("Add Tags to Selected"/"Set Base Model for Selected"/"Set as Favorite"/"Set Content Rating for Selected"/"Skip Metadata Refresh for Selected"/"Move Selected to Folder"/"Delete Selected"); `globalContextMenu.groupByModel.label` "Group by Model"; `globalContextMenu.manageExcludedModels.label` "Manage Excluded Models"; `modals.contentRating.title` "Set Content Rating".
  - Toasts: `toast.api.fetchFailed` "Failed to fetch {type}s: {message}"; `toast.api.reloadFailed` "Failed to reload {type}s: {message}"; `toast.api.refreshComplete` "{action} complete"; `toast.models.selectedAdditional` "Selected {count} additional {type}(s)"; `toast.models.noModelsSelected` "No models selected"; `toast.filters.applied` "{message}"; `toast.filters.cleared` "Filters cleared"; `toast.search.atLeastOneOption` "At least one search option must be selected"; `toast.bulk.unableToSelectAll` "Unable to select all items".

## 5. Recommended minimal TypeScript types

```ts
type LoraSubtype = 'lora' | 'locon' | 'dora' | (string & {});
type SortValue = 'name:asc'|'name:desc'|'date:desc'|'date:asc'|'published:desc'|'published:asc'
  |'size:desc'|'size:asc'|'usage:desc'|'usage:asc'|'tag_order:asc'|'tag_order:desc'
  |'versions_count:desc'|'versions_count:asc'|'random'|`random:${string}`|'version_id:desc';

interface CivitaiInfo { id?: number; modelId?: number; name?: string; creator?: { username?: string; image?: string };
  trainedWords?: string[]; [k: string]: unknown }
interface LoraModel { model_name: string; file_name: string; preview_url?: string; preview_nsfw_level?: number;
  base_model?: string; folder: string; sha256?: string; hash_status?: string; autov3?: string; quantization?: string;
  quantization_source?: string | null; file_path: string; file_size: number; modified?: number; tags?: string[];
  from_civitai?: boolean; usage_count?: number; usage_tips?: string; notes?: string; favorite?: boolean;
  exclude?: boolean; update_available?: boolean; skip_metadata_refresh?: boolean; sub_type?: LoraSubtype;
  civitai?: CivitaiInfo | null; auto_tags?: string[]; version_count?: number | null;
  source_platform?: string; source_url?: string; source_model_id?: string; source_version_id?: string; hf_url?: string }
interface ModelListResponse { items: LoraModel[]; total: number; page: number; page_size: number; total_pages: number }
interface FolderIndexNode { count: number; folders: Record<string, FolderIndexNode>;
  items?: { relative_path: string; model_name: string }[] }
interface FolderNode { name: string; path: string; count: number; children: FolderNode[] }
interface SettingsSubset { language?: string; model_name_display?: 'model_name'|'file_name';
  display_density?: 'default'|'medium'|'compact'; card_info_display?: 'always'|'hover';
  blur_mature_content?: boolean; mature_blur_level?: 'PG13'|'R'|'X'|'XXX'; show_only_sfw?: boolean;
  card_blur_amount?: number; autoplay_video_previews?: boolean; card_preview_cycle?: boolean;
  card_preview_cycle_interval?: number; show_version_on_card?: boolean; show_quantization_on_card?: boolean;
  model_card_footer_action?: 'replace_preview'|'example_images'; group_by_model?: boolean; sticky_controls?: boolean }
interface CollectionOverview { total_models: number; lora_count: number; checkpoint_count: number;
  embedding_count: number; total_size: number; lora_size: number; checkpoint_size: number; embedding_size: number;
  total_generations: number; unused_loras: number; unused_checkpoints: number; unused_embeddings: number;
  model_types_distribution: Record<string, number> }
interface StatsOverviewResponse { success: boolean; data: CollectionOverview }
```

## 6. Parity checklist (capability → API → priority)

| capability | API / source | priority |
|---|---|---|
| SPA shell/theme/base path, header nav, `?ui=next\|legacy` bridge | shell + adapter; no list API | **P0** |
| Server settings load (density, hover, NSFW, name display, footer action) | `GET /api/lm/settings` | **P0** |
| List query: pagination, `folder`, `recursive`, search+fuzzy, favorites/updates, full sort (incl. seeded random) | `GET /api/lm/loras/list` | **P0** |
| Folder navigation tree/list, root, recursive, empty-folder visibility, persisted folder/expanded state | `/unified-folder-tree`, `/folders`, `/folder-index`, `/resolve-folder` | **P0** browse; folder CRUD/context menu **P1** |
| Card grid: data, preview fallback, NSFW blur/toggle, hover/density, favorites star save, CivitAI link, infinite scroll | list + `save-metadata` | **P0** |
| Search UX: Ctrl/Cmd+F, Esc, options persistence, at-least-one guard | search over list | **P0** |
| Detail modal: card click + `#model=` deep link, full metadata, offline/partial banner | `/details`, `/metadata` | **P0** open; in-modal edits **P1** — open implemented in-page (§8); reads stay read-only |
| Detail versions / examples | `/civitai/versions/<modelId>`, `/details` (`civitai.images`, `civitai.customImages`, `model`), example-image files/import/delete/rating/preview routes | **P1** — implemented (§8) |
| Refresh (`R`) incremental scan, full rebuild, progress + cancel | `GET /scan`, WS, `POST /cancel-task`; `/roots` | **P0**; per-root/folder scope **P1** |
| Filter panel: base model, tags/auto-tags, license/permissions, model types, tag logic | list facets + `/base-models`, `/top-tags`, `/search-tags`, `/model-types` | **P1** |
| Group by model + version-count link + grouped sort pref | list `group_by_model`, `loras_sort_grouped` | **P1** |
| Bulk mode: B/Ctrl+A/Esc/Shift-range, bulk menu actions, mutations | list + bulk endpoints + `save-metadata` | **P1** |
| Per-card context menu + hover destructive/move/preview actions | card menu | **P1** — read-only/clipboard/navigation menu implemented (§8); destructive actions still classic |
| Download dialog (`D`) | `/api/lm/download-model`, source endpoints, WS | **P1** |
| Excluded view (banner, restore snapshot) | `/excluded`, `exclude/unexclude` | **P1** |
| Fetch metadata / check updates / update badge | `fetch-all-civitai`, `/updates/*` | **P1** |
| Drag-drop move, auto-organize, filename templates, duplicates, example-image download sync | move/folder/template/duplicate APIs, download example-images API | **P2** |
| Alphabet bar / Alt+letter / `@` / CJK filter | (`/letter-counts`, `first_letter`) | **excluded** |

## 7. Discrepancies vs design assumptions / live facts

1. **"Total 939 vs 1000".** `GET /api/lm/loras/list.total` = **939**, `/folder-index.root.count` = **939**, `/stats/collection-overview.data.lora_count` = **939**, but `data.total_models` = **1000** = 939 LoRAs + 55 checkpoints + 6 embeddings. Never use `total_models` as the LoRA count; use `lora_count` or `/list.total`.
2. **Folder counts.** Legacy sidebar renders **no counts at all**; the only per-folder counts come from `/folder-index` (subtree totals: root 939, Anima 85, Flux.1 D 292, Illustrious 246; 175 nodes; root-level items 2). They are unfiltered, un-grouped, exclude excluded models, and omit empty folders. `/folders` (141 entries incl. root `""` / 192 with empties) and `/unified-folder-tree` have no counts. If counts are shown while filters/search are active they will not match the filtered list; `folder-index?use_active_filters=true` only reflects the server-side active-filters store (not list query params).
3. **Card meta `base_model · version(civitai.name) · size`.** The three values exist (`base_model`, `civitai.name`, `file_size`), but legacy shows only an **abbreviated base model badge** (`F1D`, `IL`), shows version in the **footer** (hidden when `show_version_on_card=false` or `civitai.name` absent — 20/939 lack a version name: 16 empty civitai + 4 trainedWords-only), shows **no file size on cards** (modal only), and in grouped mode replaces version with `N versions`. `civitai` list payload has no `publishedAt` (0/939) or `images` — those come only from `/metadata`.
4. **Sub-types / model-types.** API values are lowercase `lora|locon|dora`; display labels are `LoRA|LyCORIS|DoRA` (legacy compact badges `LoRA|LyCO|DoRA`). Three live LoRAs have `sub_type:"checkpoint"`; list total is 939 while `/model-types` counts sum 936 — render unknown sub-types gracefully. `/model-types` and `/top-tags`/`/base-models` are top-N only (default 20), not exhaustive counts.
5. **NSFW blur.** Defaults: `blur_mature_content=true`, `mature_blur_level='R'` (threshold 4), `show_only_sfw=false`. Condition is `level >= threshold`; live levels are bitmask `{0,1,2,4,8,16,32}` (83/939 blurred at R). Per-card reveal is ephemeral. `show_only_sfw` is a list filter (`< R`), not a blur flag; `webui/src/lib/nsfw.ts` follows only `blur_mature_content` + the configured threshold (the earlier SFW-forces-blur clause was removed).
6. **Search defaults.** Effective page defaults are filename **and** modelname **and** tags ON; creator/triggerWords OFF (HTML active classes); backend defaults differ (tags OFF) — API callers must send flags explicitly. `minSearchLength` is not enforced. LoRA page adds `fuzzy=true` only when search is non-empty.
7. **Sort.** Legacy default is `name:asc`; `webui/src/api/lora.ts` deliberately defaults to `date:desc` (Studio Console “Newest first”) while seeding any stored legacy sort on a bare entry. New SPA `normalizeSort` rejects legacy seeded random values (`random:abc123`) and omits `version_id:desc`, which legacy writes to `loras_sort` when using View Local Versions. Persisted key `loras_sort_grouped` also exists.
8. **localStorage.** `webui/src/lib/storageKeys.ts` only maps theme/sort/folder/recursive/search-prefs; legacy also persists `loras_filters`, `loras_sort_grouped`, `loras_expandedNodes`, `loras_displayMode`, `loras_showEmptyFolders`, `loras_sidebarDisabled`, `loras_preview_versions`. Theme keys (`lora_manager_theme`, `lora_manager_theme_preset`) and the persisted type (`'auto'|'light'|'dark'`) are correct. Density/hover/NSFW are backend settings, **not** localStorage.
9. **`folder=''` + `recursive=false`.** Live proof: `?recursive=false&folder=` → total **2** (root-level models); `?recursive=false` (folder omitted) → **939**. `webui/src/api/lora.ts` now sends `folder=""` whenever root is active with `recursive=false` (legacy sends `folder` whenever `activeFolder !== null`).
10. **Shortcut list.** Legacy: Ctrl/Cmd+F (focus/select search), R (refresh incremental), D (download dialog), B (toggle bulk), Ctrl/Cmd+A (bulk + select loaded), Esc (clear search when input focused; close modal/filter panel; cancel inline folder edits; exit bulk), Shift+click (bulk range from anchor), card click (modal / bulk toggle), right-click (card menu / bulk menu / global menu per context). R/D/B do not fire while typing or with a modal open. Alphabet bar Alt+letter/#/@/C (see §3) is intentionally excluded from the new scope.
11. **Preview gate vs SPA.** At audit time the live process predated `webui_next.py` and still returned the legacy 242 KB page for `/loras?ui=next`; the implementation on this branch serves the SPA shell for `/loras` and leaves `/loras/recipes` legacy. Also `templates/loras.html:8` `init_check_url` points at nonexistent `/api/loras/list` (dead block) — use `/api/lm/...`.

## 8. Slice 2 — detail focus view, showcase/example management, deep links, right-click menu

Implemented in `webui/src/features/detail/`, `webui/src/features/library/detailLink.ts`,
`webui/src/features/library/modelActions.ts`, `ModelContextMenu.vue` and wired in
`LibraryView.vue`. Legacy UI and APIs are unchanged.

### URLs

| Entry | Effect |
| --- | --- |
| `/loras?model=<absolute file_path>` | Opens the focus sheet on load and on history navigation. Other query params (`folder`, `q`, `sort`, `fav`, `updates`, `ui`) are preserved. |
| `/loras#model=<encodeURIComponent(abs path)>` | Legacy deep link. On mount the hash is stripped (`history.replaceState`) and replaced with `?model=` via `router.replace`, preserving query + preview cookie. |
| Close / Esc / overlay / browser back | Removes `model` with `router.replace`; folder/search/sort and scroll position are untouched. |
| Prev / Next | `router.replace` to the adjacent `file_path` in the loaded list order; disabled at the ends or when the open model is not in the loaded page. |

### APIs used

- `GET /api/lm/loras/details?name=<file_path>` → `{ success, metadata, use_new_license_icons? }`.
  Raw cache entry supplies `description`, `modelDescription`, `notes`, `usage_tips`,
  `size`, `modified`, `sha256`, `preview_url`, source/HF fields and the full
  `civitai` object (`model`, `creator`, `images`, `trainedWords`, timestamps).
  The raw entry omits `sub_type` and `usage_count`; those come from the list
  item. The list item paints immediately while details load; deep links show a
  skeleton.
- `GET /api/lm/loras/civitai/versions/<modelId>` → bare array of versions
  (`id`, `name`, `baseModel`, `publishedAt`, `stats.downloadCount`, …). Called
  lazily when Versions opens; non-array/error bodies are surfaced inline with a
  retry. Current badge compares `version.id` with `metadata.civitai.id`.
- `POST /api/lm/loras/save-metadata` (`{ file_path, favorite }`) — same favorite
  mutation as cards; optimistic override, toast, revert on failure; favorites-only
  view refetches its list when unfavoriting.
- No fetch for `civitai.images`: example URLs are rewritten for display only:
  `/original=true/<id>.<ext>` → `/width=450/<id>.<ext>` (gallery) or
  `/width=240/<id>.<ext>` (showcase thumbs) on `image.civitai.com`; anchor
  `href` stays the original URL. Non-CivitAI URLs pass through unchanged. Local
  example files and custom imports are never rewritten; they are served through
  the existing `/example_images_static/...` route (`runtime.mediaUrl`).
- Example media (showcase slice, no backend changes):
  - `GET /api/lm/example-image-files?model_hash=<sha256>` → `{ success, files:
    [{ name, path, extension, is_video }] }`. Returns 400 when
    `example_images_path` is not configured; the SPA skips the request until
    Settings provides a path. Files pair with metadata by name:
    `image_<index>.<ext>` → `civitai.images[index]`; `custom_<id>.<ext>` →
    `civitai.customImages[].id`.
  - `POST /api/lm/import-example-images` (multipart; `model_hash` or
    `model_path`, repeated `files`) → `{ success, files, errors,
    regular_images, custom_images, ... }`. The SPA uploads one file per request
    so every row has its own status and partial failures can be retried.
  - `POST /api/lm/delete-example-image` `{ model_hash, short_id }` — custom
    examples only; returns the updated `regular_images`/`custom_images`.
  - `POST /api/lm/example-images/set-nsfw-level` `{ model_hash, nsfw_level,
    source: 'civitai'|'custom', index? | id? }` — levels 1 PG, 2 PG13, 4 R,
    8 X, 16 XXX (legacy content-rating scale; 0 = unrated).
  - `POST /api/lm/loras/set-preview-from-url` `{ model_path, image_url,
    nsfw_level }` → `{ success, preview_url, preview_nsfw_level }` for remote
    CivitAI examples.
  - `POST /api/lm/loras/replace-preview` (multipart `preview_file`,
    `model_path`, `nsfw_level`) → same response shape, for local/downloaded/
    custom files. The SPA fetches the local asset as a Blob through
    `fetchMediaBlob` and uploads it; it never sends a server path as the file.
- `description` / `modelDescription` HTML is sanitized with the legacy allowlist
  (`lib/descriptionHtml.ts`): strips script/style/iframe/object/embed/form/svg
  and related tags, `on*` attributes, non-colour inline styles, `srcset`/
  `poster`/`background`, unsafe `href`/`src` schemes and `/api/lm*` image srcs;
  forces links to `target="_blank" rel="noopener noreferrer nofollow"`.
- No new backend endpoints or middleware were added for this slice; the routes
  above already existed for the legacy UI. Existing preview endpoints and
  `/details` gained an optional `preview_source` field (see below). Send to
  ComfyUI, metadata editing, downloads, delete/exclude and note/tag edits
  remain classic-UI only.

### Showcase model — fixed Preview slot, ordered examples, stable stage

The backend chooses the initial preview with `select_preview_media`
(`py/utils/preview_selection.py`): when `blur_mature_content` is true it takes
the first image with `nsfwLevel < mature_blur_level` (default R = 4), otherwise
the lowest-level entry — not necessarily `civitai.images[0]`. The showcase
therefore keeps Preview as its own slot and records provenance explicitly:

- `showcaseItems` = `[{ key: 'preview' }, ...examples]` in original order. The
  source example is **never** removed from the filmstrip or reordered; `Example
  NN` numbering and `image_<index>` mapping stay stable. `examples` merges
  `civitai.images` (including videos) and `civitai.customImages`, with local
  files taking precedence over remote URLs. Keys are `civitai:<original index>`
  / `custom:<short id>`.
- **Stage geometry & Fit/Fill**: the left column has a fixed desktop context
  slot (`lg:h-[216px]`, internal `overflow-y-auto`, single-line nowrap caption)
  so the flexible stage box above never changes height when switching between
  Preview, metadata-rich and metadata-free examples; prev/next arrows at
  `top-1/2` never shift. Images and videos default to `object-fit: contain`
  (`.is-contain`) over an ambient blurred backdrop (suppressed while NSFW blur
  is active or preview is fallback/video). A `Fit` / `Fill` toggle switches to
  `cover` (`.is-fill`, `object-position: 50% 38%`) and persists via
  `lora_manager_detail_stage_fit` localStorage key. Clicking the stage image or
  expand button opens `ShowcaseLightbox` (teleported `z-[130]`, full-frame
  `contain`, prev/next/Home/End/Tab trap/Esc, NSFW reveal shared with stage,
  focus restored on close). While any child overlay (import, menu, delete,
  lightbox) is open, sheet Tab/Escape/outside-dismiss handlers ignore events.
  Keyboard `ArrowLeft`/`ArrowRight` step the stage unless focus is in an
  input/video/contenteditable/tablist/menu or a child overlay is open.
- **Persisted `preview_source` (`.metadata.json`, top-level)**:
  - `{ type: 'civitai', index, url? }` or `{ type: 'custom', id, url? }`: an
    example produced the preview. `index` is the original position in
    `civitai.images`.
  - `{ type: 'upload' }`: preview replaced from local bytes not tied to an
    example (`replace-preview` default when `preview_source` omitted).
  - `{ type: 'external', url }`: preview set from a remote URL not matching any
    `civitai.images` / `civitai.customImages` entry.
  - Writers: `ensure_preview_for_metadata` records the selected media on
    initial download; `replace-preview` accepts multipart `preview_source`
    JSON (default `{type:'upload'}`); `set-preview-from-url` accepts JSON
    `preview_source`, or infers it by matching `image_url` (exact or
    `rewrite_preview_url` variant) against the sidecar's `images` /
    `customImages` (fallback `{type:'external'}`), so legacy-UI example picks
    also record provenance. Both handlers return `preview_source` and
    `GET /api/lm/loras/details` returns sidecar `preview_source` (read from
    `MetadataManager.load_metadata_payload`, never failing the request on
    sidecar read errors).
  - SPA resolver (`features/detail/previewSource.ts`): explicit `preview_source`
    wins (`upload`/`external` -> `Local preview`; dangling custom/civitai
    target -> `Local preview`). Legacy models without `preview_source` fall
    back to the exact `select_preview_media` rule on raw `civitai.images` using
    current `blur_mature_content` / `mature_blur_level`, cross-checked with
    `preview_nsfw_level` and video-vs-image kind; any mismatch returns `Local
    preview` rather than guessing `images[0]`. Browser-local
    `lora_manager_preview_source_hints` is no longer read or written.
- **Badges & caption**: filmstrip slot 0 is the star `Preview` thumb; every
  example thumb shows its two-digit index. The matching source example keeps
  its position and carries a `PREVIEW` badge plus its `CIVITAI`/`CUSTOM` badge
  in the grid. The caption `Preview uses Example NN` is a button that selects
  that example; independent previews show non-clickable `Local preview`.
  Clicking an example tile always selects that example (not the Preview slot).
- **Metadata slot** (when an example is active): optional chips for steps,
  sampler, CFG, seed, size, clip skip and model; prompt and negative prompt with
  copy buttons; content-rating control; `Set as preview` (or disabled `Current
  preview` with check icon when this example is already the source); overflow
  menu; and an `Open original` link (`exampleOriginalHref`: remote media URL
  for CivitAI examples, served local/media URL otherwise — same target as the
  overflow menu's Open original; non-CivitAI platform examples with an external
  source URL still link there as `Open on <platform>`). Preview state shows
  `THE LOOK` or a `Local preview` header inside the same fixed slot.
- **Examples tab**: always present (count includes 0), so imports have a home.
  Toolbar filters `All / CivitAI / Custom` with counts and `Import examples`;
  grid tiles show the 450px derivative (or local path) or a video thumbnail,
  source badge (`CIVITAI`/`CUSTOM`, plus stacked `PREVIEW` on the source tile),
  selection ring + check, overflow menu (`…`), and a shared NSFW reveal overlay.
- **Empty gallery**: the showcase keeps the stage (preview or placeholder) but
  hides the filmstrip, `+` add tile, `N EXAMPLES` caption and preview-source
  label; the fixed context slot keeps the stage height unchanged. The Examples
  tab shows `No examples yet`, `Import examples`, `Open on CivitAI` when the
  model has a CivitAI target, and `Open settings` + the `example_images_path`
  hint when the folder is unset.

### Example management actions

- **Set as preview** (`detail-set-preview` / menu): remote examples call
  `set-preview-from-url` with `preview_source`; local files (downloaded or
  custom) fetch bytes and call `replace-preview` with the original filename and
  multipart `preview_source`. The button shows a spinner/`Setting…` and blocks
  repeat submits; success patches the detail cache (`preview_url`,
  `preview_nsfw_level`, `preview_source`) and sets an optimistic source key so
  the current example stays selected with its button switched to disabled
  `Current preview` (it does not jump away from the example). Only the list
  cache is invalidated so the sheet never flashes the old image; failure keeps
  the selection and shows `Failed to set preview: <message>`.
- **Content rating** (`detail-rating` or menu → submenu): options are
  `PG / PG13 / R / X / XXX` mapped to 1/2/4/8/16 (the current bitmask level is
  collapsed to the nearest option for display). Ratings send
  `source='civitai', index` or `source='custom', id`; the server's updated
  arrays patch the detail cache, otherwise the local array is patched in
  place. The example's reveal is cleared so a newly mature rating re-blurs it;
  toasts reuse `toast.contextMenu.contentRatingSet/Failed`.
- **Delete custom example**: only `source === 'custom'` shows `Delete example`.
  A confirmation `alertdialog` names the file and warns it cannot be undone;
  Cancel is focused initially, Tab cycles, Esc/backdrop cancel unless a delete
  is in flight. Confirm calls `delete-example-image`; success removes the
  custom entry and local-file cache entry, resets a deleted active selection
  to Preview, updates a deleted preview source to `Local preview`, returns
  focus to the next useful control, and refreshes detail/files/list. Failure
  keeps the dialog open with the inline error.
- **Import custom examples** (`ExampleImportDialog`): drag/drop or file picker
  for JPG/JPEG/PNG/GIF/WEBP/AVIF/JXL/MP4/WEBM. Queue rows show format/size,
  `Ready`/`Uploading…`/`Imported`/error, remove and Clear all; files upload
  sequentially and each row reports its own result. All-success emits
  `imported {count: n, errors: []}`, closes, refreshes detail/files/list and
  switches to Examples. Partial failure keeps failed rows for retry and passes
  the successful count up; total failure shows inline errors without closing.
  With no `example_images_path` the dialog is blocked (`Open Settings` opens
  the classic UI in a new tab), and with neither hash nor path it is
  not-ready. `model_path` is passed as well as `model_hash`, so deferred-hash
  models can resolve through the existing importer.
- **Overflow menu** (`ExampleActionsMenu`, 224px, viewport-clamped): Set as
  preview (disabled as `Current preview` for the source), Copy prompt (disabled
  without a prompt), Content rating → submenu, Open original, and Delete
  example for custom entries only. Keyboard: focus first enabled item,
  Arrow/Home/End/Tab cycling, Esc/backdrop/resize/scroll close, focus returns
  to the trigger. Every action emits then closes; the rating view can open
  directly from `detail-rating`.
- **Nested dialogs vs Reka**: the focus sheet uses `DialogRoot :modal="false"`
  because teleported menus/dialogs live outside Reka's content layer; modal
  FocusScope and outside-pointer blocking would otherwise swallow their focus
  and clicks. The sheet owns its backdrop (`detail-overlay`), body scroll lock,
  manual Tab trap, Escape precedence, and prevents Reka's outside/escape
  handlers from dismissing underneath a child overlay. Child dialogs stop
  overlay pointerdowns and handle Escape on window capture; the sheet's Escape
  listener ignores events while a child is open. Mobile primary controls use
  40–44px targets; the header reserves room for the fixed 44px close button.

### Right-click menu contract

`buildCardMenuItems` (`modelActions.ts`) defines the ordered groups:

1. Open details · Copy LoRA syntax
2. Favorite/unfavorite · View on `<source>` (from `getCivitaiTarget`: CivitAI →
   `source_url` → `hf_url`; omitted when none)
3. Copy file path · Copy file name · Copy SHA256 (disabled without `sha256`)
4. Edit metadata (classic UI; opens legacy `#model=` sheet in a new tab) ·
   Open classic library (`/loras?ui=legacy` in a new tab)

The card root exposes `data-file-path`; the grid handles `contextmenu` only
when not in bulk mode. Menu behavior: focus first item on open, ArrowUp/Down/
Home/End/Tab cycling, Esc/backdrop/scroll/resize close, focus returned to the
previously focused element on close, 240px width clamped to the viewport,
right-click on a card never activates it. `delete` and bulk-only actions are intentionally absent.

### i18n

The showcase/example slice adds 91 `webui.detail.*` keys (133 total in that
namespace, including 42 from the first detail slice) and 6 `webui.menu.*` keys
to `locales/en.json`; `scripts/sync_translation_keys.py` syncs
`[TODO: Translate]` placeholders to the other locales. Reused legacy keys:
`modals.model.*` (metadata, tabs, trigger words, usage tips, versions badges,
description empty), `modals.contentRating.levels.*`,
`toast.api.previewUpdated`, `toast.contextMenu.contentRatingSet/Failed`,
`modelCard.actions.*`, `modelCard.badges.update`, `modelCard.nsfw.*`,
`uiHelpers.lora.syntaxCopied`, `webui.library.clipboardFailed`,
`common.actions.*`.
