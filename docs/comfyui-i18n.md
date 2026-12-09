# ComfyUI Frontend i18n

The LoRA Manager web UI has its own translation system (`locales/*.json`, served
at `/locales/<lang>.json`). The ComfyUI-side UI — node widgets, quick panels,
menus, tooltips — is localized through a different mechanism, because ComfyUI
owns the page it renders in.

The extension uses two layers. Do not mix them.

## Layer 1 — text ComfyUI renders for us (no JavaScript)

ComfyUI's backend scans `custom_nodes/<pack>/locales/<lang>/` and serves the
merged result from `GET /api/i18n`; the frontend merges it into its own
vue-i18n catalog at startup. Files live in `locales/<lang>/` (English source in
`locales/en/`):

| File | What it translates | Key rule |
| --- | --- | --- |
| `nodeDefs.json` | Node title, description, input/output names and tooltips | Node type (the Python `NAME`), then `display_name` / `description` / `inputs.<python arg>.name` / `.tooltip` / `outputs.<index>.name` / `.tooltip` |
| `settings.json` | Settings dialog name, tooltip, combo options | Setting id with `.` replaced by `_` |
| `commands.json` | Command palette / keybinding labels | Command id with `.` replaced by `_`, then `label` |
| `main.json` → `settingsCategories` | Settings category and group headings | The exact English label used in the `category` array |
| `main.json` → `contextMenu` | LiteGraph context-menu items added by the extension | The exact English menu `content` |

`nodeDefs`/`settings`/`commands` are read by ComfyUI itself; nothing in this
repository needs to call them.

Locale directory names are ComfyUI's codes (`en`, `zh`, `zh-TW`, `ru`, `ja`,
`ko`, `fr`, `es`, `ar`, `fa`, `he`, `it`, `pt-BR`, `tr`). Note `zh`, not
`zh-CN`: `Comfy.Locale` and `<html lang>` use the ComfyUI spelling.

The tree currently ships translations for `zh`, `zh-TW`, `ja`, `ko`, `fr`,
`de`, `es` and `ru` (English is the source). Hebrew is deliberately not
translated yet; the extension-side layout is RTL-ready (`isRTL()` /
`applyDirection()`), only the catalogs are missing. The other ComfyUI
locales (`ar`, `fa`, `he`, `it`, `pt-BR`, `tr`) have no catalogs and render
the English source.

`de` is not one of ComfyUI's locales yet: the frontend's locale registry
offers `en`, `zh`, `zh-TW`, `ru`, `ja`, `ko`, `fr`, `es`, `ar`, `tr`,
`pt-BR`, `fa`, `he` and `it`, and `Comfy.Locale` clamps an unknown code to
`en`, which the extension then follows. The German catalog is kept so it
takes effect when a ComfyUI release ships German; until then the extension
stays English even in a German browser. The LoRA Manager web UI page has its
own `de` catalog and is unaffected.

## Layer 2 — text the extension draws itself

ComfyUI does not expose its translator to extension JavaScript (the build only
shims `src/scripts` and `src/extensions/core` onto `window.comfyAPI`, and the
upstream docs still mark component localization "to be updated"). The
extension therefore reads the same catalog:

```js
import { t, initI18n, onLocaleChange } from "./i18n.js";

button.textContent = t("quickActions.open", "Open LoRA Manager");
labels.textContent = t("quickPanel.count", "{count} LoRAs", { count });
```

* `t(key, fallback, params)` — the English fallback is **required** and is what
  renders when the key is absent, so a missed translation degrades to English,
  never to a raw key. `{name}` placeholders are filled from `params`.
* Untranslated entries carry the pipeline's `[TODO: Translate] <English>`
  marker in the catalog, but the marker is stripped when the messages are
  flattened: the UI renders the embedded English source, never the placeholder.
  Run the sync script (below) instead of hand-writing those markers.
* Keys live under the `loraManager` namespace in `locales/<lang>/main.json`
  (dot paths). The namespace prevents collisions with ComfyUI core strings and
  with other custom nodes — `/api/i18n` merges every pack into one object.
* `initI18n()` loads the catalog and is idempotent. `t()` starts it lazily, so
  most call sites need no setup; call `await initI18n()` from an async `setup()`
  when the first paint must already be translated.
