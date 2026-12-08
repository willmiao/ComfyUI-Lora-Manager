import { beforeEach, describe, expect, it, vi } from 'vitest';

const { MODULE, STATE_MODULE, TOAST_MODULE, I18N_MODULE, updateSingleItem, showToast, sendGenParamsToWorkflow } = vi.hoisted(() => ({
  MODULE: new URL('../../../static/js/components/shared/SamplingPresetSection.js', import.meta.url).pathname,
  STATE_MODULE: new URL('../../../static/js/state/index.js', import.meta.url).pathname,
  TOAST_MODULE: new URL('../../../static/js/utils/uiHelpers.js', import.meta.url).pathname,
  I18N_MODULE: new URL('../../../static/js/utils/i18nHelpers.js', import.meta.url).pathname,
  updateSingleItem: vi.fn(),
  showToast: vi.fn(),
  sendGenParamsToWorkflow: vi.fn(),
}));

vi.mock(STATE_MODULE, () => ({
  state: { virtualScroller: { updateSingleItem } },
}));
vi.mock(TOAST_MODULE, () => ({ showToast, sendGenParamsToWorkflow }));
vi.mock(I18N_MODULE, () => ({
  translate: vi.fn((key, params, fallback) => Object.entries(params || {}).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, value),
    fallback,
  )),
}));

const OPTIONS_URL = '/api/lm/checkpoints/sampling-preset-options';
const OVERRIDES_URL = '/api/lm/checkpoints/sampling-presets/overrides';

function response(data, ok = true) {
  return { ok, json: vi.fn().mockResolvedValue(data) };
}

function installedOptions() {
  return {
    success: true,
    samplers: ['euler', 'er_sde', 'dpmpp_2m', 'pack_sampler'],
    schedulers: ['normal', 'beta', 'karras'],
  };
}

function recommendedResponse(extra = {}) {
  return {
    success: true,
    recommended: {
      values: { steps: 8, cfg: 1, sampler: 'er_sde', scheduler: 'beta' },
      inferred: { steps: 8, cfg: 1, sampler: 'er_sde', scheduler: 'beta' },
      overrides: {},
      status: 'available',
      example_count: 4,
      examples_with_metadata: 4,
    },
    custom: null,
    ...extra,
  };
}

function overriddenResponse() {
  return {
    success: true,
    recommended: {
      values: { steps: 12, cfg: 1, sampler: 'er_sde', scheduler: 'beta' },
      inferred: { steps: 8, cfg: 1, sampler: 'er_sde', scheduler: 'beta' },
      overrides: { steps: 12 },
      status: 'available',
      example_count: 4,
      examples_with_metadata: 4,
    },
    custom: null,
  };
}

