import { beforeEach, describe, expect, it, vi } from 'vitest';

const stateStub = vi.hoisted(() => ({
    currentPageType: 'loras',
    selectedModels: new Set(),
    global: {
        settings: { tag_sort_order: 'excellent, good\nuntested' },
    },
}));

vi.mock('../../../static/js/state/index.js', () => ({
    state: stateStub,
    getCurrentPageState: vi.fn(),
}));

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({
    showToast: vi.fn(),
    showActionToast: vi.fn(),
    copyToClipboard: vi.fn(),
    sendLoraToWorkflow: vi.fn(),
    sendEmbeddingToWorkflow: vi.fn(),
    buildLoraSyntax: vi.fn(),
    getNSFWLevelName: vi.fn(),
}));

vi.mock('../../../static/js/api/modelApiFactory.js', () => ({
    getModelApiClient: vi.fn(),
    resetAndReload: vi.fn(),
}));

vi.mock('../../../static/js/api/recipeApi.js', () => ({
    RecipeSidebarApiClient: class {},
    updateRecipeMetadata: vi.fn(),
    extractRecipeId: vi.fn(),
}));

vi.mock('../../../static/js/api/apiConfig.js', () => ({
    MODEL_TYPES: { LORA: 'loras', CHECKPOINT: 'checkpoints', EMBEDDING: 'embeddings' },
    MODEL_CONFIG: {},
}));

vi.mock('../../../static/js/managers/ModalManager.js', () => ({
    modalManager: { showModal: vi.fn(), closeModal: vi.fn() },
}));

vi.mock('../../../static/js/components/shared/ModelCard.js', () => ({
    updateCardsForBulkMode: vi.fn(),
}));

vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
    translate: (_key, _params, fallback) => fallback,
}));

vi.mock('../../../static/js/utils/priorityTagHelpers.js', () => ({
    getPriorityTagSuggestions: vi.fn(async () => ['character']),
}));

import { BulkManager } from '../../../static/js/managers/BulkManager.js';

beforeEach(() => {
    document.body.innerHTML = `
        <div id="bulkTagsItems">
            <div class="metadata-item" data-tag="excellent"></div>
        </div>
        <input class="bulk-metadata-input">
        <div id="suggestions"></div>
    `;
});

describe('BulkManager tag suggestions', () => {
    it('shows custom and priority tags in separate groups and adds a custom tag', () => {
        const bulk = new BulkManager();
        const container = document.getElementById('suggestions');

        bulk.renderBulkSuggestionItems(container, ['character']);

        const groups = Array.from(container.querySelectorAll('.metadata-suggestion-group'));
        expect(groups.map((group) => group.dataset.suggestionGroup)).toEqual([
            'custom',
            'priority',
        ]);
        expect(groups[0].querySelector('[data-tag="excellent"]').classList.contains('already-added')).toBe(true);
        expect(groups[1].querySelector('[data-tag="character"]')).toBeTruthy();

        groups[0].querySelector('[data-tag="good"]').click();

        const tags = Array.from(document.querySelectorAll('#bulkTagsItems .metadata-item'))
            .map((item) => item.dataset.tag);
        expect(tags).toEqual(['excellent', 'good']);
    });
});
