# AGENTS.md

This file contains the persistent rules for coding assistants working in this repository. Read the task-specific documents listed below when their subject is relevant.

## Project Map

- Plugin entry: `__init__.py`; route registration: `py/lora_manager.py`.
- Services: `py/services/`; route handlers: `py/routes/handlers/`.
- Recipe system: `py/recipes/`; custom nodes: `py/nodes/`.
- Web UI: `static/` and `templates/`.
- ComfyUI widgets: `web/comfyui/`; Vue source: `vue-widgets/`.
- Architecture details: `docs/architecture/overview.md`.

## Essential Commands

```bash
pytest
npm test
cd vue-widgets
npm run build
npm run typecheck
npm test
```

After adding UI strings to `locales/en.json`, run:

```bash
python scripts/sync_translation_keys.py
```

Place feature worktrees beside the main repository as `../ComfyUI-Lora-Manager-<feature>`. See `docs/development.md` for setup, standalone mode, coverage, test conventions, and worktree cleanup.

## Project-Specific Conventions

### Python

- Use `from __future__ import annotations` for forward references and provide type hints.
- Use absolute imports within `py/`: `from ..services import X`.
- Use `logging.getLogger(__name__)`; define custom exceptions in `py/services/errors.py`.
- Use `async def` for I/O and `@pytest.mark.asyncio` for async tests.
- Return `aiohttp.web.json_response` or `web.Response` from routes.
- Keep scanners responsible for discovery, services responsible for business logic, and handlers dependent on injected parameters.

### JavaScript, TypeScript, and Widgets

- Prefer vanilla JS for `web/comfyui/`; keep framework-based widgets in `vue-widgets/`.
- Vue Single File Components use `<script setup lang="ts">`.
- Widget styles belong in `web/comfyui/lm_styles.css`.
- Use `app.registerExtension()` and `node.addDOMWidget(...)` for ComfyUI widgets; shared utilities live in `web/comfyui/utils.js`.
- See `docs/dom_widget_dev_guide.md` and `docs/comfyui-dual-mode-widgets.md` before changing widget integration or dual-mode rendering.

## Data, Routing, and Path Safety

- `.civitai.info` files belong to third-party apps and are read-only. LoRA Manager owns `.metadata.json` sidecars; never write, modify, or delete `.civitai.info` files.
- Derive sidecar and preview paths through `py/utils/sidecar_paths.py`. Centralized sidecar storage relocates metadata and previews, so hand-built paths are invalid in that mode.
- Keep `settings.json.example` minimal: only `use_portable_settings`, `civitai_api_key`, and the core `loras`, `checkpoints`, `unet`, and `embeddings` folder paths. Other defaults belong in `DEFAULT_SETTINGS` in `py/services/settings_manager.py`.
- `folder_paths` contains primary model roots. `extra_folder_paths` is a ComfyUI-plugin-mode feature for paths visible only to LoRA Manager; do not conflate them.
- Business paths and operation routing retain the original paths under configured model roots. Use `os.path.realpath` only for scanner deduplication and the symlink cache. Paths passed to file mutation or containment checks must use `os.path.abspath`.
- Endpoints consumed by the `lm-civitai-extension` must also accept `GET` with query-string parameters, including state-changing operations.
- Use English for code comments.

## Localization

- `locales/en.json` uses 2-space indentation; other locale files use 4-space indentation. Preserve `ensure_ascii=False` and one trailing newline.
- Edit existing locale values in place and add keys with `scripts/sync_translation_keys.py`; do not serialize an entire locale file for a targeted change.
- Leave `[TODO: Translate]` placeholders after syncing. Translate only when the feature owner requests it; never add Hebrew or Arabic translations unless their maintainers provide them.
- Reworded English strings return to the translation queue. Read `docs/i18n-translation-guidelines.md` before translating anything.

## UI Verification

- Agents are expected to perform UI visual and interaction verification themselves using browser automation, screenshots, and DOM measurements when changes affect layout, density, controls, or visual behavior. Do not defer browser verification to the user by rule.
- Read `docs/testing/ui-verification.md` before browser, headless, or E2E verification.
- Sandbox live checks with `--settings-path <sandbox>/settings` and model folders under `/tmp`; never write real settings, model libraries, workflows, caches, or other user state.

## Documentation

- Setup and testing: `docs/development.md`.
- Architecture: `docs/architecture/overview.md`.
- UI verification: `docs/testing/ui-verification.md`.
- Translation: `docs/i18n-translation-guidelines.md`.
- README, Wiki, and in-app Help ownership rules: `docs/development.md`.
