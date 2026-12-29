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
            <select id="llmProvider"><option>openai</option><option>trustedrouter</option><option>martllm</option></select>
            <input id="llmApiBase"><input id="llmModel">
            <script id="llmProviderPresets" type="application/json">
                {"trustedrouter": {"api_base": "https://api.trustedrouter.com/v1"}, "martllm": {"api_base": "https://api.martllm.com/v1"}}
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

    it('loads MartLLM\'s live list when MartLLM is selected', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ success: true, models: ['deepseek/deepseek-v4-flash'] }),
        });
        vi.stubGlobal('fetch', fetchMock);
        await Object.create(SettingsManager.prototype).loadSettingsToUI();
        const select = document.getElementById('llmProvider');
        select.value = 'martllm';
        select.dispatchEvent(new Event('change'));
        await vi.waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/lm/llm/models')))
            .toEqual([['/api/lm/llm/models?provider=martllm']]));
        await vi.waitFor(() => expect(boxes.llmModel.presets).toEqual(['deepseek/deepseek-v4-flash']));
        expect(document.getElementById('llmApiBase').value).toBe('https://api.martllm.com/v1');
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
});
