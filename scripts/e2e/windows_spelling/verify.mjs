#!/usr/bin/env node
/**
 * End-to-end reproduction of GitHub issue #1243 (Windows subgraph boundary
 * widgets) on any platform.
 *
 * A native ComfyUI loader spells model names with the host separator:
 * folder_paths.recursive_search() -> os.path.relpath() yields
 * "dir\model.safetensors" on Windows. LoRA Manager's own pool spells the same
 * model "dir/model.safetensors". The separator migration added for #1149 used
 * to rewrite the boundary widget to the pool spelling, so on Windows a value
 * the combo already accepted became one it could not resolve.
 *
 * Three conditions reproduce it, and a Windows machine is none of them:
 *
 *   1. /object_info lists backslash spellings ....... intercepted in this file
 *   2. the loader pool holds the forward-slash
 *      spelling of the same model .................. intercepted in this file
 *   3. a LoRA Manager loader node is in the graph,
 *      because its onAdded installs the graph.onConfigure
 *      hook that sweeps boundary widgets ............ baked into the fixtures
 *
 * Condition 3 is easy to miss: with no LoRA Manager loader node in the graph
 * the sweep never runs and the bug cannot appear, whatever the separators say.
 *
 * What this proves is the widget-level behaviour against a real ComfyUI
 * frontend: a native loader's boundary value survives a graph load, and a LoRA
 * Manager boundary value still migrates. The backend half needs no Windows box
 * either: recursive_search() spells names through os.path.relpath (ntpath on
 * Windows), and nothing between it and /object_info rewrites the separator, so
 * the backslash spelling is derivable from source. This one-liner only confirms
 * the installed build, which source cannot tell you:
 *
 *   python -c "import folder_paths; print([f for f in \
 *     folder_paths.get_filename_list('checkpoints') if '\\' in f][:5])"
 *
 * Usage (the target must serve this plugin, i.e. be installed in its
 * custom_nodes, and the repo needs `npm install` for playwright-core):
 *
 *   COMFY_URL=http://127.0.0.1:8188 node scripts/e2e/windows_spelling/verify.mjs
 *   ... --expect=broken   assert the pre-fix rewrite is still there
 *   HEADED=1 ...          watch it run
 *   CHROME_PATH=/path/to/chrome ...   use a specific browser binary
 *
 * The run loads a workflow into a fresh, throwaway browser profile and never
 * writes user data: POST/PUT/PATCH/DELETE to /api/userdata is blocked, so saved
 * workflows on the target instance cannot be touched.
 */

import { readFileSync } from "node:fs";

import { chromium } from "playwright-core";

const BASE = (process.env.COMFY_URL ?? "http://127.0.0.1:8188").replace(/\/+$/, "");
const EXPECT_BROKEN = process.argv.includes("--expect=broken");
const EXPECT = EXPECT_BROKEN ? "broken" : "fixed";
const HEADLESS = process.env.HEADED !== "1";

// The Windows data shape, faked on any platform.
const WINDOWS_SPELLING = "SDXL\\DreamShaperXL\\DreamShaperXL.safetensors";
const WINDOWS_OPTIONS = ["aaa\\first.safetensors", WINDOWS_SPELLING];
// LoRA Manager's pool spells the same models with forward slashes.
const POOL_SPELLING = "SDXL/DreamShaperXL/DreamShaperXL.safetensors";
const POOL_ITEMS = [
  { name: "aaa/first.safetensors", base_model: "Any" },
  { name: POOL_SPELLING, base_model: "Any" },
];

const CASES = [
  {
    id: "native-loader",
    fixture: "native-loader-boundary.json",
    note: "native ckpt_name combo keeps the value its own list accepts",
    fixed: WINDOWS_SPELLING,
    broken: POOL_SPELLING,
  },
  {
    id: "lora-manager-loader",
    fixture: "lm-loader-boundary.json",
    note: "LoRA Manager ckpt_name combo still migrates the pool spelling",
    fixed: POOL_SPELLING,
    broken: POOL_SPELLING,
  },
];

const WATCHED_WIDGETS = [
  ["CheckpointLoaderSimple", "ckpt_name"],
  ["UNETLoader", "unet_name"],
];
const REQUIRED_NODE_TYPES = ["CheckpointLoaderSimple", "Checkpoint Loader (LoraManager)"];

function readFixture(name) {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"),
  );
}

