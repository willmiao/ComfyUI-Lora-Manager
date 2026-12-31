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

    it.each(['catalog first', 'live list first'])(
        'shows the catalog loaded in the background when the live list fails (%s)',
        async (order) => {
            document.getElementById('llmProviderModels').textContent = '{}';
            state.global.settings.llm_provider = 'trustedrouter';
            const pending = {};
            vi.stubGlobal('fetch', vi.fn((url) => {
                const name = String(url).includes('/llm/provider-models') ? 'catalog'
                    : String(url).includes('/llm/models') ? 'live' : null;
                if (!name) return Promise.resolve({ ok: false, status: 404 });
                return new Promise((resolve) => { pending[name] = resolve; });
            }));
            await Object.create(SettingsManager.prototype).loadSettingsToUI();
            expect(boxes.llmModel.presets).toEqual([]);

            const flush = () => new Promise((resolve) => setTimeout(resolve));
            const answer = {
                catalog: () => pending.catalog({
                    ok: true,
                    json: async () => ({ success: true, models: { trustedrouter: ['catalog/model'] } }),
                }),
                live: () => pending.live({ ok: false, status: 500 }),
            };
            for (const name of order === 'catalog first' ? ['catalog', 'live'] : ['live', 'catalog']) {
                answer[name]();
                await flush();
            }
            expect(boxes.llmModel.presets).toEqual(['catalog/model']);
        });

    it('drops the old key on the switch to AI API and loads its list after the new key', async () => {
        document.body.innerHTML = `
            <select id="llmProvider"><option>openai</option><option>aiapi-network</option></select>
            <input id="llmApiBase"><input id="llmModel"><input id="llmApiKey">
            <span id="llmApiKeyStatusText"></span><button id="llmApiKeyActionBtn"></button>
            <script id="llmProviderPresets" type="application/json">
                {"aiapi-network": {"api_base": "https://api.aiapi.network/v1"}}
            </script>
            <script id="llmProviderModels" type="application/json">{"openai": ["gpt-4o"]}</script>`;
        state.global.settings.llm_api_key_set = true;
        let models = [];
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ success: true, models }) })));
        const manager = Object.create(SettingsManager.prototype);
        manager.applyFrontendSettings = () => {};
        manager.isBackendSetting = () => true;
        await manager.loadSettingsToUI();
        const status = document.getElementById('llmApiKeyStatusText').classList;
        expect(status.contains('api-key-status--configured')).toBe(true);

        const select = document.getElementById('llmProvider');
        select.value = 'aiapi-network';
        select.dispatchEvent(new Event('change'));
        await manager.saveSelectSetting('llmProvider', 'llm_provider');
        expect(state.global.settings.llm_api_key_set).toBe(false);
        expect(status.contains('api-key-status--configured')).toBe(false);
        expect(boxes.llmModel.presets).toEqual([]);

        models = ['deepseek-v4.1-flash'];
        document.getElementById('llmApiKey').value = 'new-key';
        await manager.saveApiKey('llm_api_key', 'llmApiKey');
        expect(status.contains('api-key-status--configured')).toBe(true);
        await vi.waitFor(() => expect(boxes.llmModel.presets).toEqual(['deepseek-v4.1-flash']));
    });
});
