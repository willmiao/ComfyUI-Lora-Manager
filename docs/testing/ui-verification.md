# UI Verification

Use browser verification directly for layout, control sizing, typography, interaction flows, and integration checks. Always isolate live checks from real user state.

## Visual and Interaction Checks

For changes affecting look-and-feel or interaction behavior (density, alignment, spacing, clipping, overflow, hit-target sizes, font sizes, drag-and-drop, popovers, editors), spin up a sandboxed instance and verify with browser automation, screenshots, and measured bounding boxes / computed styles. Iterate on issues you find before handing back. Subjective taste remains open for user feedback, but it is never a reason to skip browser verification.

## Integration Facts

Whether a ComfyUI extension surface actually takes effect may be checked headlessly once when reading the source cannot settle it. Examples include a function-typed setting rendering, a new token family resolving, a new hook firing, or a documented contract holding across several layers of Vue indirection.

Headless checks are allowed only under these rules:

- Keep checks read-only or fully reversible. Never write user state such as `settings.json`, userdata, workflows, model files, or caches. Any persistent change must be restored and called out.
- Prefer a static harness or sandboxed instance over the instance the user is currently running.
- Report what was verified and how (viewport, flow, screenshots, measured sizes) separately from what was inferred from source.

## New UI SPA (`webui/`)

The new web UI (`webui/src/`, Vue 3 + Vite) is served in production from the git-tracked build output `static/webui/`, resolved through `static/webui/manifest.json`, when the `lm_ui_mode=next` preference cookie selects it (or `DEFAULT_UI_MODE` is `next`). The backend reads `manifest.json` from disk per request and sends `Cache-Control: no-store` for the shell HTML, so a page refresh picks up a new build without restarting the backend (hard-refresh if an older shell page is open).

- **Two-stage iteration**:
  1. Rapid iteration: run `cd webui && npm run dev` (Vite on port 5173, proxying `/api`, `/locales`, `/loras_static`, etc. to `LM_BACKEND`, default `http://127.0.0.1:8188`). Fast HMR is fine while developing, but it does **not** update `static/webui`.
  2. Required before delivery/commit: run `cd webui && npm run build` (runs `vue-tsc --noEmit` + `vite build` into `static/webui`), then verify the **production bundle** in a browser at `<backend>/loras` with the `lm_ui_mode=next` cookie set (`Ctrl+Shift+R` / hard reload if in doubt). Confirm the loaded `ModelDetailSheet` (or other chunk) hash matches `static/webui/manifest.json` when a change appears not to apply.
  3. Commit and push source and tests only (never commit `static/webui/` locally). Local verification builds may leave `static/webui/` dirty; leave those generated files uncommitted and push with plain `git push`. Ubuntu CI (`publish-main-artifacts` in `.github/workflows/webui-build.yml`) rebuilds and commits `static/webui/` on `main` after a push to `main` or merge (see `docs/development.md`).
