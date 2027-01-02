#!/usr/bin/env node
/**
 * Reusable browser check for the New UI download wizard (Review & Version step).
 *
 * Covers:
 * - Fixed 3-step flow (URL -> Review & Version -> Destination; no separate Files step)
 * - Row-body click and checkbox share multi-select semantics (including 0 selected)
 * - Inline per-version file panels, routing-group lock, empty-file guard, per-version
 *   custom file fan-out into mocked download POST bodies
 * - Rapid version toggles without dropped clicks or long tasks
 * - External (Hugging Face) repo files selectable inline on Review
 *
 * All Civitai / Hugging Face / routing / download-execution endpoints are intercepted
 * in the browser with page.route, so NO real external downloads are performed.
 *
 * Usage (self-contained isolated sandbox, recommended):
 *   node scripts/e2e/verify_download_wizard.mjs --start-sandbox --screenshots C:/tmp/dl-wizard
 *   npm run test:e2e:download-wizard -- --start-sandbox
 *
 * Usage (against an already running sandbox server):
 *   node scripts/e2e/verify_download_wizard.mjs --url http://127.0.0.1:18432 --theme dark
 *
 * Options:
 *   --start-sandbox     launch a temporary standalone.py with sandbox settings/model dirs
 *                       (auto-cleaned on exit; does not touch real user settings or libraries)
 *   --url URL           target origin when not using --start-sandbox
 *                       (default: $LM_E2E_URL or $COMFY_URL; if omitted, a sandbox is started)
 *   --python PATH       Python interpreter for --start-sandbox (defaults to conda env `comfy`
 *                       python if found, then `python` / `python3`)
 *   --locale CODE       UI locale emulated in browser responses (default: en; server settings
 *                       are not modified)
 *   --theme light|dark|both  theme(s) to verify (default: both)
 *   --screenshots DIR   directory to save screenshots to
 *   --headed            show the browser window
 *   --help              show this help
 *
 * Requires `playwright-core` (repo root npm install) and a Chrome/Chromium/Edge binary
 * (`CHROME_PATH` env var, installed Chrome channel, or installed Edge channel).
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { chromium } from "playwright-core";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function usage() {
  console.log(
    [
      "Usage: node scripts/e2e/verify_download_wizard.mjs [options]",
      "",
      "Options:",
      "  --start-sandbox     start a temporary isolated standalone.py sandbox (recommended)",
      "  --url URL           target origin when not starting a sandbox (default: sandbox if omitted)",
      "  --python PATH       python executable for --start-sandbox",
      "  --locale CODE       UI locale emulated via browser responses (default: en)",
      "  --theme light|dark|both  theme(s) to run (default: both)",
      "  --screenshots DIR   save screenshots to DIR",
      "  --headed            show browser window",
      "  --help              show this help",
    ].join("\n"),
  );
}

function fail(message) {
  console.error("ERROR: " + message);
  process.exit(2);
}

function parseArgs(argv) {
  const opts = {
    startSandbox: false,
    url: process.env.LM_E2E_URL || process.env.COMFY_URL || "",
    python: process.env.PYTHON || "",
    locale: "en",
    theme: "both",
    screenshots: null,
    headed: process.env.HEADED === "1",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else if (arg === "--start-sandbox") {
      opts.startSandbox = true;
    } else if (arg === "--url") {
      opts.url = argv[++i];
    } else if (arg === "--python") {
      opts.python = argv[++i];
    } else if (arg === "--locale") {
      opts.locale = argv[++i];
    } else if (arg === "--theme") {
      opts.theme = argv[ i + 1];
      i += 1;
    } else if (arg === "--screenshots") {
      opts.screenshots = resolve(argv[++i]);
    } else if (arg === "--headed") {
      opts.headed = true;
    } else {
      fail(`Unknown option: ${arg}`);
    }
  }
  if (!["light", "dark", "both"].includes(opts.theme)) fail(`Invalid --theme: ${opts.theme}`);
  if (!opts.url) opts.startSandbox = true;
  if (opts.url) opts.url = opts.url.replace(/\/+$/, "");
  if (opts.url && !/^https?:\/\//i.test(opts.url)) fail(`Invalid --url: ${opts.url}`);
  return opts;
}

function assert(condition, message) {
  if (!condition) throw new Error("ASSERT FAILED: " + message);
  console.log("  ok  " + message);
}

function getPath(data, path) {
  let value = data;
  for (const part of path.split(".")) {
    if (value === null || typeof value !== "object" || !(part in value)) return undefined;
    value = value[part];
  }
  return value;
}

const enMessages = JSON.parse(readFileSync(join(ROOT, "locales", "en.json"), "utf8"));
function makeTranslator(localeCode) {
  let localeMessages = enMessages;
  try {
    localeMessages = JSON.parse(readFileSync(join(ROOT, "locales", `${localeCode}.json`), "utf8"));
  } catch {
    localeMessages = enMessages;
  }
  return (key, params = {}) => {
    const local = getPath(localeMessages, key);
    const english = getPath(enMessages, key);
    let text = typeof local === "string" && !local.startsWith("[TODO: Translate] ") ? local : english;
    if (typeof text !== "string") text = key;
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
    }
    return text;
  };
}

function findPython(opts) {
  if (opts.python) return opts.python;
  const home = homedir();
  const candidates = process.platform === "win32"
    ? [
        join(home, "miniconda3", "envs", "comfy", "python.exe"),
        join(home, "anaconda3", "envs", "comfy", "python.exe"),
      ]
    : [
        join(home, "miniconda3", "envs", "comfy", "bin", "python"),
        "/opt/conda/envs/comfy/bin/python",
      ];
  const found = candidates.find((p) => existsSync(p));
  if (found) return found;
  return process.platform === "win32" ? "python" : "python3";
}

function pickFreePort() {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer();
    server.once("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolvePromise(port));
    });
  });
}

async function startSandbox(opts) {
  const port = await pickFreePort();
  const sandboxDir = mkdtempSync(join(tmpdir(), "lm-dl-wizard-e2e-"));
  const settingsDir = join(sandboxDir, "settings");
  const lorasDir = join(sandboxDir, "models", "loras");
  mkdirSync(settingsDir, { recursive: true });
  mkdirSync(lorasDir, { recursive: true });
  const settings = {
    use_portable_settings: false,
    folder_paths: {
      loras: [lorasDir.replace(/\\/g, "/")],
      checkpoints: [lorasDir.replace(/loras$/, "checkpoints").replace(/\\/g, "/")],
      embeddings: [lorasDir.replace(/loras$/, "embeddings").replace(/\\/g, "/")],
    },
    extra_folder_paths: {},
    onboarding_completed: true,
    initial_scan_completed: true,
    language: "en",
  };
  writeFileSync(join(settingsDir, "settings.json"), JSON.stringify(settings, null, 2) + "\n", "utf8");

  const pyExe = findPython(opts);
  console.log(`Starting sandbox standalone.py (python=${pyExe}, port=${port})...`);
  const child = spawn(
    pyExe,
    ["standalone.py", "--host", "127.0.0.1", "--port", String(port), "--settings-path", settingsDir, "--log-level", "WARNING"],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  let logTail = "";
  const appendLog = (chunk) => {
    logTail = (logTail + chunk.toString("utf8")).slice(-12000);
  };
  child.stdout?.on("data", appendLog);
  child.stderr?.on("data", appendLog);

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(base + "/api/health", { signal: AbortSignal.timeout(2000) });
      if (res.ok || res.status === 404) {
        const settingsRes = await fetch(base + "/api/lm/settings", { signal: AbortSignal.timeout(2000) });
        if (settingsRes.ok) {
          ready = true;
          break;
        }
      }
    } catch {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!ready) {
    child.kill();
    throw new Error(`Sandbox server failed to become ready on ${base}\n${logTail.slice(-2000)}`);
  }
  const sandboxRoot = lorasDir.replace(/\\/g, "/");
  console.log("Sandbox ready at " + base);

  return {
    url: base,
    root: sandboxRoot,
    async stop() {
      if (child.exitCode === null) {
        if (process.platform === "win32") {
          spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        } else {
          child.kill("SIGTERM");
        }
      }
      await new Promise((resolvePromise) => {
        const timer = setTimeout(() => resolvePromise(), 5000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolvePromise();
        });
      });
      rmSync(sandboxDir, { recursive: true, force: true });
      console.log("Sandbox stopped and temporary directory removed");
    },
  };
}

function buildVersions() {
  return Array.from({ length: 10 }, (_, i) => {
    const id = 1001 + i;
    const wBase = id * 100;
    const f1 = wBase + 1;
    const partialLocal = i === 1;
    return {
      id,
      name: `v${(10 - i).toFixed(1)}${i === 0 ? " Pro" : ""}`,
      // keep name single-version deterministic (v10.0 Pro, v9.0, ...)
      baseModel: "Flux.1 D",
      createdAt: "2026-11-01T00:00:00.000Z",
      existsLocally: partialLocal,
      isEarlyAccess: i === 4,
      priceBuzz: i === 4 ? 50 : 0,
      usageControl: i === 6 ? "DownloadOnSiteOnly" : "Download",
      canDownload: i !== 6,
      modelSizeKB: 12 * 1024 * 1024,
      modelTags: ["realistic", "flux"],
      downloadedFiles: partialLocal ? [{ fileId: f1, fileName: `model-v${10 - i}-fp16.safetensors` }] : [],
      files: [
        {
          id: f1,
          name: `model-v${10 - i}-fp16.safetensors`,
          type: "Model",
          sizeKB: 12 * 1024 * 1024,
          primary: true,
          metadata: { format: "SafeTensor", fp: "fp16", size: "full" },
        },
        {
          id: wBase + 2,
          name: `model-v${10 - i}-fp8.safetensors`,
          type: "Model",
          sizeKB: 6 * 1024 * 1024,
          primary: false,
          metadata: { format: "SafeTensor", fp: "fp8", size: "pruned" },
        },
        {
          id: wBase + 3,
          name: `diffusion-v${10 - i}-q8.gguf`,
          type: "Diffusion Model",
          sizeKB: 8 * 1024 * 1024,
          primary: false,
          metadata: { format: "GGUF", fp: "q8_0" },
        },
        { id: wBase + 90, name: "preview.jpg", type: "Image", sizeKB: 200 },
      ],
      images: Array.from({ length: 12 }, (__, k) => ({
        url: `https://img.invalid/${id}-${k}.jpg`,
        nsfwLevel: 1,
      })),
    };
  });
}

async function installMocks(page, opts, sandboxRoot, captured) {
  const versions = buildVersions();
  const civitaiPosts = [];
  captured.civitai = civitaiPosts;
  const sourcePosts = [];
  captured.source = sourcePosts;

  // Intercept GET /api/lm/settings in the browser only to emulate UI language; server settings stay untouched.
  await page.route("**/api/lm/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    if (json && typeof json === "object") {
      if (json.settings && typeof json.settings === "object") {
        json.settings.language = opts.locale;
        json.settings.download_path_templates = { lora: "{base_model}/{first_tag}" };
      } else {
        json.language = opts.locale;
        json.download_path_templates = { lora: "{base_model}/{first_tag}" };
      }
    }
    await route.fulfill({ response, json });
  });

  await page.route("**/api/lm/download/civitai/versions/**", (route) =>
    route.fulfill({ json: { success: true, library: "loras", modelType: "LORA", versions } }),
  );
  await page.route("**/api/lm/model-source-files*", (route) =>
    route.fulfill({
      json: [
        { filename: "repo-model-fp16.safetensors", size: 4 * 1024 * 1024 * 1024 },
        { filename: "repo-model-fp8.safetensors", size: 2 * 1024 * 1024 * 1024 },
        { filename: "vae.safetensors", size: 300 * 1024 * 1024 },
      ],
    }),
  );
  await page.route("**/api/lm/download/routing*", (route) =>
    route.fulfill({
      json: {
        success: true,
        root_kind: "lora",
        resolved_root: sandboxRoot,
        resolved_subfolder: "Flux.1 D/realistic",
        is_diffusion_model: false,
      },
    }),
  );
  await page.route("**/api/lm/loras/unified-folder-tree*", (route) =>
    route.fulfill({ json: { success: true, tree: {} } }),
  );
  // Intercept execution endpoints so jobs never download real files; HTTP success settles jobs cleanly.
  await page.route("**/api/lm/download-model", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    civitaiPosts.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true } });
  });
  await page.route("**/api/lm/download-model-source", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sourcePosts.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true } });
  });
  await page.route("https://img.invalid/**", (route) => route.abort());
}

