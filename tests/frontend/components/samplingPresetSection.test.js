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

function response(data, ok = true) {
  return { ok, json: vi.fn().mockResolvedValue(data) };
}

function recommendedResponse() {
  return {
    success: true,
    recommended: {
      values: { steps: 8, cfg: 1, sampler: 'er_sde', scheduler: 'beta' },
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
    global.fetch = vi.fn();
    ({ renderSamplingPresetSection, setupSamplingPresetSection } = await import(MODULE));
  });

  function mount(model = { file_path: '/models/model.safetensors' }) {
    document.body.innerHTML = `<div id="modelModal">${renderSamplingPresetSection()}</div>`;
    return { model, controller: setupSamplingPresetSection(model) };
  }

  it('loads and displays the inferred recommended preset', async () => {
    global.fetch.mockResolvedValue(response(recommendedResponse()));
    mount();

    await vi.waitFor(() => {
      expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8');
    });
    expect(document.querySelector('[data-sampling-field="cfg"]').value).toBe('1');
    expect(document.querySelector('[data-sampling-field="sampler"]').value).toBe('er_sde');
    expect(document.querySelector('[data-sampling-field="scheduler"]').value).toBe('beta');
    expect(document.querySelector('[data-sampling-value="steps"]').textContent).toBe('8');
    expect(document.querySelector('[data-sampling-field="steps"]').classList.contains('is-hidden')).toBe(true);
    expect(document.querySelector('[data-sampling-field="steps"]').disabled).toBe(false);
    expect(document.querySelector('[data-sampling-field="sampler"]').closest('.lm-select')
      .classList.contains('is-hidden')).toBe(true);
    expect(document.querySelector('[data-sampling-source]').textContent).toBe('Inferred from sampling metadata in 4 example images');
  });

  it('uses dropdowns and preserves non-standard saved sampler and scheduler values', async () => {
    const custom = {
      steps: 20,
      cfg: 5,
      sampler: 'custom_sampler',
      scheduler: 'custom_scheduler',
    };
    global.fetch.mockResolvedValue(response({ ...recommendedResponse(), custom }));
    const { controller } = mount({
      file_path: '/models/model.safetensors',
      sampling_presets: { custom },
    });
    await vi.waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    document.querySelector('[data-preset-mode="custom"]').click();
    const sampler = document.querySelector('[data-sampling-field="sampler"]');
    const scheduler = document.querySelector('[data-sampling-field="scheduler"]');
    expect(sampler.tagName).toBe('SELECT');
    expect(scheduler.tagName).toBe('SELECT');
    expect(sampler.value).toBe('custom_sampler');
    expect(scheduler.value).toBe('custom_scheduler');
    expect([...sampler.options].map((option) => option.value)).toContain('euler');
    expect([...scheduler.options].map((option) => option.value)).toContain('normal');
    expect(sampler.closest('.lm-select')?.querySelector('.lm-select-trigger')?.textContent)
      .toContain('custom_sampler');
    expect(scheduler.closest('.lm-select')?.querySelector('.lm-select-trigger')?.textContent)
      .toContain('custom_scheduler');
    expect(sampler.closest('.lm-select').classList.contains('is-hidden')).toBe(false);

    sampler.value = 'dpmpp_2m';
    sampler.dispatchEvent(new Event('change'));
    scheduler.value = 'karras';
    scheduler.dispatchEvent(new Event('change'));

    expect(controller.selectedValues()).toEqual({
      steps: 20,
      cfg: 5,
      sampler: 'dpmpp_2m',
      scheduler: 'karras',
    });
    expect(document.querySelector('[data-sampling-save]').disabled).toBe(false);
  });

  it('updates the sampler through the custom dropdown', async () => {
    global.fetch.mockResolvedValue(response(recommendedResponse()));
    const { controller } = mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8'));

    document.querySelector('[data-preset-mode="custom"]').click();
    const trigger = document.querySelector('.lm-select [data-sampling-field="sampler"]')
      .closest('.lm-select')
      .querySelector('.lm-select-trigger');
    trigger.click();

    const menu = trigger.getAttribute('aria-controls');
    const option = [...document.getElementById(menu).querySelectorAll('.lm-select-option')]
      .find((item) => item.textContent.trim() === 'dpmpp_2m');
    option.click();

    expect(controller.selectedValues().sampler).toBe('dpmpp_2m');
    expect(trigger.textContent).toContain('dpmpp_2m');
    expect(document.querySelector('[data-sampling-save]').disabled).toBe(false);
  });

  it('uses the Recommended action only to enter Custom editing', async () => {
    global.fetch.mockResolvedValue(response(recommendedResponse()));
    mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8'));

    document.querySelector('[data-sampling-save]').click();

    expect(document.querySelector('[data-preset-mode="custom"]').getAttribute('aria-pressed')).toBe('true');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-sampling-save]').title).toBe('Save');
    expect(document.querySelector('[data-sampling-save-icon]').classList.contains('fa-save')).toBe(true);
    expect(document.querySelector('[data-sampling-field="steps"]').classList.contains('is-hidden')).toBe(false);
    expect(document.querySelector('[data-sampling-value="steps"]').classList.contains('is-hidden')).toBe(true);
  });

  it('explains when examples have no sampling parameters and disables sending', async () => {
    global.fetch.mockResolvedValue(response({
      success: true,
      recommended: {
        values: {},
        status: 'no_sampling_metadata',
        example_count: 3,
        examples_with_metadata: 2,
      },
      custom: null,
    }));
    mount();

    await vi.waitFor(() => expect(document.querySelector('[data-sampling-source]').textContent).toBe(
      'Example images do not contain sampling parameters',
    ));
    expect(document.querySelector('[data-sampling-send]').disabled).toBe(true);
    expect(document.querySelector('[data-sampling-source]').textContent).not.toContain('Inferred');
  });

  it('sends the visible preset including its independent scheduler', async () => {
    global.fetch.mockResolvedValue(response(recommendedResponse()));
    const { controller } = mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8'));

    document.querySelector('[data-sampling-send]').click();

    expect(sendGenParamsToWorkflow).toHaveBeenCalledWith({
      steps: 8,
      cfg: 1,
      sampler: 'er_sde',
      scheduler: 'beta',
    });
    expect(controller.selectedValues()).toEqual({
      steps: 8,
      cfg: 1,
      sampler: 'er_sde',
      scheduler: 'beta',
    });
  });

  it('does not mutate the saved custom preset while editing a draft', async () => {
    const saved = { steps: 30, cfg: 4, sampler: 'euler', scheduler: 'normal' };
    global.fetch.mockResolvedValue(response({
      ...recommendedResponse(),
      custom: saved,
    }));
    const { model } = mount({ file_path: '/models/model.safetensors', sampling_presets: { custom: saved } });
    await vi.waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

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
    global.fetch.mockResolvedValue(response(recommendedResponse()));
    const { controller } = mount();
    await vi.waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));

    expect(document.querySelectorAll('.lm-select-menu').length).toBe(2);
    controller.destroy();
    expect(document.querySelectorAll('.lm-select-menu').length).toBe(0);
    expect(document.querySelectorAll('.lm-select').length).toBe(0);
  });

  it('creates a custom preset from the current values and updates model state', async () => {
    global.fetch
      .mockResolvedValueOnce(response(recommendedResponse()))
      .mockResolvedValueOnce(response({
        success: true,
        name: 'model.safetensors',
        custom: { steps: 10, cfg: 1, sampler: 'er_sde', scheduler: 'beta' },
      }));
    const { model } = mount();
    await vi.waitFor(() => expect(document.querySelector('[data-sampling-field="steps"]').value).toBe('8'));

    document.querySelector('[data-preset-mode="custom"]').click();
    const steps = document.querySelector('[data-sampling-field="steps"]');
    steps.value = '10';
    steps.dispatchEvent(new Event('input'));
    document.querySelector('[data-sampling-save]').click();

    await vi.waitFor(() => expect(updateSingleItem).toHaveBeenCalled());
    const [url, options] = global.fetch.mock.calls[1];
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
    expect(document.querySelector('[data-sampling-save-icon]').classList.contains('fa-check')).toBe(true);
  });
});
