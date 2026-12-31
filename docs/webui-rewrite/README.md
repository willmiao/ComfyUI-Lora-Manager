# WebUI rewrite — implementation status

The design source of truth is the Open Artifacts canvas **LoRA Manager WebUI
重设计 · 工作台方案** (artifact `art_0mxy23euha0e51f0c5c61ffea`, local folder
`artifacts/lora-manager-webui-重设计-工作台方案/` under the main checkout,
viewable while the local Open Artifacts daemon runs at
<http://127.0.0.1:4800/a/art_0mxy23euha0e51f0c5c61ffea>). Key canvas pages:
`principles` (design iron rules / copy reduction), `final` (定稿 v1),
`interface-compact` (earlier theme-preset swatch scheme A — superseded by compact
accent-dot text chips: wrapping chip flow in both the header theme menu and
Settings Interface, with a persisted collapse-to-common toggle in Settings), and `library-header` (compact Library
header proposals; `LibraryHeaderHA` H-A is the implemented location bar).
For UI copy reduction, information hierarchy, visual rhythm and i18n discipline,
the highest-priority reference is [design-principles.md](./design-principles.md)
and the canvas page **设计铁律与减法重设计** (`P1` / `F10` / `F11`, overriding
conflicting copy/layout clauses in F00–F09). The legacy parity contract is
[contracts.md](./contracts.md). This file tracks
what the current branch implements and what remains on the classic UI. The
full `/loras` single-page gap matrix, backend/WS contracts, bridge candidates and
phased completion plan are in [loras-parity.md](./loras-parity.md) (proposed for
review; boards 16–27 on canvas page `screens` illustrate the P0/P1 surfaces).
Model Detail task-first Overview implementation: [model-detail-task-first-ux.md](./model-detail-task-first-ux.md).

## Integration

- `webui/` — Vue 3 + TypeScript + Vite + Tailwind v4 + Reka UI + Vue Router +
  Pinia + TanStack Vue Query + Lucide. Builds to `static/webui/`.
- `py/routes/webui_next.py` — manifest-based SPA shell + middleware. The shell
  is selected by the single preference cookie `lm_ui_mode=next|legacy` with a
  server default (`DEFAULT_UI_MODE`, currently `legacy` during the staged
  Beta rollout). Query parameters such as `?ui=` are ignored. Missing
  build/assets fall back to legacy. The allowlisted page routes are the
  migrated SPA pages; APIs and static routes are untouched. When classic
  pages retire, remove the cookie read and this middleware together.
- The shell emits relative asset URLs via `relative_root_prefix` and includes
  the legacy theme pre-paint keys. It intentionally does **not** inline the
  legacy base-path monkey-patch; `webui/src/runtime/adapter.ts` prefixes every
  URL explicitly.
- Standalone request security allows **top-level document navigation** to
  non-API page routes from another local origin (e.g. clicking a preview link
  from a dashboard on `127.0.0.1:3080`). Cross-origin API calls, state-changing
  GET endpoints, embedded page loads and foreign-origin navigations remain
  refused; the fix is covered in `tests/middleware/test_request_security.py`.
- Old UI, API contracts, locale files, `web/comfyui/` and `vue-widgets/` are
  preserved. New locale keys are under `webui.*` plus a few `sidebar.*`,
  `header.*`, `common.*`, `modelCard.*` additions. The 8 maintained locales
  (`zh-CN`, `zh-TW`, `ja`, `ko`, `fr`, `de`, `es`, `ru`) are fully translated
  as of 2026-12-27; the community-maintained `he` / `ar` locales keep
  `[TODO: Translate]` placeholders and fall back to English at runtime.

## This slice — LoRA Library

| Capability | State | Notes |
| --- | --- | --- |
| Studio Console shell, responsive layout | Done | Dark + derived light theme; role-based type tokens step up at 1600px and 2200px (2K @100% calibrated) |
| Folder rail with counts + persisted folder | Done | Counts from `/folder-index`; nested tree; compact folder picker below 1120px |
| Header search + per-field options | Done | Defaults filename + model name + tags; creator/trigger words opt-in; 260ms debounce |
| Sort menu, Favorites, Updates | Done | Legacy sort values except `random:<seed>`; Updates badge from a page-size-1 query |
| Virtualized windowed loading | Done | 60/page windowed `useQueries` + row-level virtual grid with calibrated row stride and 16M px bounded spacer mapping beyond browser scrollHeight caps; deep jump fetches only window pages; manual Load more retained (`bfc9e572`) |
| Fixed-height overlay-title card, meta row, badges, update chip | Done | 14.5–15px/600 title and 11–11.5px meta at 1600+; short ≤38% bottom fade + two-layer title shadow; tested at 1/2/3-line titles; skeleton heights share tokens |
| NSFW blur / reveal, video preview, fallback | Done | `shouldBlurPreview` follows legacy threshold; ephemeral reveal + re-blur toggle; hover preview cycling via `card_preview_cycle` (S3) |
| Favorite toggle (card + bulk) | Done | `/save-metadata`; optimistic override; revert on failure; favorites-only view refetches |
| Bulk selection (click, Shift range, Ctrl/Cmd+A, Esc, bar) | Done | Compact non-floating bar beside breadcrumb (`N selected`, short inline hint only when `count === 0`, conditional `(N outside filter)` hint on cross-filter selections, Bulk Operations menu, `Select all N loaded`, `Clear Selection`); card subtype/`LORA` + `UPDATE` badges fixed top-left, hover action capsule and bulk checkbox top-right |
| URL state (`folder`, `q`, `sort`, `fav`, `updates`) | Done | Folder/sort/filters push history; search replaces to avoid per-keystroke history; legacy prefs seeded on bare entry |
| Copy syntax / open source / card actions | Done | Copy uses legacy syntax + usage tips; source opens CivitAI/Hugging Face; favorite toggle and card quick actions in hover pill; Detail inline edits live in Model Detail |
| Model detail focus view (`?model=`) | Done | Full-sheet focus view over the dimmed library: stage + filmstrip + inspector, Overview / Examples / Versions, trigger-word copy, usage tips, notes, file info, sanitized descriptions, favorite, copy syntax/path/name/SHA, source link, edit/open-classic bridge |
| Showcase (fixed stage + ordered filmstrip + examples) | Done | Fixed-height stage over a fixed context slot (no layout shift when switching examples; `object-fit: contain` default with persistent `Fit`/`Fill` toggle and ambient backdrop suppressed for NSFW blur); fixed `Preview` first slot plus all examples in original order (source example gets `PREVIEW` badge + clickable `Preview uses Example NN` caption); provenance persisted in `.metadata.json` `preview_source` with blur-aware legacy fallback + `preview_nsfw_level` cross-check; full-screen `ShowcaseLightbox` and `←`/`→` stage navigation |
| Example metadata + actions | Done | Generation metadata chips + prompt/negative copy from CivitAI `meta` or embedded PNG info; `Set as preview` (remote `set-preview-from-url` / local multipart `replace-preview`); PG/PG13/R/X/XXX content rating; custom-only delete with confirmation + inline errors; overflow menu with keyboard/focus handling |
| Examples tab + import | Done | Always-present tab with count; All/CivitAI/Custom filters; 450px/local tiles with `PREVIEW`/`CIVITAI`/`CUSTOM` badges, selection ring/check, overflow menu; empty and filtered-empty states; import dialog (drag/drop, file picker, queue, sequential upload, retry of failed rows, blocked when `example_images_path` is unset) |
| Detail deep links + navigation | Done | `?model=<file_path>`; legacy `#model=` is converted to `?model=` (query state + preview cookie preserved, hash stripped); prev/next follow loaded order; Esc/overlay/close restore library state; browser back works; deep-linked models outside the loaded page still load and favorite correctly |
| Right-click card menu | Done | Classic-aligned 6-group order (`33d52c1c`): Metadata & links (Refresh/Check updates/Precision/Link Model) → flat Copy syntax + Send Append/Replace → Examples & preview → Attributes (rating, favorite) → Organize (Move, Copy file info) → Exclude/Delete; no `Open details` or `Edit metadata`; Excluded swaps in accent `Restore Model` in place; `Enrich Metadata with AI` always visible after Link Model (source-gated `disabled` for missing/unsupported source; `Setup…` guide dialog with deterministic classic AI-provider focus when LLM unconfigured; Task Dock progress via WS `agent_progress` with real cooperative cancel via `/api/lm/agent/cancel`); full keyboard navigation and viewport clamping; right-clicking another target switches menus in one gesture |
| CivitAI versions | Done | Versions load lazily from `/civitai/versions/<modelId>` with current badge, downloads, retry/empty/error; examples use the local preview when present and 450px/240px CDN derivatives otherwise |
| Refresh / rebuild cache | Done | Classic Refresh + chevron menu; invalidates list, folders, stats |
| Status popover + Rescan + Disk totals | Done | `/stats/collection-overview`; Doctor link bridges to classic |
| Display density (`display_density`) | Done | `default` = 2K-calibrated (275px cards at 2560), `medium` = 258px, `compact` = previous 230px; content caps 2080/1960/1760px; wired from `/api/lm/settings` |
| Card-info density, hover preview cycling, grouped-mode card treatment | Done | `card_info_display` state, `card_preview_cycle` crossfade respecting SFW/reduced-motion (S3), `group_by_model` representative cards with clickable `N versions` link into VLM |
| S1 browsing & card quick actions (parity slices) | Done | Recursive URL/pref `?rec=0` (`LS:loras_recursiveSearch`), `?base_model=` list filter & chips, Random sort with seed (`DEFAULT_SORT` `name:asc` per D2), sidebar View Options (tree/list `loras_displayMode`, recursive toggle, persisted `loras_expandedNodes`), Copy syntax trigger-word groups + format default (D1), grouped context menu with Reka-style flyout submenus (`AppContextMenu`), Send to ComfyUI Append/Replace via `/get-registry` + `/update-lora-code` + NodeSelector popover + Send to All + node-class exclusion (standalone pre-disabled with tooltip), card Replace preview (file picker + drag/drop onto cover, preserves NSFW per D8, cache-busted URL), model-level content rating popover, quantization popover + card quant chip + Reset to Auto, Refresh metadata per card, Open example images folder, video hover play/pause when autoplay off, NSFW re-blur toggle, `active-filters` PUT mirror for ComfyUI autocomplete |
| Advanced filter inspector, saved presets | Done | S3 FilterInspector (tri-state tags, license/permissions, model types, base model, presets via `settings.filter_presets.loras`, active-filter chip strip) plus Batch 4 state/drawer/chip mapping fixes |
| Model metadata editing, Send to ComfyUI, downloads, delete | Done (S1–S6) | Field-level inline Overview editors in Model Detail (tags, triggers, usage ranges, notes, Model Description, base model, names, file rename) via `/save-metadata` and `/rename` (full `EditMetadataModal` removed from new webui entirely), separate `/rename` updating `?model=`, card quant & rating popovers, Send to ComfyUI (`update-lora-code`) & Lightbox Send image (`/send-image-to-workflow`), native Link/Relink dialog, staged delete with Undo toast and exclude; S5 native 5-step Download Wizard (multi-URL source-family check, version cards with In library/EA/Paid/On-site badges, conditional file step with Model/Diffusion group lock, `/download/routing` destination & default-path toggle), sequential runner + `/ws/download-progress` Task Dock cards (Cancel only), Batch Summary with EA links & Retry failed, Header Bell Task Center (Active/History + Retry), toolbar Fetch all metadata with failure CSV download, and global/pause/resume example sync controls (classic bridges retained for advanced edge cases in More menu) |
| S6 Updates, rich Versions, Excluded, folder ops & Auto-organize | Done | Check updates all (`/updates/refresh {force:false}` with classic first-run ack key + cancel-task + gate toast Show updates setting `?updates=1`) & selected & folder; rich Versions tab on `/updates/versions/{modelId}` (Same base / All, In library/EA/Paid badges, Download or N files into wizard File/Review step, Delete local file with Undo toast, per-version and model Ignore via `/updates/ignore` & `/updates/ignore-version` camelCase body, View local versions entering VLM and closing detail); card `Link model` submenu opening native Relink/Link source dialog; native Excluded view (`/excluded`, banner Back restoring untouched prior URL state, `/unexclude` restore exiting view back); sidebar folder context menu (Open, New subfolder, Rename with `resolve-folder` absolute path + rekeying URL/`loras_activeFolder`/expanded keys & existence-validation refresh order, Scan folder, Check updates in folder) + root New folder button with local extra folder merge so empty folders show; D10 native Auto-organize modal requiring dry-run preview before two-step Apply (`/auto-organize {dry_run}` + planned moves table + Task Dock card + list refresh); D9 classic `?open=duplicates` bootstrap in `static/js/loras.js` and More menu `Find duplicates` bridge using `?ui=legacy&open=duplicates` (P2 classic tools remain linked in More/header bridges) |
| S2 Bulk, progress & lifecycle (parity slices) | Done | Non-blocking bottom-right Task Dock + Pinia task store + `/ws/fetch-progress` hub (scan / untyped metadata fetch / `example_images_progress` frames, reconnect backoff, task Cancel) mounted in `App.vue`; action-capable Toast store & `ToastHost` (moved bottom-center, lifts above Bulk bar); Bulk bar always visible in bulk mode incl. 0 selected, Favorite/Unfavorite toggle, selection persists across filter changes (D4), drag marquee selection (≥100ms/5px guard, edge auto-scroll); Bulk right-click menu on selected cards (none on unselected) + More popover sharing items: Add/Replace tags dialog with priority-tag suggestions, shared Move dialog (roots, folder tree, `useDefaultPath`, inline new folder, partial-failure summary), Set base model dialog, model content rating bulk popover, Send to workflow Append/Replace (bulk exit on success), Copy all syntax, Refresh metadata (bounded concurrency 6 + progress task + summary), Skip/Resume metadata refresh, Check updates selected, Download missing examples start; single/bulk Delete with staged Undo toast (`/undo-delete`) and single Exclude confirm; entry JS code-split with lazy `ModelDetailSheet` (entry JS gzip ~235 KB (lazy dialogs/Stats route split; see [performance-profile-20k.md](./performance-profile-20k.md)), CSS gzip ~33.6 KB) |
| Download wizard native; Settings shell + bridges; Help/Doctor/Updates in Settings | Done (bridges per D12/F09) | Native S5/S8 Download Wizard opens from toolbar/`D`/Versions and shares the collapsible 29px/240px `FolderTree.vue` with Move (in-flow Root row, full-path tooltips, inline New folder row, manual-subfolder ancestor reveal); header gear opens native `AppSettingsDialog` with Web UI version switch (syncs `lm_ui_next` cookie via `/api/lm/settings`) and classic bridge rows for full Settings, Help, Doctor and app Updates (inside Settings only); full F09 Settings IA specified on canvas F09, Tier A native form expansion tracked in Next slices |
| Recipes / Checkpoints / Embeddings / Other / Workflows / Wildcards / Statistics | **Legacy pages** | Nav links go to classic pages; search + shell hidden there |
| New `webui.*` translations | Done (2026-12-27) | All 1,075 pending keys (1,020 `webui.*` leaves + 56 newly added/reworded legacy-namespace keys, minus the already-localized `webui.support.note`) were translated in all 8 maintained locales (zh-CN, zh-TW, ja, ko, fr, de, es, ru; 8,600 strings total). `[TODO: Translate]` count in the maintained locales is now 0; `he` / `ar` remain placeholders per the community-maintained locale policy and render English fallbacks. `pytest tests/i18n` 59/59 passes; `scripts/sync_translation_keys.py --dry-run` reports no pending changes |
| Virtualized grid & 5k+ performance gate | Done | Verified on 50k/200k mock benches and a real 200k backend cache (`8edfe350` list sort LRU + precomputed `auto_tags` + bulk updates lookup; `bfc9e572` windowed pages + virtual grid): ~3.4ms list P50 at 200k, 60 FPS smooth scroll, ~52–105 DOM cards |

## Verification

- `cd webui && npm run typecheck && npm test` — **1,033 tests across 120 files**
  (latest 2026-12-25 final regression after F09 contract and batches B–F; full
  classic vitest 2,768 tests across 284 files; full backend `pytest` green with
  new `llm_configured` contract snapshot updated to add only `'llm_configured': False`,
  and 59 i18n tests passing). Every batch A–F also ran production-build browser
  checks on isolated `8199` standalone sandboxes (`--settings-path` under `/tmp`,
  all sandbox processes and directories cleaned afterwards).
- Earlier historical verification baseline — **290 tests across 26 files** at initial slice
  (runtime adapter, APIs + detail/version/example-media clients, folder tree,
  formatting, description sanitizer, NSFW, syntax, media thumbnails, i18n,
  selection, URL state + detail deep-link helpers, UI store + density,
  card/skeleton/bulk bar, context menu, detail normalizer, detail sheet,
  showcase integration with mocked example media, import dialog, example
  actions menu and delete dialog).
- `pytest tests/middleware/test_request_security.py tests/routes/test_webui_next.py tests/routes/test_lora_manager_lifecycle.py tests/routes/test_lora_routes.py tests/routes/test_example_images_routes.py tests/routes/test_example_images_route_registrar_handlers.py tests/standalone/test_standalone_server.py tests/i18n/test_i18n.py tests/i18n/test_sync_translation_keys.py -q` — **142 passed** (includes 11 request-security cases; no backend code changed by this slice).
- Manual E2E against a sandbox standalone server (`--settings-path
  /tmp/lm-webui-sandbox/settings`, 4 copied LoRAs) on the production build:
  shell + cookie, card click → focus sheet, body scroll lock, prev/next,
  Esc/overlay/close URL cleanup, `?ui=next` cookie preserved after legacy
  hash deep links, favorite toggle + API round-trip from detail and from a
  deep-linked model **outside** the loaded folder, context-menu copy path and
  Open details, legacy detail popup from card edit. Showcase E2E on the
  sandbox: import two PNGs (one with embedded A1111 metadata) into a model,
  verify custom badges/count and prompt/steps/size chips, upload a custom
  example as preview (`replace-preview`), set R rating from the inline menu
  (blur/reveal update + toast), delete a custom example with confirmation
  (file + sidecar + tile removal), empty gallery (filmstrip hidden, stage kept,
  import + Settings), and a second no-`example_images_path` sandbox where
  import is blocked and `Open Settings` opens the legacy page in a new tab.
  Follow-up stability/provenance E2E on the production build (19/19 checks):
  with `images[0]` NSFW level 8 and preview from `images[1]`, legacy heuristic
  matched Example 02 (not Example 01) and kept all 9 examples in the filmstrip;
  stage rect (555×416 at y=80) and next-arrow center (y=287) were pixel-identical
  across Preview, portrait and square examples and across `THE LOOK` vs a long
  custom prompt/params (`3D_Fairytales`, 415.5px both, rating row 20px clear of
  the slot bottom); lightbox ArrowRight/Escape precedence verified (`Set as
  preview` on a local example kept selection on `civitai:5`, wrote
  `preview_source: {type:'civitai', index:5}` to `.metadata.json` and restored
  `Preview uses Example 06` after `localStorage.clear()` + reload, with
  `PREVIEW` badge on Example 06 and Example 06 still in the filmstrip).
  Read-only real-library check on 5174 (proxied to live 8188, whose backend
  process predates `preview_source`): `90sVHS` model with `images[0]` R-rated
  (`preview_nsfw_level` 1) resolved to `Preview uses Example 02`, kept all 3
  examples in the filmstrip and held stage height 415.5px between Preview and
  Example 01. Real-library visual pass
  used the dev server proxied read-only to a live instance (939 LoRAs; 10
  CivitAI examples on the sampled model; light/dark at 1440×900 and 390×844):
  preview role/dedupe, filmstrip, stage arrows, metadata panel (steps/sampler/
  CFG/seed/size/model/prompt), Examples grid/filters/overflow menu, delete
  dialog, import dialog, focus trap (Tab/Shift+Tab stay in the sheet), Esc,
  overlay close and URL cleanup. `set-preview-from-url` on the sandbox reached
  the backend but its download was refused by the sandbox network's SSRF guard;
  the UI surfaced the error, kept the selection and did not change the preview.
- 2K calibration verified at 2560×1440 @100% against the live 939-model library:
  default cards 275×372 (cover 275×344, 7 columns, grid starts x=384), 1920
  cards 259px (6 columns), 1440 cards 218px (5 columns); density modes measured
  at 275 / 258 / 230px; header and grid have no horizontal overflow at
  1440/1366/1280/1241/1240/1024/900/768/640/390; light/dark themes, menus,
  overlays, folder picker and mobile layouts checked. Card scrim Option B
  re-checked on bright/dark covers at 2560×1440 after the change.
- Detail focus sheet checked at 2560×1440 in dark and light themes (1400×880
  sheet, 44/56 showcase/inspector split; screenshots kept in `/tmp` during the
  pass), at 390×844 (374×828 sheet, no horizontal overflow, reachable 44px
  fixed close with header clearance, 44px stage arrows, 2-column grid, stacked
  showcase → inspector), and with NSFW levels 8/16 (hero/example blur overlays +
  Show reveal, rating change re-blur). Example thumbnails use 450px/240px CDN
  derivatives or local files. The showcase dialog is a non-modal Reka root so
  teleported child menus/dialogs can receive focus/clicks; the sheet owns its
  overlay, scroll lock, Tab trap, Escape precedence and outside-dismiss
  suppression.
- Build budget observed after the stage/provenance follow-up: entry JS
  **519.3 KB raw / 154.8 KB gzip**, CSS **78.8 KB raw / 16.8 KB gzip** (budget:
  180 KB JS gzip, 40 KB CSS gzip). Frontend unit tests: **302 tests / 28 files
  passed**; backend route/service/i18n regression + preview-source tests:
  **202 passed**. Vite warns about the >500 KB raw chunk (below the gzip
  budget), fonts are self-hosted, no new runtime dependency.
- Known gaps kept for a later slice: example-image download sync, editing
  tags/notes/source/version in the SPA, Send to ComfyUI, and translations for
  the new keys (completed 2026-12-27 for the 8 maintained locales; `he` / `ar`
  keep `[TODO: Translate]` placeholders per the community-maintained locale policy).
  Note: running ComfyUI instances keep their loaded Python modules until
  restarted; `preview_source` persistence activates on restart, while the
  aligned legacy fallback already fixes preview matching in the meantime.

## Wide-screen calibration (2K at 100%)

The Studio Console canvas was drawn at 1440×900 with fixed pixel values. On a
2560×1440 display at 100% zoom those values read as miniature: the old UI used
290×373 cards, 15.2px titles and 12.8–13.6px metadata, while the first build
showed 230×307 cards, 12.5px titles and 8.5px metadata, with only 5.5% card
growth between 1440 and 2560. The calibration keeps the design language and
fixes the scale:

- **Type tokens** in `webui/src/styles/main.css` (`--lm-fs-*`, `--lm-card-*`),
  with `.lm-t-*` role utilities replacing 15 arbitrary `text-[Npx]` values.
  Base (laptop), `≥1600px` (2K) and `≥2200px` steps: e.g. card title
  13.5 → 14.5 → 15px, meta 10.5 → 11 → 11.5px, controls 12.5 → 13 → 13.5px,
  nav 12.5 → 13 → 13.5px, H1 24 → 27 → 28px, search field 318 → 420 → 460px.
  No meaningful text is below 10px (kbd hints 9.5–10.5px).
- **Contrast**: card meta uses `--lm-muted`; counts/labels use AA-safe tokens.
  Dark `subtle`/`faint` are `#878e9a` / `#777e89` (≥4.8:1 on ground/rail);
  light `subtle`/`faint` are `#5f656f` / `#666c76` (≥4.7:1); `faint` is no
  longer used for meaningful small text below AA.
- **Grid & content**: all densities share the 2080px content cap; density
  changes cards per row. Default: 5 columns up to 1759px, 6 at 1760–2199px,
  7 from 2200px. Medium: 5 up to 1439px, 6 at 1440–1759px, 7 at 1760–2199px,
  8 from 2200px. Compact: 5 up to 1439px, 6 at 1440–1599px, 7 at 1600–1759px,
  8 at 1760–2199px, 9 from 2200px. At 2560px that gives 7 / 8 / 9 columns and
  ~275 / 239 / 211px cards (old UI: 283 / 270 / 290). Density comes from the
  existing `display_density` setting. Column tiers are computed in
  `gridDensity.ts` from viewport breakpoints and bounded by the measured grid
  width (232px rail, gutters, scrollbar and docked Filter Inspector); virtual
  rows re-measure their pitch whenever density changes card height.
- **Card title protection (Option B)**: the original full-cover scrim
  (`0.97` at the bottom, fading out at 78% height) darkened everything except
  the top ~22% of the cover and made the grid feel dim. It is replaced by a
  short fade — `0.78` at the bottom, `0.58` at 8%, `0.28` at 20%, `0.08` at
  30%, transparent at 38% — plus a two-layer title shadow
  (`0 1px 2px rgba(0,0,0,.92), 0 2px 12px rgba(0,0,0,.65)`). Measured against
  the live 939-model library: 57 loaded covers sampled at the bottom 28% had
  58% dark, 16% mid, 26% bright, so the short fade keeps white titles readable
  on bright covers (e.g. `granblue_moss_base_d32`, luminance 0.93) while
  leaving the artwork visible. The no-scrim Civitai-style variant was checked
  and rejected because those bright covers lost title legibility.
- **Chrome**: nav/buttons were 34px high with 11.5px labels; they now keep the
  34px target with 13–13.5px labels at 2K. Search is 40px tall at 2K. Card
  badges are 24–26px with 10–10.5px labels, hover pills 26–28px, meta star hit
  area 22–24px, and card title weight is 600 with the on-art shadow.

## Model detail & right-click actions (slice 2)

- **Deep-link contract.** `?model=<absolute file_path>` is the SPA URL; legacy
  `#model=<encodeURIComponent(file_path)>` links are converted on mount while
  preserving `folder` / `q` / `sort` / `ui` and the preview cookie; the hash is
  stripped. Closing or pressing browser back removes `model` and keeps the
  library scroll/filter state. Prev/next follows the currently loaded list
  order; a deep-linked model that is not in the loaded page still renders from
  `/details` and can be favorited (the parent tracks the override).
- **Data.** The list item paints immediately; `/api/lm/loras/details?name=`
  enriches it with the raw cache entry (description/model description,
  full CivitAI model/images/creator, trained words, size, SHA256, modified,
  source URLs). `/api/lm/loras/civitai/versions/<modelId>` is requested only
  when the Versions tab opens; load/empty/error + retry are inline and never
  block Overview. Description HTML is sanitized with the legacy allowlist
  (`webui/src/lib/descriptionHtml.ts`, tested) before `v-html`.
- **Preview vs examples.** The local preview is normally downloaded from
  CivitAI's primary example (`civitai.images[0]`), so rendering that example
  beside the hero duplicated the same picture. For a local image preview the
  showcase side thumbs now skip the primary example (`examples[1..2]`); the
  gallery still lists every example. A video or missing preview keeps the
  first example in the thumbs. This is a heuristic: a custom preview that is
  not the primary example hides that one example from the side thumbs only
  (it remains in the gallery). A missing local preview still shows the
  placeholder hero rather than borrowing the first example — both cases move
  into the upcoming showcase design pass.
- **Actions.** Copy LoRA syntax (legacy syntax + usage tips settings), click a
  trigger word to copy, copy all trigger words, copy path/name/SHA256, source
  link, favorite (optimistic, reverts on error, same `/save-metadata` call as
  cards), edit metadata / open in classic (new tab via `ui=legacy`), and
  prev/next. Examples use 450px CivitAI derivatives (240px showcase thumbs);
  anchors open the original. Versions are read-only and link to CivitAI.
- **Right-click menu.** Shares the same actions: Open details, Copy LoRA
  syntax, favorite, view source (when known), copy path/name/SHA256, edit
  metadata (classic), open classic library. Custom accessible menu (focus on
  open, Arrow/Home/End/Tab, Esc, backdrop, viewport clamping, closes on
  scroll/resize); card menu is omitted in bulk mode. The detail sheet is a
  Reka Dialog (focus trap, Esc, overlay, body scroll lock) with content at
  `z-[89]` so toasts (`z-[90]`) remain above it.
- **Still classic / not yet in the showcase.** The current showcase is the
  read-only hero + side thumbs + gallery from the design snapshot. Legacy
  showcase management is not migrated yet: per-example **generation metadata
  panel** (params, prompt / negative prompt, copy / send to workflow),
  **Set as preview**, **content rating**, **delete custom example**, **import
  custom examples** (file picker / drop, `example_images_path` prerequisite),
  local **example-image files / download sync**, full MediaViewer lightbox and
  gallery/vertical layouts. Metadata editing (native Edit drawer), Send to ComfyUI, downloads (inline
  version downloads or native wizard), delete/exclude and bulk actions all run
  natively inside the new UI without classic bridges. Bulk
  right-click keeps the browser menu.

## UX polish & native standalone cutover (`70166dc9`, `24ffa64c`, `31e07458`, S7)

- **No classic bridges inside `/loras` new UI**: card menu, More menu, detail More/error
  states, header Settings/Help icons, sidebar Doctor links, Task Center footer links and
  Duplicates menu no longer link to `?ui=legacy`, `?ui=exit` or classic pages. URL-level
  `?ui=next` / `?ui=legacy` support remains in `webui_next.py` for the future global
  classic/next master switch. Card pencil opens the native detail sheet + Edit drawer.
- **Native Duplicates workspace (S7, Canvas boards 28–29)**:
  - Native in-library mode addressable at `/loras?view=duplicates` (survives reload;
    mutually exclusive with Excluded; Back button removes `view`).
  - Fetches real `GET /api/lm/loras/find-duplicates` groups (original first); smart keep
    strategies (`Original`, newest modified, largest, shortest path, shortest filename),
    group sort (`Most space first` default), scope (`All library` / `Current folder`).
  - Candidate comparison cards with Keep selection; strict invariant at least one keep
    file per non-ignored group is never marked; `Keep all` keeps an entire group.
  - Local ignored groups persisted in `localStorage` (`lora_manager_ignored_duplicate_hashes`)
    and excluded from cleanup until unignored or re-included.
  - `Verify hashes` calls `POST /verify-duplicates` (`verified_as_duplicates` summary).
  - `Preview cleanup` shows the exact marked manifest in a modal, then stages deletion via
    `bulkDeleteModelsByPath` and offers a 20s **Undo** toast backed by `undoDeleteBatch`.
- **Excluded parity updates**: uses normal `ModelCard` (with `no-preview` fallback image
  and NSFW rules) plus a uniform Restore row, Excluded-local search and sort, pagination,
  card click detail and context menu swapping `Exclude` for `Restore model`. Restoring an
  item keeps Excluded open with a 20s Undo toast (re-exclude) per user decision.
- **Layout shift & stacking**: `scrollbar-gutter: stable` on library and folder tree
  scrollers prevents width jumps when switching between large and tiny folders; Task Dock
  and Toast sit above modal backdrops without blur (auto-collapsed pill when detail opens).

## Next slices

1. ~~Global classic/new UI master switch (user-owned)~~ **Done in Settings** (`webui_ui_mode` + HttpOnly `lm_ui_next` cookie sync on `POST /api/lm/settings`, selector in both new `AppSettingsDialog` and classic Settings General). Remaining optional Settings work: expand the interim Settings dialog to the full Tier A native 6-section form designed on **canvas F09** (`FinalSettings.dc.html`, contract in `design-final-v1.md`), keeping Tier B editors on classic bridge rows.
2. Remaining collection adapters over a shared collection shell (Checkpoints / Embeddings / Other share most LoRA primitives); then Recipes, Workflows/Wildcards and Statistics. **Architecture prerequisite:** there is no generic `CollectionView` yet and `LibraryView.vue` is monolithic; extract shared list/selection/bulk/folder composables or a collection shell before cloning it for other model types.

## S8 — Download & version-state parity and automated sweep

- Multi-file checkbox multi-select (`selectedFileIds` / `filesByVersion`) with classic routing-group
  lock (`Model` vs `Diffusion` UNet group), per-file `In library` disable via `downloadedFiles`,
  preselect primary remaining file, and fan-out into multiple sequential jobs with filenames in labels.
- Multi-version batch download: wizard Review version checkboxes (plus click-card single-select,
  Select-all-available skipping fully-local versions) and detail Versions `Select versions` toggle ->
  `Download selected` into `downloadWizardState.openMultiVersions` landing directly on Destination.
- Fixed audit P0 bugs: WS `status:'skipped'` no longer maps to `cancelled`/aborts remaining queue;
  HTTP `{success:true, skipped:true}` and `already exists in` classify as `skipped` (summary `skipped` count)
  instead of fake `Downloaded` or fake failure; Batch Summary only opens on failures (full success toast,
  cancel info toast), Copy report and per-failure source links, Cancelled items retryable; `file_params`
  now sends `metadata.format`, `metadata.size`, `metadata.fp` and `name`; `use_default_path_loras` persisted
  and `initialFolder` honoured; `prepareDestination` epoch race guard; Next ignores `event.detail > 1`
  double-click skip; URL parser strips `www.`, splits on whitespace (not commas), canonical dedup, parses
  `modelscope.ai` as `modelscope-ai` and `/resolve/<rev>/<file>`; direct `/api/download/models/<vid>` enriched
  via model version list; `To folder…` opens directly on Destination.
- Visual/accessibility: shared `.lm-badge*` WCAG AA classes (verified in browser light & dark via canvas
  pixel contrast readback: light 5.41–6.59, dark 8.67–10.02), `In library` green ✓ badge + left green stripe,
  compact Versions title-row badges, On-site CivitAI link, EA Buzz price + unlock link, dynamic clickable
  stepper, Review unchecked card visual state & collapse, FolderPicker tooltip.
