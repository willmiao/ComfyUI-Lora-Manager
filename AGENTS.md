# AGENTS.md

This file contains the persistent rules for coding assistants working in this repository. Read the task-specific documents listed below when their subject is relevant.

## Project Map

- Plugin entry: `__init__.py`; route registration: `py/lora_manager.py`.
- Services: `py/services/`; route handlers: `py/routes/handlers/`.
- Recipe system: `py/recipes/`; custom nodes: `py/nodes/`.
- Legacy Web UI: `static/js/` and `templates/`; New UI SPA: `webui/src/` (Vue 3 + Vite), built into the git-tracked production bundle `static/webui/` and served on migrated page routes (opt in during Beta via the New UI switch in the brand menu or either shell's Settings, which writes the `lm_ui_mode` cookie).
- ComfyUI widgets: `web/comfyui/`; Vue source: `vue-widgets/`.
- Architecture details: `docs/architecture/overview.md`.

"Studio Console" was an early design codename and is not the UI's product name. Use **New UI** while both UIs coexist and **LoRA Manager UI** after the Classic UI is retired.

## Essential Commands

```bash
pytest
npm test
cd vue-widgets
npm run build
npm run typecheck
npm test
```

New UI SPA (`webui/`; note root `npm test` does not cover `webui/`):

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

### Git History Searches

- This checkout is a blobless partial clone (`[blob:none]`). History-wide pickaxe searches (`git log -S`, `git log -G`) lazy-fetch blobs and can stall for minutes; do not run them for routine context. Use `git log --oneline -n 20`, path-limited history, or the GitHub API instead.

### Migrations, Backfills, and Startup Work

- Never add a library-wide migration, backfill, or repair that runs automatically on startup when its cost scales with the library (reading or rewriting per-model metadata, scanning example folders, moving/deleting files, or per-row database writes). Prefer lazy binding when a model is next edited, refreshed, or downloaded.
- If a bulk migration is unavoidable, it must be explicitly user-triggered with its scope and cost disclosed, or strictly bounded, low-priority, resumable, and observable. It must never silently saturate startup I/O or block normal use.
- Validate migration cost on a large library and a simulated slow/network filesystem before shipping. Advance a version marker only after successful application; failed writes must not be silently marked complete.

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

### New UI SPA (`webui/`)

- **Before any visible UI or copy change, read [docs/webui-rewrite/design-principles.md](docs/webui-rewrite/design-principles.md).** Iron law 1 is a hard gate: no persistent explanatory or teaching copy; visible text is only a label, placeholder, tooltip, or a real error/blocked reason. If deleting the sentence still lets the user finish the task, delete it; if it only helps occasionally, put it in a tooltip.
- Production serves `static/webui/` (resolved via `static/webui/manifest.json`) when the `lm_ui_mode=next` cookie is set or `DEFAULT_UI_MODE` is `next`, **not** `webui/src/`. `static/webui/` is tracked in git and its tip on `main` must match `webui/` sources because nightly users pull `main` directly. **Ubuntu CI owns `static/webui/` commits on `main`**: commit only `webui/` source and test files locally (plus tests/docs/locales as appropriate), and never commit `static/webui/` in local feature or PR commits. Vite/rolldown JS chunk hashes differ between Windows and Linux builds, so locally built bundles must not be pushed as the canonical bundle.
- `?ui=next` or `?ui=legacy` on a migrated page route is a one-shot switch: the backend sets `lm_ui_mode` and 302-redirects to the clean URL without `ui`. Other `ui` values are ignored.
- After any change to `webui/**` build inputs (`webui/src/`, `webui/public/`, `webui/index.html`, `package*.json`, `vite.config.*`, `tsconfig*.json`), run `cd webui && npm run build` before browser verification **and before reporting the task as verified/done**. Local verification leaves `static/webui/` dirty; leave those generated files uncommitted across iterations and leave them unstaged/uncommitted when pushing. Locale JSON files in `locales/` are fetched at runtime and do not require a rebuild on their own.
- Verify in a real browser against the **rebuilt production bundle** (served by the backend with the `lm_ui_mode=next` cookie). jsdom unit tests and the Vite dev server (`npm run dev`) do not prove the production bundle works. Follow `docs/testing/ui-verification.md` for sandbox isolation rules.
- Pushing: run `cd webui && npm run test` before pushing, then `git push` (or `git push -u origin <branch>` for a brand-new branch). Do not use `git push --no-verify`. CI workflow `.github/workflows/webui-build.yml` runs webui unit tests, typecheck, and a production build on matching pushes and pull requests (PR branches stay source-only, so PR diffs never contain minified bundles). When a push to `main` completes (or on manual `workflow_dispatch` on `main`), its `publish-main-artifacts` job rebuilds `static/webui` on Ubuntu with Node 22 and, if changed, commits and pushes a single `chore(webui): rebuild static bundle` commit containing only `static/webui/`. Because CI pushes with `GITHUB_TOKEN`, that bundle commit does not re-trigger workflows. After pushing to `main` (or merging a PR into `main`), run `git pull --rebase` on the next update so local `main` picks up the CI bundle commit before pushing again; `main` tip has the fresh bundle within minutes of a merge.
- Syncing with dirty local builds: local builds belong in `static/webui` for live use, so pull conflicts from CI bundle commits are avoided with `python scripts/sync_local_webui.py` (resets only `static/webui`, runs `git pull --rebase --autostash`, then rebuilds `webui/`). For cleaner local `git status`, add `static/webui/` to `.git/info/exclude` (never tracked `.gitignore`) and use `git status -- . ':(exclude)static/webui'`. Do not use `skip-worktree` or `assume-unchanged` on `static/webui`; they make pulls fail when CI updates bundles.
- Guards: `node scripts/check_webui_build.mjs --staged` rejects staged `static/webui/` files; `npm run check:webui-build` (`--verify`) remains an optional local temp-build byte check (only byte-exact on the platform/build env that produced `static/webui/`). The pre-push hook (`.githooks/pre-push`, enabled locally via `core.hooksPath`) is pure shell and fast: it rejects uncommitted changes under `webui/` and any non-standard or mixed commit touching `static/webui/`, but **allows dirty `static/webui/` from local verification builds** and never runs a local rebuild. Worktrees without the hook payload skip it cleanly.

  ```bash
  git config core.hooksPath .githooks
  ```

### UI Typography (New UI SPA)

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
- The folder tree is unified across all model roots and is root-agnostic. Resolve a move to `<root>/<relative folder>`, where the root is the explicitly selected root in dialogs and each model's own source root otherwise (matching auto-organize). Create missing destination folders during the move; never fail just because the folder is absent and never redirect to another root. Mixed-root bulk moves keep each model under its own root.
- Business paths and operation routing retain the original paths under configured model roots. Use `os.path.realpath` only for scanner deduplication and the symlink cache. Paths passed to file mutation or containment checks must use `os.path.abspath`.
- Endpoints consumed by the `lm-civitai-extension` must also accept `GET` with query-string parameters, including state-changing operations.
- Use English for code comments.

## Localization

- `locales/en.json` uses 2-space indentation; other locale files use 4-space indentation. Preserve `ensure_ascii=False` and one trailing newline.
- Edit existing locale values in place and add keys with `scripts/sync_translation_keys.py`; do not serialize an entire locale file for a targeted change.
- Leave `[TODO: Translate]` placeholders after syncing. Translate only when the feature owner requests it; never add Hebrew or Arabic translations unless their maintainers provide them.
- Default translation scope is the keys added or reworded by the current change, in the 8 maintained locales. A full pending-backlog pass requires an explicit request; run `python scripts/i18n_pending_report.py` first to check the scope.
- Reworded English strings return to the translation queue. Read `docs/i18n-translation-guidelines.md` (rules and workflow) and `docs/i18n-terminology.md` (per-language terms) before translating anything. Dated pass notes live in `docs/i18n-translation-history.md` and are not updated per pass.

## UI Verification

- Agents are expected to perform UI visual and interaction verification themselves using browser automation, screenshots, and DOM measurements when changes affect layout, density, controls, or visual behavior. Do not defer browser verification to the user by rule.
- For `webui/` UI changes, run `cd webui && npm run build` first and verify the rebuilt `static/webui` bundle served with the `lm_ui_mode=next` cookie, not just jsdom tests or `npm run dev`.
- Read `docs/testing/ui-verification.md` before browser, headless, or E2E verification.
- Sandbox live checks with `--settings-path <sandbox>/settings` and model folders under `/tmp`; never write real settings, model libraries, workflows, caches, or other user state.
- Update dialog and post-update recap flows have a reusable browser check: `node scripts/e2e/verify_update_dialog.mjs --url <sandbox>` (see `docs/testing/ui-verification.md`).

## Documentation

- Setup and testing: `docs/development.md`.
- Architecture: `docs/architecture/overview.md`.
- UI verification: `docs/testing/ui-verification.md`.
- Translation: `docs/i18n-translation-guidelines.md`.
- Translation terminology: `docs/i18n-terminology.md`.
- Translation history (archive, not updated per pass): `docs/i18n-translation-history.md`.
- README, Wiki, and in-app Help ownership rules: `docs/development.md`.
