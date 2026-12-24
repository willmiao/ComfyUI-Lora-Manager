import { describe, it, beforeEach, afterEach, expect, vi } from 'vitest';

const {
  RECIPE_CARD_MODULE,
  UI_HELPERS_MODULE,
  RECIPE_API_MODULE,
  MODEL_CARD_MODULE,
  MODAL_MANAGER_MODULE,
  STATE_MODULE,
  BULK_MANAGER_MODULE,
  CONSTANTS_MODULE,
  I18N_MODULE,
  UNDO_HELPERS_MODULE,
} = vi.hoisted(() => ({
  RECIPE_CARD_MODULE: new URL('../../../static/js/components/RecipeCard.js', import.meta.url).pathname,
  UI_HELPERS_MODULE: new URL('../../../static/js/utils/uiHelpers.js', import.meta.url).pathname,
  RECIPE_API_MODULE: new URL('../../../static/js/api/recipeApi.js', import.meta.url).pathname,
  MODEL_CARD_MODULE: new URL('../../../static/js/components/shared/ModelCard.js', import.meta.url).pathname,
  MODAL_MANAGER_MODULE: new URL('../../../static/js/managers/ModalManager.js', import.meta.url).pathname,
  STATE_MODULE: new URL('../../../static/js/state/index.js', import.meta.url).pathname,
  BULK_MANAGER_MODULE: new URL('../../../static/js/managers/BulkManager.js', import.meta.url).pathname,
  CONSTANTS_MODULE: new URL('../../../static/js/utils/constants.js', import.meta.url).pathname,
  I18N_MODULE: new URL('../../../static/js/utils/i18nHelpers.js', import.meta.url).pathname,
  UNDO_HELPERS_MODULE: new URL('../../../static/js/utils/undoHelpers.js', import.meta.url).pathname,
}));

const showToastMock = vi.fn();
const copyToClipboardMock = vi.fn();
const clickHandlerMock = vi.fn();
const translateMock = vi.fn((key, params, fallback) => (typeof fallback === 'string' ? fallback : key));

vi.mock(UI_HELPERS_MODULE, () => ({
  showToast: showToastMock,
  showActionToast: vi.fn(),
  copyToClipboard: copyToClipboardMock,
  sendLoraToWorkflow: vi.fn(),
}));

vi.mock(RECIPE_API_MODULE, () => ({
  updateRecipeMetadata: vi.fn(),
}));

vi.mock(MODEL_CARD_MODULE, () => ({
  configureModelCardVideo: vi.fn(),
}));

vi.mock(MODAL_MANAGER_MODULE, () => ({
  modalManager: {
    showModal: vi.fn(),
    closeModal: vi.fn(),
  },
}));

vi.mock(STATE_MODULE, () => ({
  state: {
    global: { settings: {} },
    settings: {},
    virtualScroller: { removeItemByFilePath: vi.fn() },
  },
  getCurrentPageState: vi.fn(() => ({})),
}));

vi.mock(BULK_MANAGER_MODULE, () => ({
  bulkManager: {},
}));

vi.mock(CONSTANTS_MODULE, () => ({
  NSFW_LEVELS: {},
  getBaseModelAbbreviation: vi.fn((label) => label),
  getMatureBlurThreshold: vi.fn(() => 10),
}));

vi.mock(I18N_MODULE, () => ({
  translate: translateMock,
}));

vi.mock(UNDO_HELPERS_MODULE, () => ({
  handleUndoDelete: vi.fn(),
}));

function buildRecipe() {
  return {
    id: 'recipe-1',
    file_path: '/recipes/r1.json',
    title: 'Copy Syntax Recipe',
    file_url: '/preview.png',
    preview_nsfw_level: 0,
    created_date: '2024-01-01',
    base_model: 'SDXL',
    loras: [],
  };
}

async function createCard() {
  const { RecipeCard } = await import(RECIPE_CARD_MODULE);
  return new RecipeCard(buildRecipe(), clickHandlerMock);
}

async function flushPromises() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('RecipeCard header actions', () => {
  beforeEach(() => {
    showToastMock.mockReset();
    copyToClipboardMock.mockReset();
    clickHandlerMock.mockReset();
    translateMock.mockClear();
  });

  afterEach(() => {
    delete global.fetch;
    document.body.innerHTML = '';
  });

  it('replaces the delete action with a copy recipe syntax action', async () => {
    const card = await createCard();
    const actions = card.element.querySelector('.card-actions');

    expect(actions.querySelector('.fa-trash')).toBeNull();

    const copyIcon = actions.querySelector('.fa-copy');
    expect(copyIcon).not.toBeNull();
    expect(copyIcon.title).toBe('Copy Recipe Syntax');
  });

  it('copies the recipe syntax without opening the recipe', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, syntax: '<lora:foo:1>' }),
    });

    const card = await createCard();
    card.element.querySelector('.fa-copy').click();
    await flushPromises();

    expect(global.fetch).toHaveBeenCalledWith('/api/lm/recipe/recipe-1/syntax');
    expect(copyToClipboardMock).toHaveBeenCalledWith(
      '<lora:foo:1>',
      'Recipe syntax copied to clipboard'
    );
    expect(clickHandlerMock).not.toHaveBeenCalled();
  });

  it('shows the copy failure toast when the syntax request fails', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('network down'));

    const card = await createCard();
    card.element.querySelector('.fa-copy').click();
    await flushPromises();

    expect(showToastMock).toHaveBeenCalledWith(
      'toast.recipes.copyFailed',
      { message: 'network down' },
      'error'
    );
  });

  it('opens the existing context-menu event flow without opening the recipe', async () => {
    const card = await createCard();
    const contextMenuSpy = vi.fn((event) => event.preventDefault());
    card.element.addEventListener('contextmenu', contextMenuSpy);

    card.element.querySelector('[data-card-context-menu]').click();

    expect(contextMenuSpy).toHaveBeenCalledTimes(1);
    expect(clickHandlerMock).not.toHaveBeenCalled();
  });
});
