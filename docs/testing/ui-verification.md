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

## Studio Console SPA (`webui/`)

The new web UI (`webui/src/`, Vue 3 + Vite) is served in production from the git-tracked build output `static/webui/`, resolved through `static/webui/manifest.json`, when the `lm_ui_mode=next` preference cookie selects it (or `DEFAULT_UI_MODE` is `next`). The backend reads `manifest.json` from disk per request and sends `Cache-Control: no-store` for the shell HTML, so a page refresh picks up a new build without restarting the backend (hard-refresh if an older shell page is open).

- **Two-stage iteration**:
  1. Rapid iteration: run `cd webui && npm run dev` (Vite on port 5173, proxying `/api`, `/locales`, `/loras_static`, etc. to `LM_BACKEND`, default `http://127.0.0.1:8188`). Fast HMR is fine while developing, but it does **not** update `static/webui`.
  2. Required before delivery/commit: run `cd webui && npm run build` (runs `vue-tsc --noEmit` + `vite build` into `static/webui`), then verify the **production bundle** in a browser at `<backend>/loras` with the `lm_ui_mode=next` cookie set (`Ctrl+Shift+R` / hard reload if in doubt). Confirm the loaded `ModelDetailSheet` (or other chunk) hash matches `static/webui/manifest.json` when a change appears not to apply.
  3. Commit source and tests first (never mix `static/webui/` into them), keep local iteration commits code-only, and before pushing run `npm run webui:build-push` once from the repository root to rebuild from `HEAD`, create a single trailing `chore(webui): rebuild static bundle` commit when needed, and push (see `docs/development.md`). Local verification builds may leave `static/webui/` dirty until that step.
- jsdom unit tests (`npm run test`) validate logic and rendered DOM attributes, not the served asset bundle or browser-native behavior (e.g. OS `title` tooltips, CSS layout/overflow). Check both DOM facts and screenshots/geometry on the served bundle.
- Browser automation can use `playwright-core` (already in root `devDependencies`) or CDP against Chrome/Chromium.
- Guard commands:
  - `node scripts/check_webui_build.mjs --verify` (or `npm run check:webui-build`): builds current `webui/` into a temp directory and compares file set + SHA-256 of every file against `static/webui/`. Never leaves `static/webui` modified.
  - `node scripts/check_webui_build.mjs --staged`: manual check that staged paths are purely source-only or purely artifacts.
  - `npm run webui:build-commit`: rebuilds from committed `HEAD` sources, commits only `static/webui/` when it changed, then runs `--verify`; `npm run webui:build-push` also pushes. `.githooks/pre-push` blocks dirty webui paths, source commits touching `static/webui/`, multiple or non-tip artifact commits per pushed branch, and stale `HEAD` bundles.
  - CI workflow `.github/workflows/webui-build.yml` runs webui unit tests, typecheck, and `--verify`.

## Live Server Checks

If a cross-layer issue needs a live server, use the sandboxed helpers in `scripts/e2e/`: `start_server.py` and `wait_for_server.py`.

- Always launch with `--settings-path <sandbox>/settings` and sandboxed `folder_paths` under `/tmp`. The repository folder is the real plugin folder, and a `settings.json` there is read by the live instance. Never touch real config or real model libraries.
- Never kill a process you did not start. `start_server.py` tracks its own PIDs through a pidfile and refuses to touch unrelated processes on the port.
- Abort after about 30 minutes or three consecutive tool failures. Report `BLOCKED` with the observed state instead of retrying blindly. Clean up the sandbox and server afterward.

### Studio Console sandbox fast path

- Seed `<sandbox>/settings/settings.json` with `folder_paths` under `/tmp`, `"onboarding_completed": true` and `"initial_scan_completed": true`, then start a free port with `python scripts/e2e/start_server.py --port <port> --settings-path <sandbox>/settings --detach --wait --timeout 60`.
- Drive the browser with root `playwright-core` (see `scripts/e2e/windows_spelling/verify.mjs`); do not hand-roll a CDP client for a normal screenshot check.
- Set `lm_ui_mode=next` as a cookie for the server origin before navigating. Theme is client-side: write `localStorage.lora_manager_theme` (`light`/`dark`) and reload. Language is server-side: `POST /api/lm/settings` with `{"language":"zh-CN"}` (GET wraps the payload in `settings`), then reload.
- Open dialogs through their `data-testid` hooks (for example `header-support-trigger`, then wait on `support-dialog`); on narrow viewports open `mobile-nav-trigger` first.
- Cover only the matrix the change needs (primary locale + theme, plus one fallback if locale logic changed). Assert computed styles and `document.fonts` face status programmatically; open screenshots only where visual judgement is required.
- After cleanup (verify the pidfile command line before killing, delete the sandbox and its server log), run `node scripts/check_webui_build.mjs --verify` once after the final source edit.
