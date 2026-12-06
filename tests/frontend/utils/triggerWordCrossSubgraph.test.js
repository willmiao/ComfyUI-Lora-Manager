import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { APP_MODULE, UTILS_MODULE } = vi.hoisted(() => ({
  APP_MODULE: new URL("../../../scripts/app.js", import.meta.url).pathname,
  UTILS_MODULE: new URL("../../../web/comfyui/utils.js", import.meta.url).pathname,
}));

vi.mock(APP_MODULE, () => ({
  app: {
    graph: null,
    registerExtension: vi.fn(),
    ui: { settings: { getSettingValue: vi.fn() } },
  },
}));

const TWT_CLASS = "TriggerWord Toggle (LoraManager)";
const LOADER_CLASS = "Lora Loader (LoraManager)";
const CYCLER_CLASS = "Lora Cycler (LoraManager)";

function createGraph(id, nodes, links, options = {}) {
  const graph = {
    id,
    _nodes: nodes,
    _subgraphs: new Map(),
    inputNode: options.inputNode ?? null,
    outputNode: options.outputNode ?? null,
    links: new Map(links.map((link) => [link.id, link])),
    getNodeById(nodeId) {
      if (graph.inputNode && nodeId === graph.inputNode.id) return graph.inputNode;
      if (graph.outputNode && nodeId === graph.outputNode.id) return graph.outputNode;
      return nodes.find((node) => node.id === nodeId) ?? null;
    },
    getLink(linkId) {
      return graph.links.get(linkId) ?? null;
    },
  };

  nodes.forEach((node) => {
    node.graph = graph;
  });
  if (graph.inputNode) graph.inputNode.graph = graph;
  if (graph.outputNode) graph.outputNode.graph = graph;

  return graph;
}

function link(id, originId, originSlot, targetId, targetSlot) {
  return { id, origin_id: originId, origin_slot: originSlot, target_id: targetId, target_slot: targetSlot };
}

/**
 * Loader inside a subgraph, toggle outside: the loader's trigger_words output
 * goes to the definition output, which every instance projects.
 */
function createLoaderInsideGraph() {
  const loader = {
    id: 5,
    comfyClass: LOADER_CLASS,
    widgets: [{ name: "loras", value: [] }],
    inputs: [],
    outputs: [
      { name: "MODEL", type: "MODEL", links: [] },
      { name: "trigger_words", type: "STRING", links: [18] },
    ],
  };

  const definition = createGraph(
    "def-inside",
    [loader],
    [link(18, 5, 1, -20, 0)],
    { outputNode: { id: -20, slots: [{ name: "trigger_words", linkIds: [18] }] } }
  );

  const toggle = {
    id: 12,
    comfyClass: TWT_CLASS,
    widgets: [],
    inputs: [{ name: "trigger_words", type: "string", link: 19 }],
    outputs: [],
  };

  const host = {
    id: 6,
    isSubgraphNode: () => true,
    subgraph: definition,
    widgets: [],
    inputs: [],
    outputs: [{ name: "trigger_words", type: "STRING", links: [19] }],
  };

  const root = createGraph(
    "root",
    [host, toggle],
    [link(19, 6, 0, 12, 3)]
  );
  root._subgraphs.set(definition.id, definition);
  definition._rootGraph = root;

  return { root, loader, toggle, host };
}

/**
 * Loader outside, toggle inside: the loader feeds a subgraph input whose
 * interior link targets the toggle.
 */
function createToggleInsideGraph() {
  const toggle = {
    id: 10,
    comfyClass: TWT_CLASS,
    widgets: [],
    inputs: [{ name: "trigger_words", type: "string", link: 11 }],
    outputs: [],
  };

  const definition = createGraph(
    "def-toggle",
    [toggle],
    [link(11, -10, 0, 10, 3)],
    { inputNode: { id: -10, slots: [] } }
  );

  const loader = {
    id: 5,
    comfyClass: LOADER_CLASS,
    widgets: [{ name: "loras", value: [] }],
    inputs: [],
    outputs: [{ name: "trigger_words", type: "STRING", links: [10] }],
  };

  const host = {
    id: 6,
    isSubgraphNode: () => true,
    subgraph: definition,
    widgets: [],
    inputs: [{ name: "trigger_words", type: "TRIGGER_WORDS", link: 10, _subgraphSlot: { id: "slot-1", linkIds: [11] } }],
    outputs: [],
  };

  const root = createGraph("root", [loader, host], [link(10, 5, 0, 6, 0)]);
  root._subgraphs.set(definition.id, definition);
  definition._rootGraph = root;

  return { root, loader };
}

