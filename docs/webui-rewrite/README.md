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
| Studio Console shell, responsive layout | Done | Dark + derived light theme (light library board was not in the canvas; review welcome) |
| Folder rail with counts + persisted folder | Done | Counts from `/folder-index`; nested tree; compact folder picker below 1120px |
| Header search + per-field options | Done | Defaults filename + model name + tags; creator/trigger words opt-in; 260ms debounce |
| Sort menu, Favorites, Updates | Done | Legacy sort values except `random:<seed>`; Updates badge from a page-size-1 query |
| Incremental loading | Done | 60/page; intersection observer + Load more; dedupe across pages |
| Fixed-height overlay-title card, meta row, badges, update chip | Done | Tested at 1/2/3-line titles; heights identical |
| NSFW blur / reveal, video preview, fallback | Done | `shouldBlurPreview` follows legacy threshold; reveal is ephemeral; no hover cycling yet |
| Favorite toggle (card + bulk) | Done | `/save-metadata`; optimistic override; revert on failure; favorites-only view refetches |
| Bulk selection (click, Shift range, Ctrl/Cmd+A, Esc, bar) | Done | Bar shows working Favorite/More/Exit; tags/move/delete disabled for now |
| URL state (`folder`, `q`, `sort`, `fav`, `updates`) | Done | Folder/sort/filters push history; search replaces to avoid per-keystroke history; legacy prefs seeded on bare entry |
| Copy syntax / open source / card detail bridge | Done | Copy uses legacy syntax + usage tips; card click/edit opens classic detail in a new tab via `ui=legacy` |
| Refresh / rebuild cache | Done | Classic Refresh + chevron menu; invalidates list, folders, stats |
| Status popover + Rescan + Disk totals | Done | `/stats/collection-overview`; Doctor link bridges to classic |
| Legacy display density / card-info preferences, hover cycling, grouped-mode card treatment | **Pending** | `group_by_model` is sent to the API; card density/cycling settings are read but not yet applied |
| Model detail sheet, context menu, advanced filter inspector, presets | **Legacy bridge** | Card/edit/detail links; filter and right-click remain classic |
| Bulk tags / move / delete | **Classic UI** | Bar renders disabled placeholders; selection is not transferred to classic |
| Download wizard, Settings/Help/Notifications in SPA | **Legacy bridge** | Header links + Download open classic without ending the preview |
| Recipes / Checkpoints / Embeddings / Other / Workflows / Wildcards / Statistics | **Legacy pages** | Nav links go to classic pages; search + shell hidden there |
| New `webui.*` translations | Pending | English fallbacks work; keys synced as TODO placeholders |
| Virtualized grid (5k models) | Pending | Currently incremental DOM with lazy images; revisit before declaring perf gate met |

## Verification

- `cd webui && npm run typecheck && npm test` — 134 tests (runtime adapter, API
  query builder, folder tree, model/meta formatting, NSFW, syntax, i18n,
  selection store, URL state, UI store, card/skeleton/bulk-bar components).
- `pytest tests/middleware/test_request_security.py tests/routes/test_webui_next.py tests/routes/test_lora_manager_lifecycle.py tests/routes/test_lora_routes.py tests/standalone/test_standalone_server.py tests/i18n/test_i18n.py tests/i18n/test_sync_translation_keys.py -q` — **119 passed** (includes 11 new request-security cases).
- Manual E2E against a sandbox standalone server (`--settings-path
  /tmp/lm-webui-sandbox/settings`, 3 copied LoRAs): shell + cookie, search,
  nested folder selection, favorite toggle + API round-trip, bulk selection,
  refresh, light/dark themes, legacy detail popup keeping the preview cookie,
  and `?ui=exit` persistent opt-out. Real-library visual pass used the dev
  server proxied read-only to a live instance (939 LoRAs).
- Build budget observed: entry JS ~354 KB raw / ~115 KB gzip, CSS ~48 KB raw /
  ~12 KB gzip (budget: 180 KB JS gzip, 40 KB CSS gzip). Fonts are self-hosted.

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