async function launchBrowser(opts) {
  const base = { headless: !opts.headed, args: ["--no-sandbox"] };
  if (process.env.CHROME_PATH) base.executablePath = process.env.CHROME_PATH;
  if (base.executablePath) return chromium.launch(base);

  try {
    return await chromium.launch({ ...base, channel: "chrome" });
  } catch {
    // No Google Chrome channel installed: fall back to Edge (present on Windows CI/dev machines).
    try {
      return await chromium.launch({ ...base, channel: "msedge" });
    } catch (err) {
      throw new Error(`Could not launch Chrome or Edge via Playwright. Set CHROME_PATH to a browser binary. ${err.message}`);
    }
  }
}

async function openWizardToReview(page, originUrl, inputUrl, readySelector) {
  await page.goto(originUrl + "/loras", { waitUntil: "domcontentloaded" });
  const trigger = page.locator('[data-testid="toolbar-download"]').first();
  await trigger.waitFor({ state: "visible", timeout: 30000 });
  await trigger.click();
  const textarea = page.locator('[data-testid="dl-url-textarea"]');
  await textarea.waitFor({ state: "visible", timeout: 10000 });
  await textarea.fill(inputUrl);
  await page.locator('[data-testid="dl-next"]').click();
  await page.locator(readySelector).first().waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(200);
}