/**
 * Loader inside, LORA_STACK arriving from an instance input fed by a cycler at
 * the root: the upstream chain has to cross the boundary to see the cycler.
 */
function createUpstreamAcrossGraph() {
  const loader = {
    id: 5,
    comfyClass: LOADER_CLASS,
    widgets: [{ name: "loras", value: [] }],
    inputs: [{ name: "lora_stack", type: "LORA_STACK", link: 21 }],
    outputs: [],
  };

  const definition = createGraph(
    "def-upstream",
    [loader],
    [link(21, -10, 0, 5, 5)],
    { inputNode: { id: -10, slots: [] } }
  );

  const cycler = {
    id: 83,
    comfyClass: CYCLER_CLASS,
    widgets: [{
      name: "cycler_config",
      value: { current_lora_filename: "Illustrious/realistic/114558v4df2fsdf5", current_lora_name: "Illustrious/realistic/114558v4df2fsdf5" },
    }],
    inputs: [],
    outputs: [{ name: "LORA_STACK", type: "LORA_STACK", links: [20] }],
  };

  const host = {
    id: 6,
    isSubgraphNode: () => true,
    subgraph: definition,
    widgets: [],
    inputs: [{ name: "lora_stack", type: "LORA_STACK", link: 20 }],
    outputs: [],
  };

  const root = createGraph("root", [cycler, host], [link(20, 83, 0, 6, 0)]);
  root._subgraphs.set(definition.id, definition);
  definition._rootGraph = root;

  return { root, loader, cycler };
}

describe("trigger word traversal across subgraphs", () => {
  let utils;

  beforeEach(async () => {
    vi.resetModules();
    utils = await import(UTILS_MODULE);
  });

  afterEach(async () => {
    const { app } = await import(APP_MODULE);
    app.graph = null;
  });

  it("finds a toggle outside the subgraph a loader lives in", async () => {
    const { app } = await import(APP_MODULE);
    const { root, loader, toggle } = createLoaderInsideGraph();
    app.graph = root;

    expect(utils.getConnectedTriggerToggleNodes(loader)).toEqual([toggle]);
  });

  it("finds a toggle inside the subgraph a loader points at", async () => {
    const { app } = await import(APP_MODULE);
    const { root, loader } = createToggleInsideGraph();
    app.graph = root;

    const marks = (node) => node;
    const found = utils.getConnectedTriggerToggleNodes(loader);
    expect(found).toHaveLength(1);
    expect(found[0].comfyClass).toBe(TWT_CLASS);
    expect(marks(found[0]).id).toBe(10);
  });

  it("resolves a LORA_STACK chain fed through a subgraph input", async () => {
    const { app } = await import(APP_MODULE);
    const { root, loader, cycler } = createUpstreamAcrossGraph();
    app.graph = root;

    expect(utils.getConnectedInputLoraChainNodes(loader)).toEqual([cycler]);
    expect(Array.from(utils.collectActiveLorasFromChain(loader))).toEqual([
      "Illustrious/realistic/114558v4df2fsdf5",
    ]);
  });

  it("keeps same-graph links working", async () => {
    const { app } = await import(APP_MODULE);
    const toggle = {
      id: 55,
      comfyClass: TWT_CLASS,
      widgets: [],
      inputs: [{ name: "trigger_words", type: "string", link: 123 }],
      outputs: [],
    };
    const loader = {
      id: 56,
      comfyClass: LOADER_CLASS,
      widgets: [{ name: "loras", value: [] }],
      inputs: [],
      outputs: [{ name: "trigger_words", type: "STRING", links: [123] }],
    };
    const root = createGraph("root", [toggle, loader], [link(123, 56, 2, 55, 3)]);
    app.graph = root;

    expect(utils.getConnectedTriggerToggleNodes(loader)).toEqual([toggle]);
  });
});