- **Keeping local builds and git status manageable**: if you run the SPA from local builds in `static/webui/`, add `static/webui/` to your local `.git/info/exclude` (never the tracked `.gitignore`, which would hide new chunk files from CI's `git add`) to hide untracked hash chunks and keep `git add -A` from staging them. Use `git status -- . ':(exclude)static/webui'` (or a `git st` alias) to view source changes without tracked bundle noise. Before pulling CI bundle commits, run `python scripts/sync_local_webui.py`: it resets `static/webui` (index, worktree, and untracked chunks only), runs `git pull --rebase --autostash`, and rebuilds `webui/` back into `static/webui/`. Pass `--no-pull` to reset and rebuild without pulling, or extra `git pull` args after `--`.
- jsdom unit tests (`npm run test`) validate logic and rendered DOM attributes, not the served asset bundle or browser-native behavior (e.g. OS `title` tooltips, CSS layout/overflow). Check both DOM facts and screenshots/geometry on the served bundle.
- Browser automation can use `playwright-core` (already in root `devDependencies`) or CDP against Chrome/Chromium.
- Guard commands:
  - `node scripts/check_webui_build.mjs --staged`: manual check that no `static/webui/` files are staged.
  - `node scripts/check_webui_build.mjs --verify` (or `npm run check:webui-build`): optional manual temp build byte-compared against `static/webui/` (never modifies `static/webui/`). Byte hashes differ between Windows and Linux builds, so it is only an exact check on the platform/build env that produced the bundle.
  - `.githooks/pre-push` blocks uncommitted `webui/` source changes and commits touching `static/webui/` (except artifact-only `chore(webui): rebuild static bundle` commits), but allows dirty local `static/webui/` output and does not run a local rebuild.
  - CI workflow `.github/workflows/webui-build.yml` runs webui unit tests, typecheck, and production build on branch/PR changes, and on `main` automatically builds and pushes the `chore(webui): rebuild static bundle` commit.

## Live Server Checks

If a cross-layer issue needs a live server, use the sandboxed helpers in `scripts/e2e/`: `start_server.py` and `wait_for_server.py`.

- Always launch with `--settings-path <sandbox>/settings` and sandboxed `folder_paths` under `/tmp`. The repository folder is the real plugin folder, and a `settings.json` there is read by the live instance. Never touch real config or real model libraries.
- Never kill a process you did not start. `start_server.py` tracks its own PIDs through a pidfile and refuses to touch unrelated processes on the port.
- Abort after about 30 minutes or three consecutive tool failures. Report `BLOCKED` with the observed state instead of retrying blindly. Clean up the sandbox and server afterward.

### New UI sandbox fast path

- Seed `<sandbox>/settings/settings.json` with `folder_paths` under `/tmp`, `"onboarding_completed": true` and `"initial_scan_completed": true`, then start a free port with `python scripts/e2e/start_server.py --port <port> --settings-path <sandbox>/settings --detach --wait --timeout 60`.
- Drive the browser with root `playwright-core` (see `scripts/e2e/windows_spelling/verify.mjs`); do not hand-roll a CDP client for a normal screenshot check.
- Set `lm_ui_mode=next` as a cookie for the server origin before navigating. Theme is client-side: write `localStorage.lora_manager_theme` (`light`/`dark`) and reload. Language is server-side: `POST /api/lm/settings` with `{"language":"zh-CN"}` (GET wraps the payload in `settings`), then reload.
- Open dialogs through their `data-testid` hooks (for example `header-support-trigger`, then wait on `support-dialog`); on narrow viewports open `mobile-nav-trigger` first.
- Cover only the matrix the change needs (primary locale + theme, plus one fallback if locale logic changed). Assert computed styles and `document.fonts` face status programmatically; open screenshots only where visual judgement is required.
- After cleanup (verify the pidfile command line before killing, delete the sandbox and its server log), ensure the final source has been built once with `cd webui && npm run build` for local verification; leave generated `static/webui/` uncommitted for CI to publish on `main`.

### Update dialog and recap check

`scripts/e2e/verify_update_dialog.mjs` covers the update dialog end to end against a running sandbox server: nightly up-to-date recent commits, the release update recap, and the nightly update recap. It mocks the update check and perform-update endpoints, so no real update is applied, but it writes `language` and `update_channel` to the target server's settings. Point it at a sandbox instance only.

```bash
# with a sandbox server already running on <port>
CHROME_PATH=/path/to/chrome node scripts/e2e/verify_update_dialog.mjs \
  --url http://127.0.0.1:<port> --locale zh-CN --screenshots <out-dir>
```

Use `--theme dark` for the dark palette, `--headed` to watch it run, or `npm run test:e2e:update-dialog -- --url http://127.0.0.1:<port>`. It requires `playwright-core` from the repo root and a Chrome/Chromium binary (or installed Chrome).

### Download wizard sandbox check

```bash
# Self-contained: creates a temporary sandbox settings/model dir, starts standalone.py, runs browser checks, and cleans up on exit.
npm run test:e2e:download-wizard -- --start-sandbox
node scripts/e2e/verify_download_wizard.mjs --start-sandbox --theme dark --screenshots <out-dir>
# Against an already running sandbox server:
npm run test:e2e:download-wizard -- --url http://127.0.0.1:<port>
```

Options (`scripts/e2e/verify_download_wizard.mjs`) are `--start-sandbox`, `--url`, `--python`, `--locale`, `--theme light|dark|both` (default: `both`), `--screenshots`, and `--headed` (or `CHROME_PATH`; falls back from Chrome channel to Edge). All CivitAI/HF/routing and download-execution POST endpoints (`/api/lm/download/civitai/versions/:id`, `/api/lm/model-source-files`, `/api/lm/download/routing`, `/api/lm/download-model`, `/api/lm/download-model-source`) are intercepted via Playwright `page.route`, so no real downloads happen.

Windows notes for hand-rolled runs:

- `scripts/e2e/start_server.py` uses POSIX-only assumptions (`/tmp` pidfiles, `lsof` / `netstat -tlnp` port lookup). For Windows one-off sandboxes, spawn the conda env's direct `python.exe` (not `conda.bat run`, which wraps the real server in a shell process) with `--settings-path <sandbox>/settings`, and pass an explicit PID to cleanup after verifying its command line.
- Write sandbox `settings.json` as UTF-8 **without BOM** (PowerShell 5.1 `Set-Content -Encoding UTF8` writes a BOM; Node `fs.writeFileSync` and Python `open(..., "w", encoding="utf-8")` do not).

### Fast iteration vs full runs for `webui/`

jsdom environment setup dominates full `npm test` (~40s). Iterate on affected component test files directly (~2–3s) and run full `npm test` before finishing/pushing:

```bash
cd webui
npx vitest run tests/download tests/features/downloadPlan.test.ts
# or only tests importing a changed module:
npx vitest related src/features/download/... --run
```
