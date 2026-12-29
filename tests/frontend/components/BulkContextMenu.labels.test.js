import { beforeEach, describe, expect, it, vi } from 'vitest';

const stateStub = {
  currentPageType: 'loras',
  selectedModels: new Set(['/models/a.safetensors']),
};
const bulkManagerStub = {
  actionConfig: {
    loras: { skipMetadataRefresh: true, setFavorite: false, deleteAll: true },
    checkpoints: { skipMetadataRefresh: true, setFavorite: false, deleteAll: true },
    recipes: { skipMetadataRefresh: false, setFavorite: false, deleteAll: true },
  },
  getMetadataCache: vi.fn(
    () => new Map([...stateStub.selectedModels].map((path) => [path, { skipMetadataRefresh: false }]))
  ),
};

vi.mock('../../../static/js/state/index.js', () => ({ state: stateStub }));
vi.mock('../../../static/js/managers/BulkManager.js', () => ({ bulkManager: bulkManagerStub }));
vi.mock('../../../static/js/managers/BulkMissingLoraDownloadManager.js', () => ({
  bulkMissingLoraDownloadManager: {},
}));
vi.mock('../../../static/js/utils/uiHelpers.js', () => ({ showToast: vi.fn() }));
vi.mock('../../../static/js/api/modelApiFactory.js', () => ({ getModelApiClient: vi.fn() }));
vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
  translate: vi.fn((key, params = {}) => {
    const messages = {
      'webui.bulk.deleteOne': `Delete ${params.count} model`,
      'webui.bulk.deleteCount': `Delete ${params.count} models`,
      'webui.library.bulkDeleteNounLabel': `Delete ${params.count} ${params.type}`,
      'webui.library.nouns.singular.checkpoint': 'checkpoint',
      'webui.library.nouns.plural.checkpoint': 'checkpoints',
      'webui.library.nouns.singular.recipe': 'recipe',
      'webui.library.nouns.plural.recipe': 'recipes',
      'webui.bulk.skipRefresh': 'Skip metadata refresh',
      'webui.bulk.resumeRefresh': 'Resume metadata refresh',
    };
    return messages[key] || key;
  }),
  updateElementText: vi.fn(),
}));

describe('BulkContextMenu scope-free labels', () => {
  beforeEach(() => {
    stateStub.currentPageType = 'loras';
    stateStub.selectedModels = new Set(['/models/a.safetensors']);
    document.body.innerHTML = `
      <div id="bulkContextMenu">
        <div class="bulk-context-header"></div>
        <div class="context-menu-section" data-section="metadata">
          <div class="context-menu-item" data-action="skip-metadata-refresh"><span></span></div>
          <div class="context-menu-item" data-action="resume-metadata-refresh"><span></span></div>
        </div>
        <div class="context-menu-item" data-action="delete-all"><span></span></div>
      </div>`;
  });

  it('labels delete with exact selected count and localized noun', async () => {
    const { BulkContextMenu } = await import(
      '../../../static/js/components/ContextMenu/BulkContextMenu.js'
    );
    const menu = new BulkContextMenu();
    const label = () => document.querySelector('[data-action="delete-all"] span').textContent;

    expect(label()).toBe('Delete 1 model');

    stateStub.selectedModels = new Set(['/a', '/b', '/c']);
    menu.updateMenuItemsForModelType();
    expect(label()).toBe('Delete 3 models');

    stateStub.currentPageType = 'checkpoints';
    menu.updateMenuItemsForModelType();
    expect(label()).toBe('Delete 3 checkpoints');

    stateStub.currentPageType = 'recipes';
    stateStub.selectedModels = new Set(['/r1']);
    menu.updateMenuItemsForModelType();
    expect(label()).toBe('Delete 1 recipe');
  });

  it('reuses shared scope-free skip and resume labels', async () => {
    const { BulkContextMenu } = await import(
      '../../../static/js/components/ContextMenu/BulkContextMenu.js'
    );
    const menu = new BulkContextMenu();
    menu.updateMenuItemsForModelType();

    const skipItem = document.querySelector('[data-action="skip-metadata-refresh"]');
    const resumeItem = document.querySelector('[data-action="resume-metadata-refresh"]');
    expect(skipItem.querySelector('span').textContent).toBe('Skip metadata refresh');
    expect(resumeItem.style.display).toBe('none');

    const cache = new Map([...stateStub.selectedModels].map((path) => [path, { skipMetadataRefresh: true }]));
    bulkManagerStub.getMetadataCache.mockReturnValueOnce(cache);
    menu.updateMenuItemsForModelType();

    expect(skipItem.style.display).toBe('none');
    expect(resumeItem.querySelector('span').textContent).toBe('Resume metadata refresh');
  });
});
