# WebUI rewrite — implementation status

The design source of truth is the Open Artifacts canvas **LoRA Manager WebUI
重设计 · 工作台方案** (`artifacts/lora-manager-webui-重设计-工作台方案/`), and
the legacy parity contract is [contracts.md](./contracts.md). This file tracks
what the current branch implements and what remains on the classic UI.

## Integration

- `webui/` — Vue 3 + TypeScript + Vite + Tailwind v4 + Reka UI + Vue Router +
  Pinia + TanStack Vue Query + Lucide. Builds to `static/webui/`.
- `py/routes/webui_next.py` — manifest-based SPA shell + middleware. Opt in at
  `/loras?ui=next`; cookie `lm_ui_next=1` keeps following visits on the SPA.
  `?ui=legacy` is a per-request legacy bridge and does **not** clear the
  preview cookie; `?ui=exit` (and `?ui=legacy&clear_preview=1`) opt out. Missing
  build/assets fall back to legacy without setting the cookie. Only `/loras` is
  allowlisted; APIs and static routes are untouched.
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
  `header.*`, `common.*`, `modelCard.*` additions; they are synced to all
  locales as `[TODO: Translate]` English fallbacks.

## This slice — LoRA Library

| Capability | State | Notes |
| --- | --- | --- |
| Studio Console shell, responsive layout | Done | Dark + derived light theme; role-based type tokens step up at 1600px and 2200px (2K @100% calibrated) |
| Folder rail with counts + persisted folder | Done | Counts from `/folder-index`; nested tree; compact folder picker below 1120px |
| Header search + per-field options | Done | Defaults filename + model name + tags; creator/trigger words opt-in; 260ms debounce |
| Sort menu, Favorites, Updates | Done | Legacy sort values except `random:<seed>`; Updates badge from a page-size-1 query |
| Incremental loading | Done | 60/page; intersection observer + Load more; dedupe across pages |
| Fixed-height overlay-title card, meta row, badges, update chip | Done | 14.5–15px/600 title and 11–11.5px meta at 1600+; short ≤38% bottom fade + two-layer title shadow; tested at 1/2/3-line titles; skeleton heights share tokens |
| NSFW blur / reveal, video preview, fallback | Done | `shouldBlurPreview` follows legacy threshold; reveal is ephemeral; no hover cycling yet |
| Favorite toggle (card + bulk) | Done | `/save-metadata`; optimistic override; revert on failure; favorites-only view refetches |
| Bulk selection (click, Shift range, Ctrl/Cmd+A, Esc, bar) | Done | Bar shows working Favorite/More/Exit; tags/move/delete disabled for now |
| URL state (`folder`, `q`, `sort`, `fav`, `updates`) | Done | Folder/sort/filters push history; search replaces to avoid per-keystroke history; legacy prefs seeded on bare entry |
| Copy syntax / open source / card detail bridge | Done | Copy uses legacy syntax + usage tips; card click/edit opens classic detail in a new tab via `ui=legacy` |
| Refresh / rebuild cache | Done | Classic Refresh + chevron menu; invalidates list, folders, stats |
| Status popover + Rescan + Disk totals | Done | `/stats/collection-overview`; Doctor link bridges to classic |
| Display density (`display_density`) | Done | `default` = 2K-calibrated (275px cards at 2560), `medium` = 258px, `compact` = previous 230px; content caps 2080/1960/1760px; wired from `/api/lm/settings` |
| Card-info density, hover preview cycling, grouped-mode card treatment | **Pending** | `group_by_model` is sent to the API; hover cycling and card-info display are not applied yet |
| Model detail sheet, context menu, advanced filter inspector, presets | **Legacy bridge** | Card/edit/detail links; filter and right-click remain classic |
| Bulk tags / move / delete | **Classic UI** | Bar renders disabled placeholders; selection is not transferred to classic |
| Download wizard, Settings/Help/Notifications in SPA | **Legacy bridge** | Header links + Download open classic without ending the preview |
| Recipes / Checkpoints / Embeddings / Other / Workflows / Wildcards / Statistics | **Legacy pages** | Nav links go to classic pages; search + shell hidden there |
| New `webui.*` translations | Pending | English fallbacks work; keys synced as TODO placeholders |
| Virtualized grid (5k models) | Pending | Currently incremental DOM with lazy images; revisit before declaring perf gate met |

## Verification

- `cd webui && npm run typecheck && npm test` — 135 tests (runtime adapter, API
  query builder, folder tree, model/meta formatting, NSFW, syntax, i18n,
  selection store, URL state, UI store + density normalization, card/skeleton/bulk-bar components).
- `pytest tests/middleware/test_request_security.py tests/routes/test_webui_next.py tests/routes/test_lora_manager_lifecycle.py tests/routes/test_lora_routes.py tests/standalone/test_standalone_server.py tests/i18n/test_i18n.py tests/i18n/test_sync_translation_keys.py -q` — **119 passed** (includes 11 new request-security cases).
- Manual E2E against a sandbox standalone server (`--settings-path
  /tmp/lm-webui-sandbox/settings`, 3 copied LoRAs): shell + cookie, search,
  nested folder selection, favorite toggle + API round-trip, bulk selection,
  refresh, light/dark themes, legacy detail popup keeping the preview cookie,
  and `?ui=exit` persistent opt-out. Real-library visual pass used the dev
  server proxied read-only to a live instance (939 LoRAs).
- 2K calibration verified at 2560×1440 @100% against the live 939-model library:
  default cards 275×372 (cover 275×344, 7 columns, grid starts x=384), 1920
  cards 259px (6 columns), 1440 cards 218px (5 columns); density modes measured
  at 275 / 258 / 230px; header and grid have no horizontal overflow at
  1440/1366/1280/1241/1240/1024/900/768/640/390; light/dark themes, menus,
  overlays, folder picker and mobile layouts checked. Card scrim Option B
  re-checked on bright/dark covers at 2560×1440 after the change.
- Build budget observed: entry JS ~360 KB raw / ~115 KB gzip, CSS ~52 KB raw /
  ~12 KB gzip (budget: 180 KB JS gzip, 40 KB CSS gzip). Fonts are self-hosted.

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
- **Grid & content**: content max-width 2080px; default density uses 5 columns
  up to 1759px, 6 columns 1760–2199px, 7 columns from 2200px. Measured cards:
  218px at 1440, 259px at 1920, 275px at 2560 (old UI: 283 / 270 / 290).
  `medium` caps content at 1960px (6 columns from 1600, 7 from 2200; 258px at
  2560); `compact` restores the old 1760px cap and 7 columns from 1920 (230px
  at 2560). Density comes from the existing `display_density` setting.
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

## Next slices

1. Model detail sheet (metadata, trigger words/usage, examples, versions,
   CivitAI actions) + right-click/action registry; replace card legacy bridge.
2. Advanced filter inspector (base model, tags, license, model types, presets)
   and migration of the filter state into the URL contract.
3. Remaining collection adapters over the shared CollectionView; then Recipes,
   Statistics, Settings/Doctor/Downloads/Help.
4. Bulk tag/move/delete with confirm + undo, selection transfer or in-SPA flows.
5. Virtualized grid + WebSocket progress center; i18n translation pass for the
   new keys; default-on switch and legacy cleanup.