* The active language follows `Comfy.Locale`, then `<html lang>`, then the
  browser. Switching the language in ComfyUI does not reload the page: the
  frontend updates `<html lang>`, and the module watches it. Subscribe with
  `onLocaleChange()` to rebuild anything that is already mounted.
* `isRTL()` / `applyDirection(element)` are available for Hebrew, Arabic and
  Persian; set `dir` on our own roots only, never on `document.documentElement`.

English source text stays in the code and in `locales/en/main.json`; the test
suite keeps the two in sync. After adding or changing a `t("key", "English")`
call, run:

```bash
python scripts/sync_comfyui_locale_keys.py          # update the English catalog
python scripts/sync_comfyui_locale_keys.py --check  # CI-style staleness check
```

Keys that cannot be extracted statically (variable keys such as the row-control
label table) are authored by hand in `locales/en/main.json` and preserved by the
script.

## Translation sync

`scripts/sync_comfyui_translations.py` is the ComfyUI-side counterpart of
`sync_translation_keys.py`. It keeps every locale structurally identical to
English: new keys are filled with `[TODO: Translate] <English>`, keys that no
longer exist in English are dropped, and existing translations are preserved.

```bash
# Scaffold a new language or fill newly added keys
python scripts/sync_comfyui_translations.py --locale zh

# Refresh every existing locale
python scripts/sync_comfyui_translations.py

# CI: report without writing, exit 1 when out of sync
python scripts/sync_comfyui_translations.py --check

# Release gate: also fail while [TODO: Translate] entries remain
python scripts/sync_comfyui_translations.py --check --strict

# Report only
python scripts/sync_comfyui_translations.py --dry-run
```

**Changing an existing English string** is a translation event, exactly like the
web UI: the translated value is now stale, so replace it with
`[TODO: Translate] <new English>` (or let the translator re-review it). The sync
script cannot detect this, because a translation is not comparable to its
source; it only handles added and removed keys.

## Adding a translation

1. Run `python scripts/sync_comfyui_translations.py --locale <comfy-locale-code>`
   to create `locales/<code>/` with all four files and TODO placeholders.
2. Translate values, including the host-read sections in `main.json`
   (`settingsCategories`, `contextMenu`). Untranslated values stay as
   `[TODO: Translate] <English>` in the catalog and render as their English
   source in the UI — the same convention as the LoRA Manager web UI.
3. Re-run the sync script after English gains new keys. Do not add keys that do
   not exist in `locales/en/`; the tests reject them.
4. Before a release, run the sync script and then
   `--check --strict` to confirm no `[TODO: Translate]` entries remain.

The flat web-UI catalogs (`locales/<lang>.json`) are separate and keep their own
sync/validation flow (`scripts/sync_translation_keys.py`).

## Testing

```bash
pytest tests/i18n/test_comfyui_locales.py        # catalog shape + t() key usage
pytest tests/i18n/test_comfyui_translation_sync.py  # sync script behaviour
npx vitest run tests/frontend/core/comfyuiI18n.test.js
```

`test_comfyui_locales.py` verifies that every literal `t("key", "English")` in
`web/comfyui` resolves in `locales/en/main.json` to the same English text, that
node definitions cover every `NAME` under `py/nodes`, that English carries no
placeholders, and that every translated locale matches the English key
structure. `test_comfyui_translation_sync.py` covers scaffolding, placeholder
refresh, obsolete-key removal, `--check` and `--dry-run`.

## Runtime notes

* `/api/i18n` is `@lru_cache(maxsize=1)` on the backend: editing
  `locales/<lang>/*.json` requires a ComfyUI restart before the page sees it.
* Only `main.json` is read by the JavaScript layer. `nodeDefs.json`,
  `settings.json` and `commands.json` are for ComfyUI.
* Keep the ComfyUI tree small. The whole web-UI translation corpus (~2 MB) must
  not be moved into `locales/<lang>/`: every ComfyUI start would merge it into
  `/api/i18n` for all users.
* Action-bar buttons are registered with a tooltip at load time; when the user
  switches language without reloading, ComfyUI re-renders them from the
  registration object on the next reload. Legacy top-menu buttons update
  immediately.
