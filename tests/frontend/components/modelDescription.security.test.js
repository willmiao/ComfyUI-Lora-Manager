import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchModelDescription = vi.fn();

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({ showToast: vi.fn() }));
vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
    translate: (_key, _params, fallback) => fallback,
}));
vi.mock('../../../static/js/api/modelApiFactory.js', () => ({
    getModelApiClient: () => ({ fetchModelDescription }),
}));

import { setupTabSwitching } from '../../../static/js/components/shared/ModelDescription.js';

describe('model description rendering', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        document.body.innerHTML = `
            <div class="showcase-tabs">
                <button class="tab-btn" data-tab="description"></button>
                <div class="tab-content"><div id="description-tab" class="tab-pane"></div></div>
            </div>
            <div class="showcase-section" data-filepath="/tmp/model.safetensors">
                <div class="model-description-container">
                    <div class="model-description-content"></div>
                    <div class="model-description-loading hidden"></div>
                </div>
            </div>`;
    });

    it('sanitizes API-provided HTML at the actual description sink', async () => {
        fetchModelDescription.mockResolvedValue(
            '<p>Safe<strong>text</strong><img src="https://example.com/x.png" onerror="alert(1)">'
            + '<a href="javascript:alert(2)" onclick="alert(3)">link</a><script>alert(4)</script></p>'
        );
        setupTabSwitching();

        document.querySelector('.tab-btn').click();
        await vi.waitFor(() => {
            expect(document.querySelector('.model-description-content').dataset.loaded).toBe('true');
        });

        const content = document.querySelector('.model-description-content');
        expect(content.querySelector('strong').textContent).toBe('text');
        expect(content.querySelector('script')).toBeNull();
        expect(content.querySelector('img').hasAttribute('onerror')).toBe(false);
        expect(content.querySelector('a').hasAttribute('onclick')).toBe(false);
        expect(content.querySelector('a').hasAttribute('href')).toBe(false);
    });
});
