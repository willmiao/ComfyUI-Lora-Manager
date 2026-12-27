# Development and Testing

User documentation lives in the [project Wiki](https://github.com/willmiao/ComfyUI-Lora-Manager/wiki). This page covers local development and verification for contributors working with the source code.

## Worktrees

Place feature worktrees beside the main repository under `custom_nodes`, using `../ComfyUI-Lora-Manager-<feature>` (for example, `../ComfyUI-Lora-Manager-wildcards`). This keeps the worktree visible to ComfyUI for plugin integration testing instead of hiding it under the main repository's `.worktrees/` directory.

After the feature branch has been merged and the worktree is no longer needed, commit or discard any remaining work, then clean up from the main worktree:

```bash
git worktree remove ../ComfyUI-Lora-Manager-wildcards
git branch -d feature/wildcards-management
```

Use the actual worktree and branch names for other features. `git branch -d` intentionally refuses to delete an unmerged branch; do not replace it with `-D` unless the unmerged work is deliberately being discarded.

## Backend setup

Install runtime and development dependencies:

```bash
pip install -r requirements.txt
pip install -r requirements-dev.txt
```

Run the standalone server on port 8188:

```bash
python standalone.py --port 8188
```

Run all backend tests:

```bash
pytest
```

Run one file or test:

```bash
pytest tests/services/test_recipe_services.py
pytest tests/services/test_recipe_services.py::test_save_recipe_video_stores_workflow_in_recipe_json
```

Generate backend coverage reports:

```bash
COVERAGE_FILE=coverage/backend/.coverage pytest \
  --cov=py \
  --cov=standalone \
  --cov-report=term-missing \
  --cov-report=html:coverage/backend/html \
  --cov-report=xml:coverage/backend/coverage.xml \
  --cov-report=json:coverage/backend/coverage.json
```

HTML, XML, and JSON reports are written under `coverage/backend/`.

## Frontend setup

Install root and Vue widget dependencies:

```bash
npm install
cd vue-widgets
npm install
cd ..
```

Run all frontend tests or only one suite:

```bash
npm test
npm run test:js
npm run test:vue
```

Generate frontend coverage:

```bash
npm run test:coverage
```

## Vue widgets

From `vue-widgets/`:

```bash
npm run build
npm run typecheck
npm test
```

Use `npm run dev` for watch-mode builds during widget development. Production output is written to `web/comfyui/vue-widgets/`.

## New web UI (Studio Console SPA, `webui/`)

From `webui/`:

```bash
npm ci
npm run test        # Vitest suite for webui/
npm run typecheck   # vue-tsc --noEmit
npm run build       # vue-tsc --noEmit + vite build -> ../static/webui
npm run dev         # Vite dev server on port 5173 proxying to LM_BACKEND (default http://127.0.0.1:8188)
```

Production serves `static/webui/` using `static/webui/manifest.json` when the `lm_ui_mode=next` cookie selects the new UI (or `DEFAULT_UI_MODE` is `next`). `static/webui/` is **tracked in git** and must always match `webui` sources on `main` because nightly users pull `main` directly. Whenever you change `webui` build inputs (`webui/src/`, `webui/public/`, `webui/index.html`, `webui/package*.json`, `vite.config.*`, `tsconfig*.json`), commit the source and tests first, then create a separate artifact commit from the repository root:

```bash
git add webui/src webui/tests
git commit -m "fix(webui): ..."
npm run webui:build-commit   # rebuilds from HEAD, commits only static/webui, then verifies
git push
```

Local browser verification uses `npm run build` inside `webui/`, which may leave `static/webui/` dirty while iterating. Keep those generated files out of source commits; `webui:build-commit` always rebuilds from committed `HEAD` sources before staging `static/webui/` and commits `chore(webui): rebuild static bundle` only when the bundle changed. It refuses staged changes or uncommitted files outside `static/webui/`. `npm run webui:build-push` additionally runs `git push` after the verification passes. `locales/*.json` are loaded by the SPA at runtime over HTTP and do not affect build hashes.

Before committing or delivering a UI change, verify in a real browser against the rebuilt `static/webui` bundle (with the `lm_ui_mode=next` cookie), not only Vitest/jsdom or `npm run dev` (see `docs/testing/ui-verification.md`).

Artifact consistency checks (from repository root):

```bash
node scripts/check_webui_build.mjs --staged   # manual staged-input vs staged-artifact check
npm run check:webui-build                     # clean temp build + SHA-256 comparison vs static/webui
```

CI (`.github/workflows/webui-build.yml`) runs webui unit tests, typecheck, and `--verify` on pushes to `main`, `master`, and `feature/**` and on matching pull requests.

Optional local pre-push hook (versioned in `.githooks/pre-push`, opt-in only). It refuses pushes when `webui/` or `static/webui/` has uncommitted changes or when the committed `static/webui/` does not match a clean build of the committed sources. Source-only commits are allowed locally; run `npm run webui:build-commit` before pushing. Because git hooks paths live in `.git/config` by default and are **shared across worktrees**, prefer per-worktree configuration so branches without `.githooks/` cannot break pushes with exit 127:

```bash
git config extensions.worktreeConfig true
git config --worktree core.hooksPath .githooks
```

If you use `git config core.hooksPath .githooks` globally for the repo instead, make sure `.githooks/pre-push` exists in every active worktree. To disable for one worktree: `git config --worktree --unset core.hooksPath` (or `git config --unset core.hooksPath` for shared config).

## Test conventions

Backend configuration lives in `pytest.ini`, including `--import-mode=importlib` and `testpaths=tests`. Fixtures in `tests/conftest.py` mock ComfyUI dependencies; use `tmp_path_factory` for isolation. Relevant markers include `@pytest.mark.asyncio` and `@pytest.mark.no_settings_dir_isolation` for tests that need real settings paths.

Frontend tests use vitest and jsdom:

- Vanilla JS tests: `tests/frontend/**/*.test.js`, with setup in `tests/frontend/setup.js`.
- Vue widget tests: `vue-widgets/tests/**/*.test.ts`, using jsdom and `@vue/test-utils`.

For UI and browser verification, see `docs/testing/ui-verification.md`.

## Localization

After adding user-facing strings to `locales/en.json`, synchronize translation keys:

```bash
python scripts/sync_translation_keys.py
```

Keep the maintained JSON layout. New untranslated values in other locales are expected to remain `[TODO: Translate]` placeholders until the feature owner requests translations. Community-maintained locales (currently `he` and `ar`, see `docs/i18n-translation-guidelines.md`) never get a translation pass: their placeholders are stripped at load time and render as the embedded English.

## Windows-only bug reports

Most Windows reports are not about the OS. Classify the symptom before reaching for a machine:

| Symptom | Where it lives | How to reproduce off-Windows |
| --- | --- | --- |
| Path spelling (`\` vs `/`) | Data the backend hands the frontend | Feed the Windows spelling as a fixture. `os.path` is `ntpath` on Windows, so `ntpath.relpath` replays it on Linux |
| Path semantics (case folding, drive letters, UNC, `MAX_PATH`, symlink privilege) | Backend branches on `os.sep` / `os.name` | `ntpath` / `PureWindowsPath` in unit tests; the `windows-latest` pytest job in `backend-tests.yml` runs the suite for real |
| Subprocess, file locking, exit signals, console encoding | The real OS | A Windows box; `python standalone.py` is enough when ComfyUI itself is not involved |
| Browser or OS UI (Edge, file pickers, IME) | The browser, not the OS | Any browser |

Rules that keep the effort proportional:

- Do not add a Windows vitest job to catch separator bugs. jsdom is host-OS agnostic, so the suite behaves identically; encode the Windows data shape as a fixture instead.
- Do not treat WSL2 as Windows: `os.name == "posix"` there.
- `folder_paths.recursive_search()` spells model names through `os.path.relpath`, and nothing between it and `/object_info` normalizes the separator, so native loader combos carry backslashes on Windows by contract. `get_input_subfolders()` does normalize; model filename lists do not.

`scripts/e2e/windows_spelling/verify.mjs` is the worked example: it makes a Linux-hosted ComfyUI look like Windows by intercepting `/object_info` and the loader pool, then asserts subgraph boundary widget values against a real frontend. Run it against any instance that serves this plugin:

```bash
npm run test:e2e:windows-spelling
npm run test:e2e:windows-spelling -- --expect=broken   # assert the pre-fix behaviour
```

The fixtures encode the current subgraph serialization, so a frontend schema change shows up as "no subgraph host node in the loaded graph". The check is manual by design: it needs a live ComfyUI, so it stays out of CI.

## Documentation ownership

- `README.md` is the project landing page and quick-start summary.
- The Wiki is the canonical source for complete user guides, FAQs, and troubleshooting.
- In-app Help and contextual settings links point to those Wiki guides rather than duplicating them.
- `docs/` contains versioned technical references, node integration contracts, architecture notes, and development plans.

When moving or renaming a Wiki page, update README links, `templates/components/modals/help_modal.html`, contextual settings links, Wiki `Home.md`, and Wiki `_Sidebar.md` together.
