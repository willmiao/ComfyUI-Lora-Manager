import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  MODAL_MODULE,
  API_FACTORY,
  UI_HELPERS_MODULE,
  MODAL_MANAGER_MODULE,
  SHOWCASE_MODULE,
  MODEL_VERSIONS_MODULE,
  RECIPE_TAB_MODULE,
  I18N_HELPERS_MODULE,
  API_CONFIG_MODULE,
} = vi.hoisted(() => ({
  MODAL_MODULE: new URL('../../../static/js/components/shared/ModelModal.js', import.meta.url).pathname,
  API_FACTORY: new URL('../../../static/js/api/modelApiFactory.js', import.meta.url).pathname,
  API_CONFIG_MODULE: new URL('../../../static/js/api/apiConfig.js', import.meta.url).pathname,
  UI_HELPERS_MODULE: new URL('../../../static/js/utils/uiHelpers.js', import.meta.url).pathname,
  MODAL_MANAGER_MODULE: new URL('../../../static/js/managers/ModalManager.js', import.meta.url).pathname,
  SHOWCASE_MODULE: new URL('../../../static/js/components/shared/showcase/ShowcaseView.js', import.meta.url).pathname,
  MODEL_VERSIONS_MODULE: new URL('../../../static/js/components/shared/ModelVersionsTab.js', import.meta.url).pathname,
  RECIPE_TAB_MODULE: new URL('../../../static/js/components/shared/RecipeTab.js', import.meta.url).pathname,
  I18N_HELPERS_MODULE: new URL('../../../static/js/utils/i18nHelpers.js', import.meta.url).pathname,
}));

vi.mock(API_CONFIG_MODULE, () => ({
  MODEL_TYPES: {
    LORA: 'loras',
    CHECKPOINT: 'checkpoints',
    EMBEDDING: 'embeddings',
  },
}));

vi.mock(UI_HELPERS_MODULE, () => ({
  showToast: vi.fn(),
  openCivitai: vi.fn(),
  sendLoraToWorkflow: vi.fn(),
  sendEmbeddingToWorkflow: vi.fn(),
  sendModelPathToWorkflow: vi.fn(),
  buildLoraSyntax: vi.fn(),
  copyToClipboard: vi.fn(),
}));

vi.mock(MODAL_MANAGER_MODULE, () => {
  const modalManager = {
    lastOnCloseCallback: null,
    showModal: vi.fn((id, html, _onTypeSpecific, onClose) => {
      modalManager.lastOnCloseCallback = onClose;
      document.body.innerHTML = `<div id="${id}">${html}</div>`;
    }),
    closeModal: vi.fn(),
  };
  return { modalManager };
});

vi.mock(SHOWCASE_MODULE, () => ({
  scrollToTop: vi.fn(),
  loadExampleImages: vi.fn(),
}));

vi.mock(MODEL_VERSIONS_MODULE, () => ({
  initVersionsTab: vi.fn(() => ({
    load: vi.fn().mockResolvedValue(undefined),
  })),
}));

vi.mock(RECIPE_TAB_MODULE, () => ({
  loadRecipesForModel: vi.fn(),
}));

vi.mock(I18N_HELPERS_MODULE, () => ({
  translate: vi.fn((_, __, fallback) => fallback || ''),
}));

vi.mock(API_FACTORY, () => ({
  getModelApiClient: vi.fn(),
}));

function makeModel(overrides = {}) {
  return {
    model_name: 'Usage Tips Model',
    file_path: 'models/usage-tips.safetensors',
    file_name: 'usage-tips.safetensors',
    sha256: 'b'.repeat(64),
    from_civitai: true,
    civitai: {},
    usage_tips: '{}',
    ...overrides,
  };
}

describe('Model modal usage tips dropdown', () => {
  let getModelApiClient;

  beforeEach(async () => {
    document.body.innerHTML = '';
    ({ getModelApiClient } = await import(API_FACTORY));
    getModelApiClient.mockReset();
    getModelApiClient.mockReturnValue({
      fetchModelMetadataWithStatus: vi.fn().mockResolvedValue({ metadata: {}, partial: false, offline: false }),
      saveModelMetadata: vi.fn().mockResolvedValue(undefined),
    });
  });

  async function renderModal(model = makeModel()) {
    const { showModelModal } = await import(MODAL_MODULE);
    await showModelModal(model, 'loras');
    return document.getElementById('modelModal');
  }

  function presetTrigger() {
    return document.querySelector('#preset-selector').closest('.lm-select')
      .querySelector('.lm-select-trigger');
  }

  it('renders the usage tips parameter select as a custom dropdown', async () => {
    const modal = await renderModal();
    const select = document.getElementById('preset-selector');

    expect(select.closest('.lm-select')).not.toBeNull();
    expect(presetTrigger().textContent).toContain('Add preset parameter...');
    expect(modal._usageTipsPresetDropdown).toBeTruthy();
    expect(document.querySelectorAll('.lm-select-menu').length).toBe(1);
  });

  it('updates the value input when a parameter is chosen from the menu', async () => {
    await renderModal();
    const select = document.getElementById('preset-selector');
    const valueInput = document.getElementById('preset-value');
    const addButton = document.querySelector('.add-preset-btn');

    presetTrigger().click();
    const options = [...document.querySelectorAll('.lm-select-option')];
    const strengthMin = options.find((option) => option.textContent.trim() === 'Strength Min');
    strengthMin.click();

    expect(select.value).toBe('strength_min');
    expect(valueInput.style.display).toBe('inline-block');
    expect(valueInput.type).toBe('number');
    expect(addButton.disabled).toBe(true);

    valueInput.value = '0.5';
    valueInput.dispatchEvent(new Event('input'));

    expect(addButton.disabled).toBe(false);
  });

  it('resets the trigger to the placeholder after adding a preset', async () => {
    const { getModelApiClient: getClient } = await import(API_FACTORY);
    const client = getClient();
    await renderModal();
    const select = document.getElementById('preset-selector');
    const valueInput = document.getElementById('preset-value');
    const addButton = document.querySelector('.add-preset-btn');

    presetTrigger().click();
    [...document.querySelectorAll('.lm-select-option')]
      .find((option) => option.textContent.trim() === 'Strength')
      .click();
    valueInput.value = '1';
    valueInput.dispatchEvent(new Event('input'));
    addButton.click();

    await vi.waitFor(() => expect(client.saveModelMetadata).toHaveBeenCalled());
    await vi.waitFor(() => expect(select.value).toBe(''));
    expect(presetTrigger().textContent).toContain('Add preset parameter...');
    expect(valueInput.style.display).toBe('none');
    expect(addButton.disabled).toBe(true);
  });

  it('destroys the previous dropdown menu when the modal is rerendered', async () => {
    await renderModal();
    expect(document.querySelectorAll('.lm-select-menu').length).toBe(1);

    await renderModal();

    expect(document.querySelectorAll('.lm-select-menu').length).toBe(1);
  });

  it('destroys the portalled menu through the modal close hook', async () => {
    const { modalManager } = await import(MODAL_MANAGER_MODULE);
    const modal = await renderModal();
    expect(modal._usageTipsPresetDropdown).toBeTruthy();
    expect(document.querySelectorAll('.lm-select-menu').length).toBe(1);

    modalManager.lastOnCloseCallback();

    expect(document.querySelectorAll('.lm-select-menu').length).toBe(0);
    expect(modal._usageTipsPresetDropdown).toBe(null);
  });
});
