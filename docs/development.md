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

## Git history searches

This checkout is a blobless partial clone (`[blob:none]`). History-wide pickaxe searches (`git log -S`, `git log -G`) lazy-fetch blobs on demand and can stall for minutes; do not use them for routine context. Use `git log --oneline -n 20`, path-limited history, or the GitHub API instead.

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

## New web UI (`webui/` SPA)

"Studio Console" was an early design codename, not the UI's product name. Use
**New UI** while both UIs coexist and **LoRA Manager UI** after the Classic UI
is retired.

From `webui/`:

```bash
npm ci
npm run test        # Vitest suite for webui/
npm run typecheck   # vue-tsc --noEmit
npm run build       # vue-tsc --noEmit + vite build -> ../static/webui
npm run dev         # Vite dev server on port 5173 proxying to LM_BACKEND (default http://127.0.0.1:8188)
```

Production serves `static/webui/` using `static/webui/manifest.json` when the `lm_ui_mode=next` cookie selects the new UI (or `DEFAULT_UI_MODE` is `next`). Opening a migrated page with `?ui=next` or `?ui=legacy` switches that cookie and redirects to the clean URL (useful as a manual escape link back to Classic). `static/webui/` is **tracked in git** and its tip on `main` must match `webui` sources because nightly users pull `main` directly. **Ubuntu CI builds and commits `static/webui/` on `main` automatically**; local commits stay source-only:

```bash
git add webui/src webui/tests
git commit -m "fix(webui): ..."
cd webui && npm run test      # CI also runs tests, typecheck and a production build on Ubuntu
git push -u origin <branch>   # or plain git push on an existing branch
```

Local browser verification uses `npm run build` inside `webui/`, which leaves `static/webui/` dirty while iterating. Leave those generated files uncommitted (or restore them after verification); never commit `static/webui/` from a Windows local build. Vite/rolldown JS chunk hashes differ between Windows and Linux builds, so cross-platform byte-comparison of committed local bundles fails spuriously.

After a push to `main` (direct push, merged PR, or manual `workflow_dispatch` on `main`), workflow `.github/workflows/webui-build.yml` runs `test` (unit tests, typecheck, production build) on Ubuntu with Node 22 and then runs `publish-main-artifacts`. The publish job rebuilds from the latest `origin/main` tip and, only if `static/webui/` changed, commits and pushes a single `chore(webui): rebuild static bundle` commit containing only `static/webui/` to `main`. It uses `GITHUB_TOKEN` (`permissions: contents: write` scoped to that job only; PR/fork jobs get read-only `contents: read`), so bot pushes do not recursively trigger workflows, and `main` has job-level concurrency plus a 3-attempt rebuild/retry loop to handle concurrent merges. `main` tip therefore carries ready-to-use built assets within minutes of a merge (between merge and bot commit there is a short window where `static/webui` on `main` lags the source). The updater already filters `chore(webui): rebuild static bundle` out of nightly changelogs. After pushing or merging into `main`, run `git pull --rebase` before your next push to `main` to avoid non-fast-forward rejections. `locales/*.json` are loaded by the SPA at runtime over HTTP and do not affect bundle hashes (a locale-only change produces an empty build diff and no artifact commit).

Before committing or delivering a UI change, verify in a real browser against the rebuilt `static/webui` bundle (with the `lm_ui_mode=next` cookie), not only Vitest/jsdom or `npm run dev` (see `docs/testing/ui-verification.md`).

Artifact consistency checks (from repository root):

```bash
node scripts/check_webui_build.mjs --staged   # fails if any static/webui/ files are staged
npm run check:webui-build                     # optional local temp build + SHA-256 diff (byte-exact only for bundles built on this platform)
```

CI (`.github/workflows/webui-build.yml`) runs webui unit tests, typecheck, and `npm run build:only` on pushes to `main`, `master`, and `feature/**` and on matching pull requests. It never requires PR branches to contain updated `static/webui/` files.

Local pre-push hook (versioned in `.githooks/pre-push`). It is pure POSIX shell (no Node invocation, no local rebuild). It refuses pushes when `webui/` has uncommitted changes, or when a pushed non-merge commit touches `static/webui/` unless it is an artifact-only commit titled exactly `chore(webui): rebuild static bundle` (so CI bundle commits pulled/rebased locally are relayed without friction). Uncommitted local `static/webui/` changes from browser verification are allowed and ignored. Because `core.hooksPath` lives in local `.git/config` and is not committed, set it once per clone; relative `.githooks` resolves inside each worktree, and the hook exits cleanly where `scripts/check_webui_build.mjs` is absent:

```bash
git config core.hooksPath .githooks
```

Worktrees whose checked-out branch predates the new `.githooks/pre-push` payload do not have this hook. Do not bypass it with `git push --no-verify`. It intentionally does not run Vitest; run `cd webui && npm run test` before pushing webui changes.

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

Translation scope defaults to the keys added or reworded by the current change in the 8 maintained locales. A full pending-backlog pass needs an explicit request; check the scope first with:

```bash
python scripts/i18n_pending_report.py
python scripts/i18n_pending_report.py --locale zh-CN
```

Rules and workflow: `docs/i18n-translation-guidelines.md`; per-language terminology: `docs/i18n-terminology.md`; archived pass notes: `docs/i18n-translation-history.md` (not updated per pass).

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
