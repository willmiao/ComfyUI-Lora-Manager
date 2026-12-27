# AGENTS.md

This file contains the persistent rules for coding assistants working in this repository. Read the task-specific documents listed below when their subject is relevant.

## Project Map

- Plugin entry: `__init__.py`; route registration: `py/lora_manager.py`.
- Services: `py/services/`; route handlers: `py/routes/handlers/`.
- Recipe system: `py/recipes/`; custom nodes: `py/nodes/`.
- Legacy Web UI: `static/js/` and `templates/`; new Studio Console SPA: `webui/src/` (Vue 3 + Vite), built into the git-tracked production bundle `static/webui/` and served on migrated page routes (opt in during Beta via the brand-menu New UI switch, which writes the `lm_ui_mode=next` cookie).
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

Studio Console SPA (`webui/`; note root `npm test` does not cover `webui/`):

```bash
cd webui
npm run test
npm run typecheck
npm run build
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

### Studio Console SPA (`webui/`)

- Production serves `static/webui/` (resolved via `static/webui/manifest.json`) when the `lm_ui_mode=next` cookie is set or `DEFAULT_UI_MODE` is `next`, **not** `webui/src/`. `static/webui/` is tracked in git and must match `webui/` sources at the tip pushed to `main` because nightly users pull `main` directly. During local development, commit only `webui/` source and test files; never mix `static/webui/` into a source commit and do not create intermediate artifact commits between source commits.
- After any change to `webui/**` build inputs (`webui/src/`, `webui/public/`, `webui/index.html`, `package*.json`, `vite.config.*`, `tsconfig*.json`), run `cd webui && npm run build` before browser verification **and before reporting the task as verified/done**. Local verification may leave `static/webui/` dirty; leave those generated changes uncommitted across iterations and let the push step rebuild and commit the bundle once. Locale JSON files in `locales/` are fetched at runtime and do not require a rebuild on their own.
- Verify in a real browser against the **rebuilt production bundle** (served by the backend with the `lm_ui_mode=next` cookie). jsdom unit tests and the Vite dev server (`npm run dev`) do not prove the production bundle works. Follow `docs/testing/ui-verification.md` for sandbox isolation rules.
- Before pushing, run `npm run webui:build-push` once from the repository root: it rebuilds from committed `HEAD` sources, creates a single trailing `chore(webui): rebuild static bundle` commit containing only `static/webui/` when the bundle changed (no empty commit otherwise), runs `--verify`, and then runs `git push` (so the branch needs an upstream; for a brand-new branch run `npm run webui:build-commit` then `git push -u origin <branch>`). Do not use `git push --no-verify`. CI workflow `.github/workflows/webui-build.yml` runs webui tests, typecheck, and `--verify` after push, and `webui:build-push` does not run Vitest itself — run `cd webui && npm run test` before pushing webui changes.
- Freshness/staging guards: `npm run check:webui-build` (`--verify`: clean temp build byte-compared against `static/webui/`) and `node scripts/check_webui_build.mjs --staged` (checks that staged files are purely source or purely artifacts). The pre-push hook (`.githooks/pre-push`, enabled locally via `core.hooksPath`) rejects dirty `webui`/`static/webui` paths, non-rebuild or mixed commits touching `static/webui/`, more than one artifact commit per pushed branch, an artifact commit that is not the pushed tip, and a `HEAD` bundle that does not match a clean build. Worktrees without the script/hook payload skip it cleanly.

  ```bash
  git config core.hooksPath .githooks
  ```

### UI Typography (Studio Console SPA)

- Use the semantic type utilities (`lm-t-*`) or shared type tokens from `webui/src/styles/main.css`; do not add arbitrary `text-[Npx]` sizes. `webui/tests/typography/typographyGuardrails.test.ts` caps the existing arbitrary-size count, and the budget may only decrease.
- Reading blocks inside the detail inspector (description, notes, prompt/negative) stay on the UI base size. Do not enlarge prose locally; build hierarchy with weight, color and spacing, and keep section headings on the same scale.
- Do not impose a prose `max-width` such as `65ch` inside a card or inspector panel; align the whole content column instead. Reserve prose measures for standalone long-form pages.
- Long-form CJK text uses the reading line-height tokens (`--lm-lh-read` / `--lm-lh-read-cjk`); compact controls keep their own density.
- Keep numeric value and unit pairs such as `128 GB` together with `.lm-num-unit`; use `tabular-nums` for numeric columns and monospace for hashes, versions, shortcuts and IDs.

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
- For `webui/` UI changes, run `cd webui && npm run build` first and verify the rebuilt `static/webui` bundle served with the `lm_ui_mode=next` cookie, not just jsdom tests or `npm run dev`.
- Read `docs/testing/ui-verification.md` before browser, headless, or E2E verification.
- Sandbox live checks with `--settings-path <sandbox>/settings` and model folders under `/tmp`; never write real settings, model libraries, workflows, caches, or other user state.

## Documentation

- Setup and testing: `docs/development.md`.
- Architecture: `docs/architecture/overview.md`.
- UI verification: `docs/testing/ui-verification.md`.
- Translation: `docs/i18n-translation-guidelines.md`.
- README, Wiki, and in-app Help ownership rules: `docs/development.md`.
