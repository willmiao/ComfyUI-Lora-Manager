#!/usr/bin/env node
/**
 * Reusable browser check for the New UI update dialog and post-update recaps.
 *
 * Runs against an already-running server with the rebuilt production bundle
 * (`static/webui`, served when the `lm_ui_mode=next` cookie is set). Update
 * check/perform endpoints are intercepted, so no real update happens, but the
 * script writes `language` and `update_channel` to the target server's settings:
 * point it at a sandbox instance only.
 *
 * Usage:
 *   node scripts/e2e/verify_update_dialog.mjs --url http://127.0.0.1:18432
 *   CHROME_PATH=/path/to/chrome node scripts/e2e/verify_update_dialog.mjs \
 *     --url http://127.0.0.1:18432 --locale zh-CN --theme dark \
 *     --screenshots C:/workspace/artifacts/update-dialog
 *
 * Options:
 *   --url URL           target origin (default: $COMFY_URL or http://127.0.0.1:8188)
 *   --locale CODE       UI language to verify (default: en)
 *   --theme light|dark  UI theme (default: light)
 *   --screenshots DIR   save screenshots of the three main states to DIR
 *   --headed            show the browser window
 *   --help              show this help
 *
 * Requires `playwright-core` (repo root npm install) and a Chrome/Chromium
 * binary (`CHROME_PATH=` or installed Chrome).
 */