describe('SamplingPresetSection', () => {
  let renderSamplingPresetSection;
  let setupSamplingPresetSection;

  beforeEach(async () => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
    vi.resetModules();
    global.fetch = vi.fn();
    ({ renderSamplingPresetSection, setupSamplingPresetSection } = await import(MODULE));
  });

  function mockFetch(payload, { ok = true } = {}) {
    global.fetch.mockImplementation((url) => {
      if (String(url).includes('sampling-preset-options')) {
        return Promise.resolve(response(installedOptions()));
      }
      return Promise.resolve(response(payload, ok));
    });
  }

  function mount(model = { file_path: '/models/model.safetensors' }) {
    document.body.innerHTML = `<div id="modelModal">${renderSamplingPresetSection()}</div>`;
    return { model, controller: setupSamplingPresetSection(model) };
  }

  it('loads the inferred recommended preset into editable fields', async () => {
    mockFetch(recommendedResponse());
    mount();

    await vi.waitFor(() => {
      expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8');
    });
    expect(document.querySelector('[data-sampling-field="cfg"]').value).toBe('1');
    expect(document.querySelector('[data-sampling-field="sampler"]').value).toBe('er_sde');
    expect(document.querySelector('[data-sampling-field="scheduler"]').value).toBe('beta');
    expect(document.querySelector('[data-sampling-field="steps"]').classList.contains('is-hidden')).toBe(false);
    expect(document.querySelector('[data-sampling-field="steps"]').disabled).toBe(false);
    expect(document.querySelector('[data-restore-field="steps"]').classList.contains('is-hidden')).toBe(true);
    expect(document.querySelector('[data-sampling-source]').textContent).toBe('Inferred from sampling metadata in 4 example images');
  });

  it('lists the samplers installed in this ComfyUI instead of a fixed list', async () => {
    mockFetch(recommendedResponse());
    mount();

    await vi.waitFor(() => {
      const options = [...document.querySelectorAll('[data-sampling-field="sampler"] option')]
        .map((option) => option.value);
      expect(options).toContain('pack_sampler');
    });
  });

  it('uses dropdowns and preserves non-standard saved sampler and scheduler values', async () => {
    const custom = {
      steps: 20,
      cfg: 5,
      sampler: 'custom_sampler',
      scheduler: 'custom_scheduler',
    };
    mockFetch(recommendedResponse({ custom }));
    mount({
      file_path: '/models/model.safetensors',
      sampling_presets: { custom },
    });
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8'));

    document.querySelector('[data-preset-mode="custom"]').click();
    const sampler = document.querySelector('[data-sampling-field="sampler"]');
    const scheduler = document.querySelector('[data-sampling-field="scheduler"]');
    expect(sampler.tagName).toBe('SELECT');
    expect(sampler.value).toBe('custom_sampler');
    expect(scheduler.value).toBe('custom_scheduler');
    expect([...sampler.options].map((option) => option.value)).toContain('euler');
    expect(sampler.closest('.lm-select')?.querySelector('.lm-select-trigger')?.textContent)
      .toContain('custom_sampler');

    sampler.value = 'dpmpp_2m';
    sampler.dispatchEvent(new Event('change'));
    scheduler.value = 'karras';
    scheduler.dispatchEvent(new Event('change'));

    expect(document.querySelector('[data-sampling-save]').disabled).toBe(false);
  });

  it('saves only the edited recommended fields as overrides', async () => {
    mockFetch(recommendedResponse());
    const { model } = mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8'));

    const steps = document.querySelector('[data-sampling-field="steps"]');
    steps.value = '12';
    steps.dispatchEvent(new Event('input'));

    mockFetch(overriddenResponse());
    document.querySelector('[data-sampling-save]').click();

    await vi.waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      OVERRIDES_URL,
      expect.objectContaining({ method: 'PUT' }),
    ));
    const [, options] = global.fetch.mock.calls.find(([url]) => url === OVERRIDES_URL);
    expect(JSON.parse(options.body)).toEqual({
      file_path: model.file_path,
      overrides: { steps: 12 },
    });
    await vi.waitFor(() => expect(model.sampling_presets?.overrides).toEqual({ steps: 12 }));
    expect(document.querySelector('[data-sampling-source]').textContent).toContain('Edited fields: 1');
  });

  it('restores one overridden field back to the inferred value', async () => {
    mockFetch(overriddenResponse());
    mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('12'));

    const restore = document.querySelector('[data-restore-field="steps"]');
    expect(restore.classList.contains('is-hidden')).toBe(false);
    expect(restore.title).toBe('Restore inferred value: 8');

    mockFetch(recommendedResponse());
    restore.click();

    await vi.waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      OVERRIDES_URL,
      expect.objectContaining({ method: 'PUT' }),
    ));
    const [, options] = global.fetch.mock.calls.find(([url]) => url === OVERRIDES_URL);
    expect(JSON.parse(options.body)).toMatchObject({ overrides: { steps: null } });
  });

  it('restores every override at once', async () => {
    mockFetch(overriddenResponse());
    mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('12'));

    const restoreAll = document.querySelector('[data-sampling-restore]');
    expect(restoreAll.classList.contains('is-hidden')).toBe(false);

    mockFetch(recommendedResponse());
    restoreAll.click();

    await vi.waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      OVERRIDES_URL,
      expect.objectContaining({ method: 'PUT' }),
    ));
    const [, options] = global.fetch.mock.calls.find(([url]) => url === OVERRIDES_URL);
    expect(JSON.parse(options.body)).toMatchObject({ reset: true });
  });

  it('explains when examples have no sampling parameters and disables sending', async () => {
    mockFetch({
      success: true,
      recommended: {
        values: {},
        inferred: {},
        overrides: {},
        status: 'no_sampling_metadata',
        example_count: 3,
        examples_with_metadata: 2,
      },
      custom: null,
    });
    mount();

    await vi.waitFor(() => expect(document.querySelector('[data-sampling-source]').textContent).toBe(
      'Example images do not contain sampling parameters',
    ));
    expect(document.querySelector('[data-sampling-send]').disabled).toBe(true);
  });

  it('sends the merged recommended preset', async () => {
    mockFetch(overriddenResponse());
    const { controller } = mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('12'));

    document.querySelector('[data-sampling-send]').click();

    expect(sendGenParamsToWorkflow).toHaveBeenCalledWith({
      steps: 12,
      cfg: 1,
      sampler: 'er_sde',
      scheduler: 'beta',
    });
    expect(controller.selectedValues()).toEqual({
      steps: 12,
      cfg: 1,
      sampler: 'er_sde',
      scheduler: 'beta',
    });
  });

  it('does not mutate the saved custom preset while editing a draft', async () => {
    const saved = { steps: 30, cfg: 4, sampler: 'euler', scheduler: 'normal' };
    mockFetch(recommendedResponse({ custom: saved }));
    const { model } = mount({ file_path: '/models/model.safetensors', sampling_presets: { custom: saved } });
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8'));

    document.querySelector('[data-preset-mode="custom"]').click();
    const steps = document.querySelector('[data-sampling-field="steps"]');
    steps.value = '99';
    steps.dispatchEvent(new Event('input'));

    document.querySelector('[data-preset-mode="recommended"]').click();
    document.querySelector('[data-preset-mode="custom"]').click();

    expect(saved.steps).toBe(30);
    expect(steps.value).toBe('30');
    expect(model.sampling_presets.custom.steps).toBe(30);
  });

  it('removes the portalled dropdown menus when the section is destroyed', async () => {
    mockFetch(recommendedResponse());
    const { controller } = mount();
    await vi.waitFor(() => expect(global.fetch).toHaveBeenCalled());

    expect(document.querySelectorAll('.lm-select-menu').length).toBe(2);
    controller.destroy();
    expect(document.querySelectorAll('.lm-select-menu').length).toBe(0);
    expect(document.querySelectorAll('.lm-select').length).toBe(0);
  });

  it('creates a custom preset from the current values and updates model state', async () => {
    mockFetch(recommendedResponse());
    const { model } = mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8'));

    document.querySelector('[data-preset-mode="custom"]').click();
    const steps = document.querySelector('[data-sampling-field="steps"]');
    steps.value = '10';
    steps.dispatchEvent(new Event('input'));

    mockFetch({
      success: true,
      name: 'model.safetensors',
      custom: { steps: 10, cfg: 1, sampler: 'er_sde', scheduler: 'beta' },
    });
    document.querySelector('[data-sampling-save]').click();

    await vi.waitFor(() => expect(updateSingleItem).toHaveBeenCalled());
    const [url, options] = global.fetch.mock.calls.find(
      ([callUrl]) => String(callUrl).endsWith('/sampling-presets/custom'),
    );
    expect(url).toBe('/api/lm/checkpoints/sampling-presets/custom');
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body)).toEqual({
      file_path: model.file_path,
      preset: { steps: 10, cfg: 1, sampler: 'er_sde', scheduler: 'beta' },
    });
    expect(model.sampling_presets.custom.steps).toBe(10);
    expect(updateSingleItem).toHaveBeenCalledWith(model.file_path, {
      sampling_presets: model.sampling_presets,
    });
    expect(document.querySelector('[data-sampling-save]').dataset.state).toBe('success');
  });
});