/** Make the target server look like a Windows host to the frontend. */
async function installWindowsSpellingRoutes(page) {
  await page.route("**/object_info", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    for (const [nodeType, widgetName] of WATCHED_WIDGETS) {
      const slot = json?.[nodeType]?.input?.required?.[widgetName];
      if (Array.isArray(slot)) slot[0] = WINDOWS_OPTIONS;
    }
    await route.fulfill({ response, json });
  });

  // The pool drives the migration's candidate list, and the LoRA Manager node's
  // own options. Forward slashes, exactly as a scanned library reports them.
  await page.route("**/api/lm/checkpoints/loader-pool**", (route) =>
    route.fulfill({ json: { items: POOL_ITEMS, total: POOL_ITEMS.length } }),
  );

  // Read the target's user data if it helps the app boot, never write it.
  await page.route("**/api/userdata/**", (route) =>
    ["POST", "PUT", "PATCH", "DELETE"].includes(route.request().method())
      ? route.abort()
      : route.continue(),
  );
}

async function openPage(browser) {
  const page = await browser.newPage();
  await installWindowsSpellingRoutes(page);
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => window.app?.graph && window.LiteGraph,
    null,
    { timeout: 60_000 },
  );

  const missing = await page.evaluate(
    (types) =>
      types.filter((type) => !window.LiteGraph.registered_node_types?.[type]),
    REQUIRED_NODE_TYPES,
  );
  if (missing.length > 0) {
    throw new Error(
      `${BASE} does not have these node types registered: ${missing.join(", ")}. ` +
        "Install ComfyUI-Lora-Manager in that instance's custom_nodes and restart it.",
    );
  }
  return page;
}

/** Load one fixture and report the boundary widget the frontend ended with. */
async function observeBoundaryWidget(page, fixture) {
  return page.evaluate(async (graphData) => {
    const nodesOf = (graph) => graph.nodes ?? graph._nodes ?? [];
    try {
      await window.app.loadGraphData(graphData);
    } catch (error) {
      return { error: `loadGraphData failed: ${error}` };
    }
    // The extension sweeps on setTimeout(..., 0) after the graph configures.
    await new Promise((resolve) => setTimeout(resolve, 300));

    const host = nodesOf(window.app.graph).find((node) => node.subgraph);
    if (!host) return { error: "no subgraph host node in the loaded graph" };

    const widget = (host.widgets ?? []).find((w) => w.name === "ckpt_name");
    if (!widget) {
      const names = (host.widgets ?? []).map((w) => w.name).join(", ");
      return { error: `no ckpt_name boundary widget (host widgets: ${names || "none"})` };
    }
    return {
      value: widget.value,
      values: Array.isArray(widget.options?.values) ? widget.options.values : null,
    };
  }, fixture);
}

function judge(testCase, observed) {
  if (observed.error) return [observed.error];

  const expected = EXPECT_BROKEN ? testCase.broken : testCase.fixed;
  const problems = [];
  if (observed.value !== expected) {
    problems.push(
      `boundary value is ${JSON.stringify(observed.value)}, expected ${JSON.stringify(expected)}`,
    );
  }
  if (!EXPECT_BROKEN) {
    if (!Array.isArray(observed.values)) {
      problems.push("boundary widget has no options.values to validate against");
    } else if (!observed.values.includes(observed.value)) {
      problems.push(
        "boundary value is not in its own options.values, the combo cannot resolve it",
      );
    }
  }
  return problems;
}

async function main() {
  const launchOptions = { headless: HEADLESS };
  if (process.env.CHROME_PATH) launchOptions.executablePath = process.env.CHROME_PATH;
  else launchOptions.channel = "chrome";

  let browser;
  try {
    browser = await chromium.launch(launchOptions);
  } catch (error) {
    console.error(`Could not launch Chrome: ${error.message}`);
    console.error(
      "Set CHROME_PATH to a Chrome/Chromium binary, or run: npx playwright install chrome",
    );
    process.exit(2);
  }

  console.log(`target ${BASE}`);
  console.log(`expect ${EXPECT} (Windows-shaped data injected, no Windows host involved)\n`);

  let failures = 0;
  try {
    for (const testCase of CASES) {
      const page = await openPage(browser);
      let observed;
      try {
        observed = await observeBoundaryWidget(page, readFixture(testCase.fixture));
      } catch (error) {
        observed = { error: error.message };
      } finally {
        await page.close();
      }

      const problems = judge(testCase, observed);
      if (problems.length === 0) {
        console.log(`PASS  [${testCase.id}] ${testCase.note}`);
        console.log(`      value = ${JSON.stringify(observed.value)}`);
      } else {
        failures += 1;
        console.log(`FAIL  [${testCase.id}] ${testCase.note}`);
        for (const problem of problems) console.log(`      ${problem}`);
        if (observed.values) {
          console.log(`      options.values = ${JSON.stringify(observed.values)}`);
        }
      }
    }
  } finally {
    await browser.close();
  }

  console.log(`\n${CASES.length - failures}/${CASES.length} passed`);
  if (failures > 0 && !EXPECT_BROKEN) {
    console.log(
      "A failing native-loader case means #1243: the boundary value was rewritten to a\n" +
        "spelling its own combo does not list. Drop --expect=broken to assert the fix.",
    );
  }
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