import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function usage() {
  console.log(
    [
      "Usage: node scripts/e2e/verify_update_dialog.mjs [options]",
      "",
      "Options:",
      "  --url URL           target origin (default: $COMFY_URL or http://127.0.0.1:8188)",
      "  --locale CODE       UI language to verify (default: en)",
      "  --theme light|dark  UI theme (default: light)",
      "  --screenshots DIR   save screenshots of the three main states to DIR",
      "  --headed            show the browser window",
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
    url: process.env.COMFY_URL || process.env.LM_E2E_URL || "http://127.0.0.1:8188",
    locale: "en",
    theme: "light",
    screenshots: null,
    headed: process.env.HEADED === "1",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else if (arg === "--url") {
      opts.url = argv[++i];
    } else if (arg === "--locale") {
      opts.locale = argv[++i];
    } else if (arg === "--theme") {
      opts.theme = argv[++i];
    } else if (arg === "--screenshots") {
      opts.screenshots = argv[++i];
    } else if (arg === "--headed") {
      opts.headed = true;
    } else {
      fail(`Unknown option: ${arg}`);
    }
  }
  if (!opts.url) fail("--url is required (or set COMFY_URL)");
  opts.url = opts.url.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(opts.url)) fail(`Invalid URL: ${opts.url}`);
  if (!["light", "dark"].includes(opts.theme)) fail("--theme must be light or dark");
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const BASE = opts.url;

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function getPath(data, path) {
  let value = data;
  for (const part of path.split(".")) {
    if (value === null || typeof value !== "object" || !(part in value)) return undefined;
    value = value[part];
  }
  return value;
}

const enMessages = readJson(join(ROOT, "locales", "en.json"));
let localeMessages;
try {
  localeMessages = readJson(join(ROOT, "locales", `${opts.locale}.json`));
} catch {
  fail(`Could not read locales/${opts.locale}.json`);
}

/** Mirrors the runtime placeholder fallback (community locales render English). */
function tr(path) {
  const local = getPath(localeMessages, path);
  const english = getPath(enMessages, path);
  if (typeof english !== "string") fail(`Missing English key: ${path}`);
  if (typeof local !== "string" || local.startsWith("[TODO: Translate] ")) return english;
  return local;
}

const expected = {
  updatesTitle: tr("update.tabs.updates"),
  recentChanges: tr("update.recentChangesOnMain"),
  recapTitle: tr("update.recapTitle"),
  recapNowOn: tr("update.recapNowOn"),
  recapDismiss: tr("update.recapDismiss"),
  releaseChannel: tr("update.channels.release"),
  nightlyChannel: tr("update.channels.nightly"),
  changelog: tr("update.changelog"),
  latestMain: tr("update.latestMain"),
};

const RELEASES = [
  {
    version: "v1.4.0",
    is_latest: true,
    published_at: "2026-01-01T10:00:00Z",
    changelog: [
      "**Recipes**: bulk re-import now keeps the original prompt text",
      "**New UI**: update dialogs show recent changes when up to date",
      "Fixed a crash when opening a recipe with a missing preview image",
    ],
  },
  {
    version: "v1.3.4",
    is_latest: false,
    published_at: "2025-12-01T10:00:00Z",
    changelog: ["The previously installed release"],
  },
  {
    version: "v1.3.3",
    is_latest: false,
    published_at: "2025-11-15T10:00:00Z",
    changelog: ["Older release notes that must not appear in the recap"],
  },
];

const RECENT_COMMITS = [
  { hash: "9f3c2a1", subject: "fix(updater): show recent main commits when nightly is up to date", date: "2026-01-01" },
  { hash: "4b2c9d0", subject: "feat(webui): show a What's new recap after updating", date: "2025-12-31" },
  { hash: "7e1a6f3", subject: "fix(recipes): keep imported prompts intact", date: "2025-12-30" },
];

const NIGHTLY_BASE = {
  current_version: "v1.3.4",
  latest_version: "main-9f3c2a1",
  has_git: true,
  commit_date: "2026-01-01",
  releases: [],
};

let nightlyScenario = null;
let releaseScenario = null;
let phase = "before";
const updateCalls = [];

function assert(condition, message) {
  if (!condition) throw new Error("ASSERT: " + message);
  console.log("  ok  " + message);
}

/** Trim and collapse whitespace so DOM line-wrapping never affects text assertions. */
function norm(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

async function setSettings(patch) {
  const res = await fetch(`${BASE}/api/lm/settings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.success === false) {
    throw new Error("Could not update sandbox settings: " + JSON.stringify(data));
  }
}

const launchOptions = { headless: !opts.headed };
if (process.env.CHROME_PATH) launchOptions.executablePath = process.env.CHROME_PATH;
else launchOptions.channel = "chrome";

let browser;
try {
  browser = await chromium.launch(launchOptions);
} catch (error) {
  fail(`Could not launch Chrome/Chromium: ${error.message}. Set CHROME_PATH to a browser binary.`);
}

const context = await browser.newContext({
  viewport: { width: 1360, height: 900 },
  deviceScaleFactor: 2,
  locale: opts.locale === "en" ? "en-US" : opts.locale,
});
await context.addCookies([{ name: "lm_ui_mode", value: "next", url: BASE }]);
await context.addInitScript((theme) => {
  try {
    localStorage.setItem("lora_manager_theme", theme);
  } catch {
    /* storage unavailable */
  }
}, opts.theme);

await context.route("**/api/lm/check-updates**", async (route) => {
  const url = new URL(route.request().url());
  const nightly = url.searchParams.get("nightly") === "true";
  const payload = nightly ? nightlyScenario?.(phase) : releaseScenario?.(phase);
  if (!payload) return route.continue();
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) });
});

await context.route("**/api/lm/perform-update", async (route) => {
  const body = route.request().postDataJSON?.() ?? {};
  updateCalls.push(body);
  phase = "after";
  const night = Boolean(body.nightly);
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(
      night
        ? {
            success: true,
            message: "Successfully updated to main-9f3c2a1",
            new_version: "main-9f3c2a1",
            previous_version: "main-abc1234",
          }
        : {
            success: true,
            message: "Successfully updated to v1.4.0",
            new_version: "v1.4.0",
            previous_version: "v1.3.4",
          },
    ),
  });
});

const page = await context.newPage();
page.on("pageerror", (error) => console.log("  [pageerror] " + error.message));

if (opts.screenshots) mkdirSync(opts.screenshots, { recursive: true });

async function screenshot(name) {
  if (!opts.screenshots) return;
  const file = join(opts.screenshots, `${name}.png`);
  await page.screenshot({ path: file });
  console.log(`  shot  ${file}`);
}

async function gotoApp() {
  await page.goto(`${BASE}/loras`, { waitUntil: "domcontentloaded" });
  await page.locator('[data-testid="brand-menu-trigger"]').waitFor({ state: "visible", timeout: 60000 });
  await page.waitForTimeout(400);
}

async function openUpdateDialog() {
  await page.locator('[data-testid="brand-menu-trigger"]').click();
  await page.locator('[data-testid="brand-menu-check-updates"]').click();
  await page.locator('[data-testid="app-update-dialog"]').waitFor({ state: "visible" });
  await page.waitForTimeout(150);
}

async function closeUpdateDialog() {
  await page.keyboard.press("Escape");
  await page.locator('[data-testid="app-update-dialog"]').waitFor({ state: "detached" });
}

async function recapDialog() {
  await page.locator('[data-testid="update-recap-dialog"]').waitFor({ state: "visible", timeout: 60000 });
  await page.waitForTimeout(250);
}

async function dismissRecap() {
  await page.locator('[data-testid="update-recap-dismiss"]').click();
  await page.locator('[data-testid="update-recap-dialog"]').waitFor({ state: "detached" });
}

async function dialogFits(testid, label) {
  const metrics = await page.evaluate((id) => {
    const dialog = document.querySelector(`[data-testid="${id}"]`);
    const rect = dialog.getBoundingClientRect();
    const scroller = dialog.querySelector(".overflow-y-auto");
    return {
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollWidth: dialog.scrollWidth,
      clientWidth: dialog.clientWidth,
      body: scroller ? { scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight } : null,
    };
  }, testid);
  assert(metrics.rect.x >= 0 && metrics.rect.y >= 0, `${label}: dialog origin inside viewport`);
  assert(metrics.rect.x + metrics.rect.width <= metrics.viewport.width, `${label}: right edge inside viewport`);
  assert(metrics.rect.y + metrics.rect.height <= metrics.viewport.height, `${label}: bottom edge inside viewport`);
  assert(metrics.scrollWidth <= metrics.clientWidth + 1, `${label}: no horizontal overflow`);
}

const recapKey = () => page.evaluate(() => localStorage.getItem("lora_manager_pending_update_recap"));

let failed = false;
const startedAt = Date.now();
try {
  // ---------------------------------------------------------------
  // Scenario 1: nightly up to date -> recent changes on main
  // ---------------------------------------------------------------
  console.log(`\nScenario 1: nightly up to date (${opts.locale}, ${opts.theme})`);
  await setSettings({ language: opts.locale, update_channel: "nightly" });
  phase = "before";
  releaseScenario = null;
  nightlyScenario = () => ({
    success: true,
    nightly: true,
    ...NIGHTLY_BASE,
    update_available: false,
    behind_by: 0,
    git_info: { branch: "main", short_hash: "9f3c2a1", commit_date: "2026-01-01" },
    changelog: [],
    recent_commits: RECENT_COMMITS,
  });
  await gotoApp();
  await openUpdateDialog();
  await page.locator('[data-testid="app-update-recent-commits"]').waitFor({ state: "visible" });
  await page.waitForTimeout(200);

  assert(norm(await page.locator('[data-testid="app-update-title"]').textContent()) === expected.updatesTitle, "dialog title uses update.tabs.updates translation");
  assert(norm(await page.locator('[data-testid="app-update-changelog-heading"]').textContent()) === expected.recentChanges, "heading shows recent main changes");
  assert((await page.locator('[data-testid="app-update-recent-commit"]').count()) === RECENT_COMMITS.length, "recent commits are listed");
  assert(norm(await page.locator('[data-testid="app-update-recent-commits"]').textContent()).includes(RECENT_COMMITS[0].subject), "commit subject is rendered");
  assert((await page.locator('[data-testid="app-update-github-link"]').getAttribute("href")) === "https://github.com/willmiao/ComfyUI-Lora-Manager/commits/main", "GitHub link points at main history");
  assert(await page.locator('[data-testid="app-update-uptodate-badge"]').isVisible(), "up-to-date badge is shown");
  assert((await page.locator('[data-testid="app-update-now"]').count()) === 0, "redundant disabled Update now is hidden when up to date");
  await dialogFits("app-update-dialog", "update dialog");
  await screenshot("update-nightly-uptodate");
  await closeUpdateDialog();

  // ---------------------------------------------------------------
  // Scenario 2: release update -> one-time recap after reload
  // ---------------------------------------------------------------
  console.log("\nScenario 2: release update recap");
  await setSettings({ update_channel: "release" });
  phase = "before";
  releaseScenario = () => ({
    success: true,
    nightly: false,
    current_version: "v1.3.4",
    latest_version: "v1.4.0",
    update_available: true,
    has_git: true,
    git_info: { branch: "detached", short_hash: "abc1234", commit_date: "2025-12-20" },
    changelog: RELEASES[0].changelog,
    releases: RELEASES,
  });
  await gotoApp();
  await page.evaluate((key) => localStorage.removeItem(key), "lora_manager_pending_update_recap");
  await openUpdateDialog();
  await page.locator('[data-testid="app-update-now"]:not([disabled])').waitFor({ state: "visible" });
  await page.waitForTimeout(150);
  await page.locator('[data-testid="app-update-now"]').click();
  await page.locator('[data-testid="app-update-reload"]').waitFor({ state: "visible" });
  assert(await page.locator('[data-testid="app-update-status"]').isVisible(), "release success status is visible without scrolling");
  assert((await page.locator('[data-testid="app-update-status"]').textContent()).includes(tr("update.completion.restartMessage")), "release success asks for restart");

  const storedRaw = await recapKey();
  assert(Boolean(storedRaw), "release recap is saved before reload");
  const stored = JSON.parse(storedRaw);
  assert(stored.channel === "release" && stored.fromVersion === "v1.3.4" && stored.toVersion === "v1.4.0", "stored release recap has version range");
  assert(stored.groups.length === 1 && stored.groups[0].version === "v1.4.0", "only releases newer than the previous version are stored");
  assert(updateCalls.length === 1 && updateCalls[0].nightly === false, "perform-update was called once for release");

  await page.locator('[data-testid="app-update-reload"]').click();
  await recapDialog();
  assert(norm(await page.locator("h3#update-recap-title").textContent()) === expected.recapTitle, "recap title is localized");
  assert(norm(await page.locator('[data-testid="update-recap-channel"]').textContent()) === expected.releaseChannel, "recap shows the release channel");
  const releaseVersionText = norm(await page.locator('[data-testid="update-recap-version"]').textContent());
  assert(releaseVersionText.includes(expected.recapNowOn) && releaseVersionText.includes("v1.4.0"), "recap version line is localized");
  const releaseNotes = norm(await page.locator('[data-testid="update-recap-notes"]').textContent());
  assert(releaseNotes.includes("bulk re-import now keeps the original prompt text"), "recap shows the new release notes");
  assert(!releaseNotes.includes("Older release notes"), "recap omits releases at or below the previous version");
  assert((await page.locator('[data-testid="update-recap-notes"] strong').count()) >= 1, "inline markdown renders");
  assert((await page.locator('[data-testid="update-recap-github-link"]').getAttribute("href")) === "https://github.com/willmiao/ComfyUI-Lora-Manager/releases/tag/v1.4.0", "recap links to the release tag");
  assert((await recapKey()) === null, "recap storage is cleared after it is shown once");
  assert(norm(await page.locator('[data-testid="update-recap-dismiss"]').textContent()) === expected.recapDismiss, "recap dismiss button is localized");
  await dialogFits("update-recap-dialog", "release recap");
  await screenshot("update-release-recap");
  await dismissRecap();

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('[data-testid="brand-menu-trigger"]').waitFor({ state: "visible", timeout: 60000 });
  await page.waitForTimeout(1000);
  assert((await page.locator('[data-testid="update-recap-dialog"]').count()) === 0, "recap does not reappear after dismissal");

  // ---------------------------------------------------------------
  // Scenario 3: nightly update -> one-time recap after reload
  // ---------------------------------------------------------------
  console.log("\nScenario 3: nightly update recap");
  await setSettings({ update_channel: "nightly" });
  phase = "before";
  releaseScenario = null;
  const nightlyBehind = () => ({
    success: true,
    nightly: true,
    ...NIGHTLY_BASE,
    update_available: true,
    behind_by: 2,
    git_info: { branch: "main", short_hash: "abc1234", commit_date: "2025-12-20" },
    changelog: [
      "fix(recipes): keep imported prompts intact",
      "feat(webui): show a What's new recap after updating",
    ],
  });
  nightlyScenario = (currentPhase) =>
    currentPhase === "after"
      ? {
          success: true,
          nightly: true,
          ...NIGHTLY_BASE,
          update_available: false,
          behind_by: 0,
          git_info: { branch: "main", short_hash: "9f3c2a1", commit_date: "2026-01-01" },
          changelog: [],
          recent_commits: RECENT_COMMITS,
        }
      : nightlyBehind();
  await gotoApp();
  await page.evaluate((key) => localStorage.removeItem(key), "lora_manager_pending_update_recap");
  await openUpdateDialog();
  await page.locator('[data-testid="app-update-now"]:not([disabled])').waitFor({ state: "visible" });
  await page.waitForTimeout(150);
  assert(norm(await page.locator('[data-testid="app-update-changelog-heading"]').textContent()) === expected.changelog, "behind nightly still shows pending commits");
  assert(norm(await page.locator('[data-testid="app-update-changelog"]').textContent()).includes("fix(recipes): keep imported prompts intact"), "pending nightly commits are shown before updating");
  await page.locator('[data-testid="app-update-now"]').click();
  await page.locator('[data-testid="app-update-reload"]').waitFor({ state: "visible" });
  assert(await page.locator('[data-testid="app-update-status"]').isVisible(), "nightly success status is visible without scrolling");

  const nightlyStored = JSON.parse((await recapKey()) ?? "null");
  assert(nightlyStored && nightlyStored.channel === "nightly" && nightlyStored.toVersion === "main-9f3c2a1", "nightly recap stores the new main version");
  assert(updateCalls.length === 2 && updateCalls[1].nightly === true, "perform-update was called once for nightly");

  await page.locator('[data-testid="app-update-reload"]').click();
  await recapDialog();
  assert(norm(await page.locator("h3#update-recap-title").textContent()) === expected.recapTitle, "nightly recap title is localized");
  assert(norm(await page.locator('[data-testid="update-recap-channel"]').textContent()) === expected.nightlyChannel, "nightly recap shows the nightly channel");
  const nightlyVersionText = norm(await page.locator('[data-testid="update-recap-version"]').textContent());
  assert(nightlyVersionText.includes(expected.recapNowOn) && nightlyVersionText.includes("main-9f3c2a1"), "nightly recap version line is localized");
  const nightlyNotes = norm(await page.locator('[data-testid="update-recap-notes"]').textContent());
  assert(nightlyNotes.includes(expected.latestMain) && nightlyNotes.includes("9f3c2a1"), "nightly recap shows the latest-main group");
  assert(nightlyNotes.includes("fix(recipes): keep imported prompts intact"), "nightly recap lists pending commit subjects");
  assert((await page.locator('[data-testid="update-recap-github-link"]').getAttribute("href")) === "https://github.com/willmiao/ComfyUI-Lora-Manager/compare/abc1234...9f3c2a1", "nightly recap keeps the compare link");
  await dialogFits("update-recap-dialog", "nightly recap");
  await screenshot("update-nightly-recap");
  await dismissRecap();

  console.log(`\nALL CHECKS PASSED in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
} catch (error) {
  failed = true;
  console.error("\nFAILED: " + (error?.message ?? error));
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
