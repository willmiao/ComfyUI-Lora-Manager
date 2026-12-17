# UI Verification

Split the question before reaching for a browser: look-and-feel review and integration verification have different costs and require different evidence.

## Look and Feel

Alignment, density, spacing, and whether the UI reads well are the user's call. Ask them to look. Do not spin up a sandbox, standalone server, or browser automation to argue an aesthetic judgement. The full E2E ceremony is slow and token-heavy, and it cannot settle a subjective question.

## Integration Facts

Whether a ComfyUI extension surface actually takes effect may be checked headlessly once when reading the source cannot settle it. Examples include a function-typed setting rendering, a new token family resolving, a new hook firing, or a documented contract holding across several layers of Vue indirection.

Headless checks are allowed only under these rules:

- Keep checks read-only or fully reversible. Never write user state such as `settings.json`, userdata, workflows, model files, or caches. Any persistent change must be restored and called out.
- Prefer a static harness or sandboxed instance over the instance the user is currently running.
- Report what was verified and how separately from what was inferred from source. A passing check never stands in for an aesthetic judgement.

## Live Server Checks

If a cross-layer issue needs a live server, use the sandboxed helpers in `scripts/e2e/`: `start_server.py` and `wait_for_server.py`.

- Always launch with `--settings-path <sandbox>/settings` and sandboxed `folder_paths` under `/tmp`. The repository folder is the real plugin folder, and a `settings.json` there is read by the live instance. Never touch real config or real model libraries.
- Never kill a process you did not start. `start_server.py` tracks its own PIDs through a pidfile and refuses to touch unrelated processes on the port.
- Abort after about 30 minutes or three consecutive tool failures. Report `BLOCKED` with the observed state instead of retrying blindly. Clean up the sandbox and server afterward.
