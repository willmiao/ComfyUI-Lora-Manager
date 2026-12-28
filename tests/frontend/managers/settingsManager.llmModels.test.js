import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsManager } from '../../../static/js/managers/SettingsManager.js';
import { state } from '../../../static/js/state/index.js';

describe('AI provider model presets', () => {
    let boxes;

    beforeEach(() => {
        boxes = {};
        vi.stubGlobal('Combobox', class {
            constructor(input) { boxes[input.id] = this; }
            updatePresets(presets) { this.presets = presets; }
            setValue() {}
            destroy() {}
        });
        document.body.innerHTML = `
            <select id="llmProvider"><option>openai</option><option>trustedrouter</option></select>
            <input id="llmApiBase"><input id="llmModel">
            <script id="llmProviderPresets" type="application/json">
                {"trustedrouter": {"api_base": "https://api.trustedrouter.com/v1"}}
            </script>
            <script id="llmProviderModels" type="application/json">
                {"openai": ["gpt-4o"], "trustedrouter": ["catalog/model"]}
            </script>`;
        state.global.settings.llm_provider = 'openai';
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
    });

    async function selectTrustedRouter(response) {
        const fetchMock = vi.fn().mockResolvedValue(response);
        vi.stubGlobal('fetch', fetchMock);
        await Object.create(SettingsManager.prototype).loadSettingsToUI();
        expect(boxes.llmModel.presets).toEqual(['gpt-4o']);
        const modelCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/lm/llm/models'));
        expect(modelCalls()).toEqual([]);

        const select = document.getElementById('llmProvider');
        select.value = 'trustedrouter';
        select.dispatchEvent(new Event('change'));
        await vi.waitFor(() => expect(modelCalls()).toEqual([['/api/lm/llm/models?provider=trustedrouter']]));
        await new Promise((resolve) => queueMicrotask(resolve));
        expect(document.getElementById('llmApiBase').value).toBe('https://api.trustedrouter.com/v1');
    }

    it('loads the full live list when TrustedRouter is selected', async () => {
        await selectTrustedRouter({
            ok: true,
            json: async () => ({ success: true, models: ['anthropic/claude-sonnet-5.5', 'deepseek/deepseek-v4-flash'] }),
        });
        await vi.waitFor(() =>
            expect(boxes.llmModel.presets).toEqual(['anthropic/claude-sonnet-5.5', 'deepseek/deepseek-v4-flash']));
    });

    it('keeps the catalog list when the live list is unavailable', async () => {
        await selectTrustedRouter({ ok: false, status: 500 });
        expect(boxes.llmModel.presets).toEqual(['catalog/model']);
    });
});
