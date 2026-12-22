# LoRA Manager · Studio Console SPA

The next-generation WebUI for LoRA Manager. This package is a standalone
Vue 3 + TypeScript + Vite SPA. It builds to `../static/webui/` and is served by
the existing aiohttp server through `py/routes/webui_next.py`; it is **not** a
Node production runtime and does not touch `web/` or `vue-widgets/`.

## Status — first migration slice

Implemented and verified against the live API and a sandbox library:

- Studio Console shell: top navigation, search + search options, theme menu
  (light / dark / auto, preserving the legacy `lora_manager_theme*` keys),
  folder rail with counts, library status popover, responsive layouts.
- **Wide-screen calibration**: role-based type tokens (`--lm-fs-*` / `.lm-t-*`)
  step up at 1600px and 2200px so 2K @100% gets 275px cards, 14.5–15px card
  titles, 11–11.5px metadata and 13–13.5px controls; `display_density`
  (`default` / `medium` / `compact`) controls card and content density.
- **LoRA Library**: real `/api/lm/loras/list` + `/folder-index` data, folder
  tree with subtree counts and persisted selection, header search
  (filename / model name / tags by default; creator and trigger words opt-in),
  sort menu, Favorites / Updates filters, active search chip, empty / error /
  loading states, incremental loading (60/page, intersection observer + Load
  more), and a fixed-height Studio Console card.
- Card: 4:5 cover, title overlaid at the bottom (3-line clamp, short 38% bottom
  fade + strong title shadow so the artwork stays visible), type
  badge (`LORA` / `DORA` / `LYCORIS`), update chip, mature-content blur with
  per-card reveal, video previews, fallback image, single-line
  `BASE · VERSION · SIZE` meta row outside the cover, favorite toggle.
- Bulk mode: `B` / Bulk button, click + Shift-click range selection, checkbox,
  selected ring, `Ctrl/Cmd+A` select-all-loaded, floating action bar with
  working **Favorite**, select-all and clear controls, `Esc` to exit.
- Legacy bridge: detail sheets, Download, settings/help/notifications and all
  not-yet-migrated nav pages open the classic UI without leaving the preview
  (no cookie clearing). “Leave preview” in the More menu clears the preview
  cookie persistently (`?ui=exit`).

Still on the classic UI for this slice (tracked in
`docs/webui-rewrite/README.md`): full model detail sheet, advanced filter
inspector and saved presets, right-click menu, bulk tags/move/delete, download
wizard in-page, hover preview cycling, card-info display preferences,
grouped-mode card treatment, translations for new `webui.*` strings, and the remaining pages (Recipes, Checkpoints, Embeddings, Other, Workflows,
Wildcards, Statistics, Settings/Doctor/Help).

## Run it

Preview through the real server (recommended):

```bash
# from the repository root, with the build already present in static/webui/
python standalone.py --port 8188
# open http://127.0.0.1:8188/loras?ui=next
```

In standalone mode, top-level page navigation from another local origin (for
example clicking the link in a dashboard on another port) is allowed, while
cross-origin API calls and embedded frames stay blocked. In ComfyUI plugin mode
the same `?ui=next` link works after restarting ComfyUI so it loads the new
middleware. The preview cookie (`lm_ui_next=1`, HttpOnly,
30 days) keeps subsequent `/loras` visits on the new UI. Use `?ui=legacy` for a
one-off classic page (bridges) and `?ui=exit` to leave the preview.

Development with HMR (API proxied to a running LoRA Manager server):

```bash
cd webui
npm install
LM_BACKEND=http://127.0.0.1:8188 npm run dev
# open http://127.0.0.1:5173/loras
```

Use a sandbox settings directory (`standalone.py --settings-path /tmp/...`)
when exercising actions that write metadata, scans, or settings. Never point
test writes at a real library.

Build and checks:

```bash
cd webui
npm run typecheck
npm test              # Vitest + Vue Test Utils (jsdom)
npm run build         # typecheck + Vite build -> ../static/webui/
```

The build is a static, hashed bundle with `manifest.json`; the aiohttp shell
reads the manifest and emits relative asset URLs so reverse-proxy mounts keep
working. `static/webui/` is committed so users never run npm. Backend preview
tests live in `tests/routes/test_webui_next.py`.

## Layout

```
webui/src/
  runtime/       base-path detection + URL adapter, theme/preferences, legacy bridge
  api/           HTTP client (no direct fetch in features), types, LoRA endpoints
  i18n/          legacy `/locales/<locale>.json` loader (nested keys, TODO fallback)
  stores/        Pinia: UI prefs, bulk selection, toasts
  features/library/  LoRA Library view, URL-state composable, data/query hooks, cards
  app/           AppHeader, FolderRail, FolderPicker (narrow viewports)
  components/    ToastHost and shared UI
  router/        Vue Router history mode + library URL-state seeding
  styles/        Studio Console tokens (dark + light), responsive type tokens,
                 Tailwind v4 theme mapping
```

Data flow rules: server data lives in TanStack Vue Query; URL is the source of
truth for library state (`folder`, `q`, `sort`, `fav`, `updates`) and is seeded
once from the legacy `lora_manager_loras_activeFolder` / `loras_sort` keys;
theme and search-field preferences reuse the legacy localStorage keys. Features
never call `fetch` directly and never patch globals; the runtime adapter
prefixes API, media, locale and WebSocket URLs for subpath mounts.