async function captureShot(page, opts, name) {
  if (!opts.screenshots) return;
  mkdirSync(opts.screenshots, { recursive: true });
  await page.screenshot({ path: join(opts.screenshots, `${name}.png`) });
}

async function checkedVersions(page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('input[data-checkbox-version-id]'))
      .filter((el) => el.checked)
      .map((el) => Number(el.getAttribute("data-checkbox-version-id"))),
  );
}

async function clickRowBody(page, vid) {
  await page.locator(`[data-testid="dl-version-card"][data-version-id="${vid}"]`).click({ position: { x: 80, y: 14 } });
}

async function clickFileLabel(page, fid) {
  await page.locator(`[data-testid="dl-file-card"][data-file-id="${fid}"]`).click({ position: { x: 90, y: 12 } });
}

async function scenarioCivitai(page, opts, base, sandboxRoot, captured, theme, tr) {
  console.log(`\n[Civitai multi-version, theme=${theme}]`);
  await page.context().addCookies([{ name: "lm_ui_mode", value: "next", url: base }]);
  await openWizardToReview(page, base, "https://civitai.com/models/999001", '[data-testid="dl-version-card"]');

  const stepInfo = await page.evaluate(() => ({
    filesStep: Boolean(document.querySelector('[data-testid="dl-step-files"]')),
    url: Boolean(document.querySelector('[data-testid="dl-step-url"]')),
    review: Boolean(document.querySelector('[data-testid="dl-step-review"]')),
    dest: Boolean(document.querySelector('[data-testid="dl-step-destination"]')),
    rows: document.querySelectorAll('[data-testid="dl-version-card"]').length,
  }));
  assert(!stepInfo.filesStep && stepInfo.url && stepInfo.review && stepInfo.dest, "Fixed 3-step stepper (no Files step)");
  assert(stepInfo.rows === 10, "10 version rows rendered");

  await clickRowBody(page, 1002);
  await clickRowBody(page, 1003);
  assert(JSON.stringify(await checkedVersions(page)) === JSON.stringify([1001, 1002, 1003]), "Row clicks add versions without clearing others");

  // Toggle all three off -> 0 selected allowed, Next blocked with hint.
  await clickRowBody(page, 1001);
  await clickRowBody(page, 1002);
  await clickRowBody(page, 1003);
  assert((await checkedVersions(page)).length === 0, "Row clicks can clear selection down to zero");
  assert(await page.locator('[data-testid="dl-select-version-hint"]').isVisible(), "Zero-selection hint visible");
  assert(await page.locator('[data-testid="dl-next"]').isDisabled(), "Next disabled when zero versions selected");

  await clickRowBody(page, 1001);
  await clickRowBody(page, 1003);
  await captureShot(page, opts, `civitai-multiselect-${theme}`);

  // Inline file panel expand does not change version selection.
  await page.locator('[data-version-files-toggle="1001"]').click();
  await page.locator('[data-testid="dl-version-files-panel"][data-version-id="1001"]').waitFor({ state: "visible" });
  await page.locator('[data-version-files-toggle="1003"]').click();
  await page.locator('[data-testid="dl-version-files-panel"][data-version-id="1003"]').waitFor({ state: "visible" });
  assert(JSON.stringify(await checkedVersions(page)) === JSON.stringify([1001, 1003]), "Expanding inline files preserves version selection");

  await clickFileLabel(page, 100102); // add fp8 -> [100101, 100102]
  await clickFileLabel(page, 100101); // remove fp16 -> [100102]
  assert(await page.locator('[data-file-id="100103"] input[type="checkbox"]').isDisabled(), "Diffusion file locked by Model routing group");

  // Empty explicit selection blocks Next with inline hint.
  await clickFileLabel(page, 100102);
  assert(await page.locator('[data-testid="dl-version-files-empty-hint"]').first().isVisible(), "Empty-file inline hint visible");
  assert(await page.locator('[data-testid="dl-next"]').isDisabled(), "Next disabled while selected version has 0 files");
  await clickFileLabel(page, 100102);
  assert(!(await page.locator('[data-testid="dl-next"]').isDisabled()), "Next re-enabled after picking a variant");
  await captureShot(page, opts, `civitai-inline-files-${theme}`);

  // Rapid toggle performance probe on row 1004 (40 toggles = even count, must end unchanged).
  const perf = await page.evaluate(async () => {
    const card = document.querySelector('[data-testid="dl-version-card"][data-version-id="1004"]');
    const before = card.getAttribute("aria-pressed");
    const deltas = [];
    const longTasks = [];
    let last = performance.now();
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) longTasks.push(Math.round(e.duration));
      });
      observer.observe({ entryTypes: ["longtask"] });
    } catch {
      // longtask entry type unsupported: skip measurement
    }
    for (let i = 0; i < 40; i += 1) {
      card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      deltas.push(now - last);
      last = now;
    }
    await new Promise((r) => setTimeout(r, 50));
    if (observer) observer.disconnect();
    deltas.sort((a, b) => a - b);
    return { before, after: card.getAttribute("aria-pressed"), medianFrameMs: Math.round(deltas[20] * 10) / 10, longTasks };
  });
  assert(perf.before === perf.after, `40 rapid toggles applied with zero dropped clicks (${JSON.stringify(perf.longTasks)} longtasks)`);
  console.log(`  perf median frame interval: ${perf.medianFrameMs}ms`);

  // Review -> Destination directly and back with state intact.
  await page.locator('[data-testid="dl-next"]').click();
  await page.locator('[data-testid="dl-root-select"]').waitFor({ state: "visible", timeout: 10000 });
  assert((await page.locator('[data-testid="dl-step-files"]').count()) === 0, "Destination still has no Files step");
  await captureShot(page, opts, `civitai-destination-${theme}`);
  await page.locator('[data-testid="dl-destination-change"]').click();
  await page.locator('[data-testid="dl-review-item"]').first().waitFor({ state: "visible" });
  assert(JSON.stringify(await checkedVersions(page)) === JSON.stringify([1001, 1003]), "Returning from Destination preserves selections");
  assert(
    (await page.locator('[data-file-id="100102"]').getAttribute("data-selected")) === "true" &&
      (await page.locator('[data-file-id="100101"]').getAttribute("data-selected")) === "false",
    "Per-version custom file choice survives navigation",
  );

  // Start downloads -> intercepted POST bodies prove exact fan-out, with zero real downloads.
  await page.locator('[data-testid="dl-next"]').click();
  await page.locator('[data-testid="dl-start-downloads"]').waitFor({ state: "visible" });
  await page.locator('[data-testid="dl-start-downloads"]').click();
  const deadline = Date.now() + 15000;
  while (captured.civitai.length < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const fanOut = captured.civitai.map((b) => [b.model_version_id, b.file_params?.id]);
  assert(
    JSON.stringify(fanOut) === JSON.stringify([[1001, 100102], [1003, 100301]]),
    "Download POST bodies fan out per-version custom files: " + JSON.stringify(fanOut),
  );
}

