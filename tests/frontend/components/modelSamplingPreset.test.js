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

function widget(name, value, options = {}) {
  return { name, value, callback: null, options };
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
      widget('sampler_name', 'euler', { values: ['euler', 'er_sde', 'dpmpp_2m'] }),
      widget('scheduler', 'normal', { values: ['normal', 'beta'] }),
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
    sampling.widgets.find((item) => item.name === 'preset').value = 'custom';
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
    sampling.widgets.find((item) => item.name === 'preset').value = 'custom';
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

  it('stores a recommended edit as an override instead of switching preset mode', async () => {
    vi.useFakeTimers();
    const { sampling } = makeGraph();
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    api.fetchApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        recommended: { overrides: { steps: 25 } },
        custom: null,
      }),
    });

    const steps = sampling.widgets.find((item) => item.name === 'steps');
    steps.callback(25);
    const cfg = sampling.widgets.find((item) => item.name === 'cfg');
    cfg.callback(2.5);
    expect(sampling.widgets.find((item) => item.name === 'preset').value).toBe('recommended');

    await vi.advanceTimersByTimeAsync(600);

    const [url, options] = api.fetchApi.mock.calls[0];
    expect(url).toBe('/api/lm/checkpoints/sampling-presets/overrides');
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body)).toEqual({
      name: 'folder/model.safetensors',
      overrides: { steps: 25, cfg: 2.5 },
    });
    expect(sampling.__lmSamplingOverrides).toEqual({ steps: 25, cfg: 2.5 });
    expect(sampling.__lmSamplingSaveButton.label).toBe('✓ Updated');
    expect(sampling.__lmSamplingSaveButton.disabled).toBe(true);

    await vi.advanceTimersByTimeAsync(1800);
    expect(sampling.__lmSamplingSaveButton.label).toBe('Restore recommended');
    expect(sampling.__lmSamplingSaveButton.disabled).toBe(false);
    sampling.onRemoved();
    vi.useRealTimers();
  });

  it('keeps the widget values and reports a model without a recommendation', async () => {
    const { sampling } = makeGraph();
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    api.fetchApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        recommended: { values: {}, overrides: {} },
        custom: null,
      }),
    });

    await applySelectedPreset(sampling);

    expect(sampling.widgets.find((item) => item.name === 'steps').value).toBe(20);
    expect(sampling.__lmSamplingStatusWidget.value).toContain(
      'No recommended sampling preset',
    );
    sampling.onRemoved();
  });

  it('never writes an uninstalled sampler into the widget', async () => {
    const { sampling } = makeGraph();
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    api.fetchApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        recommended: {
          values: { steps: 8, sampler: 'multistep/res_3m', scheduler: 'res_3m' },
        },
        custom: null,
      }),
    });

    await applySelectedPreset(sampling);

    expect(sampling.widgets.find((item) => item.name === 'sampler_name').value).toBe('euler');
    expect(sampling.widgets.find((item) => item.name === 'scheduler').value).toBe('normal');
    const status = sampling.__lmSamplingStatusWidget.value;
    expect(status).toContain('multistep/res_3m');
    expect(status).toContain('not installed');
    expect(status.startsWith('⚠')).toBe(true);
    expect(app.extensionManager.toast.add).toHaveBeenCalledTimes(1);
    expect(app.extensionManager.toast.add.mock.calls[0][0].severity).toBe('warn');
    sampling.onRemoved();
  });

  it('resolves a category alias when the unprefixed sampler is installed', async () => {
    const { sampling } = makeGraph();
    sampling.widgets
      .find((item) => item.name === 'sampler_name')
      .options.values.push('res_3m');
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    api.fetchApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        recommended: {
          values: { steps: 8, sampler: 'multistep/res_3m', scheduler: 'normal' },
        },
        custom: null,
      }),
    });

    await applySelectedPreset(sampling);

    expect(sampling.widgets.find((item) => item.name === 'sampler_name').value).toBe('res_3m');
    const status = sampling.__lmSamplingStatusWidget.value;
    expect(status).toContain('→ res_3m');
    expect(app.extensionManager.toast.add).not.toHaveBeenCalled();
    sampling.onRemoved();
  });

  it('keeps an uninstalled current value instead of guessing the first option', async () => {
    const { sampling } = makeGraph();
    sampling.widgets.find((item) => item.name === 'sampler_name').value = 'bogus';
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    api.fetchApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        recommended: { values: { sampler: 'multistep/res_3m' } },
        custom: null,
      }),
    });

    await applySelectedPreset(sampling);

    expect(sampling.widgets.find((item) => item.name === 'sampler_name').value).toBe('bogus');
    const status = sampling.__lmSamplingStatusWidget.value;
    expect(status).toContain('kept bogus');
    expect(app.extensionManager.toast.add).toHaveBeenCalledTimes(1);
    sampling.onRemoved();
  });

  it('offers Restore recommended while overrides exist', async () => {
    const { sampling } = makeGraph();
    function NodeType() {}
    extension.beforeRegisterNodeDef(NodeType, { name: sampling.comfyClass });
    NodeType.prototype.onNodeCreated.call(sampling);
    api.fetchApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        recommended: {
          values: { steps: 25, cfg: 1, sampler: 'euler', scheduler: 'normal' },
          overrides: { steps: 25 },
        },
        custom: null,
      }),
    });

    await applySelectedPreset(sampling);
    const button = sampling.__lmSamplingSaveButton;
    expect(button.label).toBe('Restore recommended');
    expect(button.disabled).toBe(false);

    const saveCallback = sampling.addWidget.mock.calls[0][3];
    saveCallback();
    await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledTimes(2));
    const [url, options] = api.fetchApi.mock.calls[1];
    expect(url).toBe('/api/lm/checkpoints/sampling-presets/overrides');
    expect(JSON.parse(options.body)).toMatchObject({ reset: true });
    sampling.onRemoved();
  });
});
