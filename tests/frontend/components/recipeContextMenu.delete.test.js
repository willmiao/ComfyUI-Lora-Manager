import { describe, it, beforeAll, expect, vi } from 'vitest';

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({
  showToast: vi.fn(),
  copyToClipboard: vi.fn(),
  sendLoraToWorkflow: vi.fn(),
  sendImageToWorkflow: vi.fn(),
}));

vi.mock('../../../static/js/utils/storageHelpers.js', () => ({
  setSessionItem: vi.fn(),
  removeSessionItem: vi.fn(),
}));

vi.mock('../../../static/js/api/recipeApi.js', () => ({
  updateRecipeMetadata: vi.fn(),
}));

vi.mock('../../../static/js/state/index.js', () => ({
  state: { virtualScroller: { items: [] } },
}));

vi.mock('../../../static/js/managers/MoveManager.js', () => ({
  moveManager: { showMoveModal: vi.fn() },
}));

vi.mock('../../../static/js/components/ContextMenu/ModelContextMenuMixin.js', () => ({
  ModelContextMenuMixin: {
    handleCommonMenuActions: vi.fn(() => false),
    initNSFWSelector: vi.fn(),
  },
}));

let RecipeContextMenu;

beforeAll(async () => {
  ({ RecipeContextMenu } = await import(
    '../../../static/js/components/ContextMenu/RecipeContextMenu.js'
  ));
});

function buildMenu() {
  const menu = Object.create(RecipeContextMenu.prototype);
  menu.currentCard = document.createElement('div');
  menu.currentCard.className = 'model-card';
  menu.currentCard.dataset.id = 'recipe-1';
  menu.currentCard.dataset.filepath = '/recipes/r1.json';
  return menu;
}

describe('RecipeContextMenu delete action', () => {
  it('triggers the card delete flow even though the header has no trash icon', () => {
    const showDeleteConfirmation = vi.fn();
    const menu = buildMenu();
    menu.currentCard._recipeCardInstance = { showDeleteConfirmation };

    expect(menu.currentCard.querySelector('.fa-trash')).toBeNull();

    menu.handleMenuAction('delete');

    expect(showDeleteConfirmation).toHaveBeenCalledTimes(1);
  });
});
