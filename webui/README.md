# LoRA Manager · Studio Console SPA

The next-generation WebUI for LoRA Manager. This package is a standalone
Vue 3 + TypeScript + Vite SPA. It builds to `../static/webui/` and is served by
the existing aiohttp server through `py/routes/webui_next.py`; it is **not** a
Node production runtime and does not touch `web/` or `vue-widgets/`.

## Status — LoRA Library + detail focus view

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
- **Model detail focus view** (opens over the
  dimmed library (`?model=<absolute file_path>`; legacy `#model=` links are
  converted and the hash stripped). Left Showcase = existing fixed stage +
  filmstrip (no `THE LOOK` excerpt, no `Generated with` footer, fixed-height
  context slot so stage geometry stays stable); selecting an example shows its
  generation metadata, `Set as preview`, rating, overflow menu and source link.
  Right header = semantic `model_name` H1 with inline pencil, inline Version name,
  editable creator chip (pencil / `+ Add creator` opening the library-backed
  creator picker popover with instant save/remove and Manual badge tooltip) +
  update meta on the version line, compact Tags + inline tag editor, and
  primary actions (Send, View on source, Favorite) on the left with legacy License
  permission icons + neutral icon-only Delete anchored right. Top tabs stay
  `Overview` / `Examples` / `Versions` (non-Overview panels unchanged). Overview
  order: 3-row File stem/size, Location (open/copy) and Base model context →
  compact Usage Tips strip (inline editor, measured validation, custom keys
  preserved) → Trigger Words (2-line cap with measured `Expand all`, chip-mode
  inline edit preserving internal commas, weight suggestions, drag reorder,
  Save/Cancel) → Notes inline editor (measured ~4-line Show more, explicit
  Save/Cancel) → formatted `About this version` (omitted when empty) → collapsed
  model-level Model Description disclosure → pinned bottom hash/ID footer bar
  (`mt-auto`, hairline top border: left hash group with low-contrast truncated
  SHA256 `8…6` and full AutoV3 plus always-visible subtle copy icons, right ID
  group with `Model ID` / `Version ID`; groups wrap only as whole units and stay
  left-aligned, omitted when missing or `"0"`; on-demand `Calculate` for lazy-hash
  files). Field edits save only
  their own metadata patch, file rename uses the dedicated `/rename` endpoint and
  emits `path-changed`, and Esc cancels only the active inline editor. Full Edit
  Metadata modal remains available via the explicit `ui.pendingEditPath` bridge.
- **Showcase actions**: set an example as preview (remote
  `set-preview-from-url`, local/custom bytes via multipart `replace-preview`),
  set example content rating (PG/PG13/R/X/XXX → 1/2/4/8/16; custom uses the
  short id), copy prompt/negative prompt, open original, and delete custom
  examples with a confirmation `alertdialog`. Import custom examples through a
  drag/drop + picker dialog with queue, sequential per-file status, partial
  failure retry, and a blocked state when `example_images_path` is unset
  (`Open Settings` bridges to the classic page). The showcase dialog is
  non-modal Reka so teleported child menus/dialogs remain interactive; the
  sheet owns the overlay, body scroll lock, Tab trap, Escape precedence and
  outside-dismiss suppression. The stage uses a fixed desktop context slot and
  `object-fit: contain` (Fit default, persistent `Fit`/`Fill` toggle, ambient
  backdrop suppressed for NSFW-blurred media) so switching examples never
  resizes the stage or moves arrows, plus a full-screen `ShowcaseLightbox`
  (arrows/Home/End/Esc, shared NSFW reveal) and `←`/`→` keyboard stepping.
  Preview provenance persists in `.metadata.json` as `preview_source`
  (`set-preview-from-url` and `replace-preview` write it and `/details`
  returns it; `upload`/`external` mean independent `Local preview`); legacy
  localStorage hints are retired. Setting an example as preview keeps that
  example selected and switches its button to `Current preview`.
- **Right-click card menu**: Open details, Copy LoRA syntax, favorite, view
  source, copy path / file name / SHA256, edit metadata (classic) and open
  classic library. Accessible keyboard navigation (Arrow/Home/End/Tab), focus
  on open, Esc/backdrop close, viewport clamping and scroll/resize dismissal.
  Kept on the native browser menu in bulk mode.
- Legacy bridge: metadata editing, Send to ComfyUI, Download,
  settings/help/notifications and all not-yet-migrated nav pages open the
  classic UI without leaving the preview (no cookie clearing). “Leave preview”
  in the More menu clears the preview cookie persistently (`?ui=exit`).

Still on the classic UI for this slice (tracked in
`docs/webui-rewrite/README.md`): example-image download sync, advanced filter inspector and saved presets, metadata editing (tags/notes/source),
Send to ComfyUI, bulk tags/move/delete, bulk right-click menu, download wizard
in-page, hover preview cycling, card-info display preferences, grouped-mode
card treatment, translations for new `webui.*` strings, and the remaining
pages (Recipes, Checkpoints, Embeddings, Other, Workflows, Wildcards,
Statistics, Settings/Doctor/Help).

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
  features/library/  LoRA Library view, URL-state composable, data/query hooks,
                     cards, right-click action menu, deep-link helpers
  features/detail/   Model detail focus sheet, example normalizer/actions,
                     import dialog, example actions menu + delete dialog
  app/           AppHeader, FolderRail, FolderPicker (narrow viewports)
  components/    ToastHost and shared UI
  router/        Vue Router history mode + library URL-state seeding
  styles/        Studio Console tokens (dark + light), responsive type tokens,
                 Tailwind v4 theme mapping
```

Data flow rules: server data lives in TanStack Vue Query; URL is the source of
truth for library state (`folder`, `q`, `sort`, `fav`, `updates`) plus the
open detail (`model=<file_path>`), and is seeded once from the legacy
`lora_manager_loras_activeFolder` / `loras_sort` keys; theme and search-field
preferences reuse the legacy localStorage keys. Detail data merges the list
item (instant paint) with the `/details` raw cache entry; versions use
`/civitai/versions/<modelId>` only when the tab opens. Features never call
`fetch` directly and never patch globals; the runtime adapter prefixes API,
media, locale and WebSocket URLs for subpath mounts. CivitAI example URLs are
rewritten to CDN width derivatives (`lib/media.ts`) for gallery tiles only;
the original URL remains the link target. Example/media mutations go through
typed helpers in `api/lora.ts` (`postForm` for multipart import and
`replace-preview`), patch the detail cache from the response, and invalidate
detail/example-files/list where a refetch is authoritative; local example files
are fetched from `/example_images_static/...` and local paths always win over
remote URLs.
