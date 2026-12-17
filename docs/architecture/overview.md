# Architecture Overview

ComfyUI LoRA Manager combines a Python backend with browser-based widgets. It provides model organization, downloading from CivitAI/CivArchive, recipe management, and one-click workflow integration.

## Dual Mode Operation

The system runs in two modes:

- **ComfyUI plugin mode**: Integrates with ComfyUI's PromptServer and uses `folder_paths` for model discovery.
- **Standalone mode**: `standalone.py` mocks ComfyUI dependencies and reads paths from `settings.json`.
- Detection: `os.environ.get("LORA_MANAGER_STANDALONE", "0") == "1"`.

## Backend Entry Points

- `__init__.py` — ComfyUI plugin entry: registers nodes via `NODE_CLASS_MAPPINGS`, sets `WEB_DIRECTORY`, and calls `LoraManager.add_routes()`.
- `standalone.py` — Standalone server: mocks `folder_paths` and node modules, then starts the aiohttp server.
- `py/lora_manager.py` — Main `LoraManager` class that registers all HTTP routes.

## Service Layer

- `ServiceRegistry` singleton for DI; services use `get_instance()` classmethods.
- `BaseModelService` abstract base → `LoraService`, `CheckpointService`, `EmbeddingService`.
- `ModelScanner` base → `LoraScanner`, `CheckpointScanner`, `EmbeddingScanner` for file discovery with hash-based deduplication.
- `PersistentModelCache` (SQLite) for metadata persistence.
- `MetadataSyncService` for background sync from CivitAI/CivArchive APIs.
- `SettingsManager` for settings with schema migration support.
- `WebSocketManager` for real-time progress broadcasting.
- `ModelServiceFactory` creates the right service for each model type.
- Use cases in `py/services/use_cases/` orchestrate complex business logic such as auto-organize, bulk refresh, and downloads.
- Scanners handle discovery; services handle business logic.
- Handlers in `py/routes/handlers/` are pure functions with dependencies passed as parameters.

## Model Types and Routes

- API endpoints follow `/loras/*`, `/checkpoints/*`, `/embeddings/*`, and `/other/*` patterns.
- Route registrars organize endpoints by domain: `ModelRouteRegistrar`, `RecipeRouteRegistrar`, and others.
- Request handlers in `py/routes/handlers/` implement route logic.
- All routes use aiohttp and return `web.json_response` or `web.Response`.
- Endpoints consumed by the companion browser extension (`lm-civitai-extension`) must also accept `GET` with query-string params. The extension is GET-only by convention, even for state-changing operations such as `GET /api/lm/recipe/{recipe_id}/reimport`.

## Recipe System

- Base: `py/recipes/base.py`.
- Enrichment: `RecipeEnrichmentService` in `py/recipes/enrichment.py`.
- Parsers: `py/recipes/parsers/` for PNG metadata, JSON, and workflow formats.

## Custom Nodes

- Nodes live in `py/nodes/` and are registered in `__init__.py`.
- Each node class has a `NAME` class attribute used as its key in `NODE_CLASS_MAPPINGS`.
- Nodes follow the standard ComfyUI pattern: `INPUT_TYPES()` classmethod, `RETURN_TYPES`, and `FUNCTION`.

## Configuration

- `py/config.py` manages folder paths for models and handles symlink mappings.
- Paths auto-save to `settings.json` in ComfyUI mode.
- `settings.json.example` is intentionally minimal; all other defaults live in `DEFAULT_SETTINGS` in `py/services/settings_manager.py`.
- `folder_paths` contains primary model roots. In ComfyUI plugin mode these come from the ComfyUI host; in standalone mode they are the only source of model library paths and are edited by hand in `settings.json`.
- `extra_folder_paths` is a ComfyUI-plugin-mode feature for paths visible only to LoRA Manager. It lets users keep ComfyUI's own library small while LoRA Manager handles a larger library.

## Frontend UI

### LoRA Manager Web UI

- Locations: `static/` for JS/CSS and `templates/` for HTML.
- Technology: Vanilla JS and CSS, served by ComfyUI in plugin mode or `standalone.py` in standalone mode.
- Tests: `tests/frontend/**/*.test.js` with vitest and jsdom.

### ComfyUI Custom Node Widgets

- Locations: `web/comfyui/` for vanilla JS and `vue-widgets/` for Vue.
- Primary styles: `web/comfyui/lm_styles.css`.
- Vue widgets use Vue 3, TypeScript, PrimeVue, and vue-i18n. Examples include `LoraPoolWidget`, `LoraRandomizerWidget`, `LoraCyclerWidget`, and `AutocompleteTextWidget`.
- Vue builds to `web/comfyui/vue-widgets/`; ComfyUI startup auto-builds it through `py/vue_widget_builder.py`, and `vue-tsc` performs type checking.
- Widget registration uses `app.registerExtension()` and `getCustomWidgets` hooks; `node.addDOMWidget(...)` embeds HTML in LiteGraph nodes.
- See `docs/dom_widget_dev_guide.md` for the DOMWidget development guide.

## Key Integration Points

- **Settings:** Stored in the user config directory through `platformdirs`, or in portable mode with `"use_portable_settings": true`.
- **CivitAI/CivArchive:** API clients handle metadata sync and model downloads; the CivitAI API key is stored in settings.
- **Symlinks:** Configuration scans symlinks to map virtual to physical paths; fingerprinting prevents redundant rescans.
- **WebSocket:** Broadcasts real-time progress for downloads, scans, and metadata sync.
- **Model scanning flow:** Walk folders → compute hashes → deduplicate → extract safetensors metadata → cache in SQLite → background CivitAI sync → WebSocket broadcast.
