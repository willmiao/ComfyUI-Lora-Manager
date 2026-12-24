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

## Live Server Checks

If a cross-layer issue needs a live server, use the sandboxed helpers in `scripts/e2e/`: `start_server.py` and `wait_for_server.py`.

- Always launch with `--settings-path <sandbox>/settings` and sandboxed `folder_paths` under `/tmp`. The repository folder is the real plugin folder, and a `settings.json` there is read by the live instance. Never touch real config or real model libraries.
- Never kill a process you did not start. `start_server.py` tracks its own PIDs through a pidfile and refuses to touch unrelated processes on the port.
- Abort after about 30 minutes or three consecutive tool failures. Report `BLOCKED` with the observed state instead of retrying blindly. Clean up the sandbox and server afterward.
