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
- jsdom unit tests (`npm run test`) validate logic and rendered DOM attributes, not the served asset bundle or browser-native behavior (e.g. OS `title` tooltips, CSS layout/overflow). Check both DOM facts and screenshots/geometry on the served bundle.
- Browser automation can use `playwright-core` (already in root `devDependencies`) or CDP against Chrome/Chromium.
- Guard commands:
  - `node scripts/check_webui_build.mjs --verify` (or `npm run check:webui-build`): builds current `webui/` into a temp directory and compares file set + SHA-256 of every file against `static/webui/`. Never leaves `static/webui` modified.
  - `node scripts/check_webui_build.mjs --staged`: checks that staged `webui/` build-input changes also stage `static/webui/` changes (used by `.githooks/pre-commit`).
  - CI workflow `.github/workflows/webui-build.yml` runs webui unit tests, typecheck, and `--verify`.

## Live Server Checks

If a cross-layer issue needs a live server, use the sandboxed helpers in `scripts/e2e/`: `start_server.py` and `wait_for_server.py`.

- Always launch with `--settings-path <sandbox>/settings` and sandboxed `folder_paths` under `/tmp`. The repository folder is the real plugin folder, and a `settings.json` there is read by the live instance. Never touch real config or real model libraries.
- Never kill a process you did not start. `start_server.py` tracks its own PIDs through a pidfile and refuses to touch unrelated processes on the port.
- Abort after about 30 minutes or three consecutive tool failures. Report `BLOCKED` with the observed state instead of retrying blindly. Clean up the sandbox and server afterward.