async function scenarioExternal(page, opts, base, captured) {
  console.log(`\n[External HF repo inline files]`);
  await page.context().addCookies([{ name: "lm_ui_mode", value: "next", url: base }]);
  await openWizardToReview(page, base, "https://huggingface.co/owner/repo", '[data-testid="dl-file-card"]');

  assert((await page.locator('[data-testid="dl-file-card"]').count()) === 3, "External repo shows 3 files inline on Review");
  assert((await page.locator('[data-testid="dl-step-files"]').count()) === 0, "External flow has no Files step in stepper");

  await page.locator('[data-testid="dl-file-card"][data-file="repo-model-fp8.safetensors"]').click();
  await page.waitForFunction(
    (expected) => document.querySelectorAll('[data-testid="dl-file-card"][data-selected="true"]').length === expected,
    2,
    { timeout: 5000 },
  );
  await captureShot(page, opts, "external-inline-files");

  await page.locator('[data-testid="dl-next"]').click();
  await page.locator('[data-testid="dl-start-downloads"]').waitFor({ state: "visible" });
  await page.locator('[data-testid="dl-start-downloads"]').click();
  const deadline = Date.now() + 15000;
  while (captured.source.length < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const names = captured.source.map((b) => b.filename);
  assert(
    JSON.stringify(names) === JSON.stringify(["repo-model-fp16.safetensors", "repo-model-fp8.safetensors"]),
    "External source POST bodies contain selected files in repo order: " + JSON.stringify(names),
  );
}

async function scenarioDefaultPathPreview(page, opts, base, sandboxRoot, captured, theme) {
  console.log(`\n[Default-path preview uses raw template pattern, theme=${theme}]`);
  await page.context().addCookies([{ name: "lm_ui_mode", value: "next", url: base }]);
  await openWizardToReview(page, base, "https://civitai.com/models/999001", '[data-testid="dl-version-card"]');
  await clickRowBody(page, 1003);
  await page.locator('[data-testid="dl-next"]').click();
  await page.locator('[data-testid="dl-root-select"]').waitFor({ state: "visible", timeout: 10000 });

  const toggle = page.locator('[data-testid="dl-use-default"]');
  if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
  const items = page.locator('[data-testid="dl-target-path-item"]');
  await page.waitForFunction(
    (expected) => {
      const els = Array.from(document.querySelectorAll('[data-testid="dl-target-path-item"]'));
      return els.length === 1 && els[0]?.textContent?.trim() === expected;
    },
    `${sandboxRoot}/{base_model}/{first_tag}/`,
    { timeout: 5000 },
  );
  assert((await items.count()) === 1, "Default-path preview renders a single pattern row across multiple versions");
  const text = (await items.first().textContent()).trim();
  assert(text === `${sandboxRoot}/{base_model}/{first_tag}/`, `Default-path preview keeps raw template tokens: ${text}`);
  assert(!text.includes("Flux.1 D/realistic"), "Default-path preview does not show fake per-version resolved subfolder");
  await captureShot(page, opts, `civitai-default-path-pattern-${theme}`);

  await page.locator('[data-testid="dl-start-downloads"]').click();
  const beforeCount = captured.civitai.length;
  const deadline = Date.now() + 15000;
  while (captured.civitai.length < beforeCount + 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
  }
  const bodies = captured.civitai.slice(-2);
  assert(bodies.length === 2, "Default-path run dispatched two per-version jobs");
  for (const b of bodies) {
    assert(
      b.use_default_paths === true && b.model_root === sandboxRoot && b.use_save_dir_as_root === true && !("relative_path" in b),
      "Default-path job POST pins the previewed root and template mode: " + JSON.stringify(b),
    );
  }
}

async function runThemePass(opts, base, theme) {
  const browser = await launchBrowser(opts);
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 960 }, deviceScaleFactor: 1 });
    await context.addCookies([{ name: "lm_ui_mode", value: "next", url: base }]);
    await context.addInitScript((t) => {
      try {
        localStorage.setItem("lora_manager_theme", t);
      } catch {
        // ignore storage restrictions
      }
    }, theme);

    const civitaiPage = await context.newPage();
    civitaiPage.on("pageerror", (e) => errors.push(String(e)));
    const civitaiCaptured = { civitai: [], source: [] };
    const sandboxRootsRes = await fetch(base + "/api/lm/loras/roots");
    const rootsJson = await sandboxRootsRes.json().catch(() => ({}));
    const sandboxRoot = (Array.isArray(rootsJson?.roots) && rootsJson.roots[0]) || "C:/sandbox-models/loras";
    await installMocks(civitaiPage, opts, sandboxRoot, civitaiCaptured);
    await scenarioCivitai(civitaiPage, opts, base, sandboxRoot, civitaiCaptured, theme, null);
    await civitaiPage.close();

    const extPage = await context.newPage();
    extPage.on("pageerror", (e) => errors.push(String(e)));
    const extCaptured = { civitai: [], source: [] };
    await installMocks(extPage, opts, sandboxRoot, extCaptured);
    await scenarioExternal(extPage, opts, base, extCaptured);
    await extPage.close();

    const defContext = await browser.newContext({ viewport: { width: 1280, height: 960 }, deviceScaleFactor: 1 });
    await defContext.addCookies([{ name: "lm_ui_mode", value: "next", url: base }]);
    await defContext.addInitScript((t) => {
      try {
        localStorage.setItem("lora_manager_theme", t);
      } catch {
        // ignore storage restrictions
      }
    }, theme);
    const defPage = await defContext.newPage();
    defPage.on("pageerror", (e) => errors.push(String(e)));
    const defCaptured = { civitai: [], source: [] };
    await installMocks(defPage, opts, sandboxRoot, defCaptured);
    await scenarioDefaultPathPreview(defPage, opts, base, sandboxRoot, defCaptured, theme);
    await defContext.close();

    assert(errors.length === 0, "No uncaught page errors: " + JSON.stringify(errors));
  } finally {
    await browser.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.screenshots) mkdirSync(opts.screenshots, { recursive: true });
  let sandbox = null;
  try {
    if (opts.startSandbox) sandbox = await startSandbox(opts);
    const base = sandbox ? sandbox.url : opts.url;
    const themes = opts.theme === "both" ? ["light", "dark"] : [opts.theme];
    for (const theme of themes) {
      await runThemePass(opts, base, theme);
    }
    if (opts.screenshots) console.log("\nScreenshots saved to " + opts.screenshots);
    console.log("\nALL DOWNLOAD WIZARD CHECKS PASSED");
  } finally {
    if (sandbox) await sandbox.stop();
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
