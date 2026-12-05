import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  MODULE,
  APP_MODULE,
  API_MODULE,
  UTILS_MODULE,
  app,
  api,
  registerExtension,
} = vi.hoisted(() => ({
  MODULE: new URL('../../../web/comfyui/model_sampling_preset.js', import.meta.url).pathname,
  APP_MODULE: new URL('../../../scripts/app.js', import.meta.url).pathname,
  API_MODULE: new URL('../../../scripts/api.js', import.meta.url).pathname,
  UTILS_MODULE: new URL('../../../web/comfyui/utils.js', import.meta.url).pathname,
  app: { extensionManager: { toast: { add: vi.fn() } }, graph: {} },
  api: { fetchApi: vi.fn(), addEventListener: vi.fn() },
  registerExtension: vi.fn(),
}));

vi.mock(APP_MODULE, () => ({ app: { ...app, registerExtension } }));
vi.mock(API_MODULE, () => ({ api }));
vi.mock(UTILS_MODULE, () => ({
  getAllGraphNodes: vi.fn(() => globalThis.__samplingNodes || []),
  getLinkFromGraph: vi.fn((graph, linkId) => graph?.links?.[linkId] || null),
  getWidgetByName: vi.fn((node, name) => node.widgets?.find((widget) => widget.name === name) || null),
}));

function widget(name, value) {
  return { name, value, callback: null };
}

function makeGraph() {
  const loader = {
    id: 1,
    comfyClass: 'Checkpoint Loader (LoraManager)',
    inputs: [],
    widgets: [widget('ckpt_name', 'folder/model.safetensors')],
  };
  const sampling = {
    id: 2,
    comfyClass: 'Model Sampling Preset (LoraManager)',
    inputs: [{ name: 'model', type: 'MODEL', link: 99 }],
    widgets: [
      widget('preset', 'recommended'),
      widget('steps', 20),
      widget('cfg', 7),
      widget('sampler_name', 'euler'),
      widget('scheduler', 'normal'),
    ],
    addWidget: vi.fn(() => ({ serialize: true })),
    setDirtyCanvas: vi.fn(),
  };
  const graph = {
    links: { 99: { origin_id: 1 } },
    getNodeById: (id) => id === 1 ? loader : sampling,
  };
  loader.graph = graph;
  sampling.graph = graph;
  globalThis.__samplingNodes = [{ node: sampling, graph }];
  return { loader, sampling, graph };
}

describe('model sampling preset frontend', () => {
  let extension;
  let registeredExtension;
  let resolveSourceModelName;
  let applySelectedPreset;

  beforeEach(async () => {
    registeredExtension ||= registerExtension.mock.calls[0]?.[0];
    vi.clearAllMocks();
    delete globalThis.__samplingNodes;
    ({ resolveSourceModelName, applySelectedPreset } = await import(MODULE));
    registeredExtension ||= registerExtension.mock.calls[0]?.[0];
    extension = registeredExtension;
  });

  it('resolves the model name from the upstream loader widget', () => {
    const { sampling } = makeGraph();
    expect(resolveSourceModelName(sampling)).toBe('folder/model.safetensors');
  });

  it('does not treat a randomized loader selection as a fixed model', () => {
    const { loader, sampling } = makeGraph();
    loader.widgets.push(widget('control_after_generate', 'randomize'));
    expect(resolveSourceModelName(sampling)).toBe('');
  });

  it('fills available fields from the selected recommended preset', async () => {
    const { sampling } = makeGraph();
    api.fetchApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        recommended: { values: { steps: 8, cfg: 1 } },
        custom: null,
      }),
    });

    await applySelectedPreset(sampling);

    expect(sampling.widgets.find((item) => item.name === 'steps').value).toBe(8);
    expect(sampling.widgets.find((item) => item.name === 'cfg').value).toBe(1);
    expect(sampling.widgets.find((item) => item.name === 'sampler_name').value).toBe('euler');
    expect(sampling.widgets.find((item) => item.name === 'scheduler').value).toBe('normal');
  });

  it('mirrors executed values only while a dynamic preset is selected', () => {
    const { sampling } = makeGraph();
    extension.setup();
    const listener = api.addEventListener.mock.calls.find(
      ([name]) => name === 'lm_model_sampling_preset'
    )[1];
    const event = {
      detail: {
        id: 2,
        file_path: '/models/folder/model.safetensors',
        model_name: 'folder/model.safetensors',
        values: { steps: 8, cfg: 1, sampler_name: 'er_sde', scheduler: 'beta' },
      },
    };

    listener(event);
    expect(sampling.widgets.find((item) => item.name === 'steps').value).toBe(8);
    expect(sampling.__lmLastSamplingExecution.file_path).toBe('/models/folder/model.safetensors');

    sampling.widgets.find((item) => item.name === 'preset').value = 'manual';
    sampling.widgets.find((item) => item.name === 'steps').value = 12;
    listener(event);
    expect(sampling.widgets.find((item) => item.name === 'steps').value).toBe(12);
  });

  it('shows immediate busy feedback and a temporary Saved label without a success toast', async () => {
    const { sampling } = makeGraph();
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    const saveCallback = sampling.addWidget.mock.calls[0][3];
    let resolveRequest;
    api.fetchApi.mockReturnValue(new Promise((resolve) => { resolveRequest = resolve; }));

    saveCallback();
    expect(sampling.__lmSamplingSaveButton.label).toBe('Saving…');
    expect(sampling.__lmSamplingSaveButton.disabled).toBe(true);
    expect(sampling.__lmSamplingSaveButton.options.disabled).toBe(true);

    resolveRequest({
      ok: true,
      json: async () => ({ success: true, name: 'folder/model.safetensors' }),
    });
    await vi.waitFor(() => expect(sampling.__lmSamplingSaveButton.label).toBe('✓ Saved'));
    expect(app.extensionManager.toast.add).not.toHaveBeenCalled();
    sampling.onRemoved();
  });

  it('shows Save Failed and keeps the detailed error toast on failure', async () => {
    const { sampling } = makeGraph();
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    const saveCallback = sampling.addWidget.mock.calls[0][3];
    api.fetchApi.mockResolvedValue({
      ok: false,
      json: async () => ({ success: false, error: 'Model is ambiguous' }),
    });

    saveCallback();

    await vi.waitFor(() => expect(sampling.__lmSamplingSaveButton.label).toBe('Save Failed'));
    expect(app.extensionManager.toast.add).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'error',
      detail: 'Model is ambiguous',
    }));
    sampling.onRemoved();
  });

  it('keeps save-button pointer events from bubbling into node selection', () => {
    const { sampling } = makeGraph();
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    const saveButton = sampling.__lmSamplingSaveButton;
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    const canvas = { setDirty: vi.fn(), processSelect: vi.fn() };
    const pointer = {};

    saveButton.options.onPointerdown(event);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(saveButton.onPointerDown(pointer, sampling, canvas)).toBe(true);

    saveButton.disabled = true;
    pointer.onClick(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(2);
    expect(canvas.processSelect).not.toHaveBeenCalled();
    expect(api.fetchApi).not.toHaveBeenCalled();
    sampling.onRemoved();
  });

  it('switches to Manual when the user edits a preset-filled value', () => {
    const { sampling } = makeGraph();
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);

    const steps = sampling.widgets.find((item) => item.name === 'steps');
    steps.callback(25);

    expect(sampling.widgets.find((item) => item.name === 'preset').value).toBe('manual');
    expect(sampling.addWidget).toHaveBeenCalledWith(
      'button',
      'Save as Custom Preset',
      null,
      expect.any(Function),
    );
  });
});
