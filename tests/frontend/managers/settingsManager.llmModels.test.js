import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsManager } from '../../../static/js/managers/SettingsManager.js';
import { state } from '../../../static/js/state/index.js';

const TRUSTEDROUTER_PROFILE = {
    id: 'trustedrouter',
    name: 'TrustedRouter',
    api_base: 'https://api.trustedrouter.com/v1',
    model_list_url: 'https://api.trustedrouter.com/v1/models?output_modalities=text',
    model_list_auth: false,
};

function makeManager() {
    const manager = Object.create(SettingsManager.prototype);
    manager.backendSettingKeys = new Set(['llm_provider', 'llm_api_base', 'llm_provider_profiles']);
    manager._providerPresets = {};
    manager._providerModels = {};
    manager._liveModels = {};
    return manager;
}

function okFetch() {
    return vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
}

function settingsPostBodies(fetchMock) {
    return fetchMock.mock.calls
        .filter(([url]) => String(url) === '/api/lm/settings')
        .map(([, options]) => JSON.parse(options.body));
}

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
            <select id="llmProvider">
                <option value="openai">OpenAI</option>
                <option value="openrouter">OpenRouter</option>
                <option value="custom">Custom</option>
            </select>
            <input id="llmApiBase"><input id="llmModel">
            <script id="llmProviderPresets" type="application/json">
                {"openrouter": {"api_base": "https://openrouter.ai/api/v1"}, "profile:trustedrouter": {"api_base": "https://api.trustedrouter.com/v1", "requires_key": false}}
            </script>
            <script id="llmProviderModels" type="application/json">
                {"openai": ["gpt-4o"]}
            </script>`;
        state.global.settings.llm_provider = 'openai';
        state.global.settings.llm_provider_profiles = [{ ...TRUSTEDROUTER_PROFILE }];
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
        state.global.settings.llm_provider = 'openai';
        state.global.settings.llm_provider_profiles = [];
    });

    async function selectProfile(response) {
        const fetchMock = vi.fn().mockResolvedValue(response);
        vi.stubGlobal('fetch', fetchMock);
        await makeManager().loadSettingsToUI();
        expect(boxes.llmModel.presets).toEqual(['gpt-4o']);

        const select = document.getElementById('llmProvider');
        expect([...select.options].map((option) => option.value)).toEqual([
            'openai',
            'openrouter',
            'profile:trustedrouter',
            'custom',
        ]);

        const modelCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/lm/llm/models'));
        expect(modelCalls()).toEqual([]);

        select.value = 'profile:trustedrouter';
        select.dispatchEvent(new Event('change'));
        await vi.waitFor(() => expect(modelCalls()).toEqual([['/api/lm/llm/models?provider=profile%3Atrustedrouter']]));
        await new Promise((resolve) => queueMicrotask(resolve));
        expect(document.getElementById('llmApiBase').value).toBe('https://api.trustedrouter.com/v1');
    }

    it('loads the live list when a saved profile is selected', async () => {
        await selectProfile({
            ok: true,
            json: async () => ({ success: true, models: ['anthropic/claude-sonnet-5.5', 'deepseek/deepseek-v4-flash'] }),
        });
        await vi.waitFor(() =>
            expect(boxes.llmModel.presets).toEqual(['anthropic/claude-sonnet-5.5', 'deepseek/deepseek-v4-flash']));
    });

    it('leaves the model list empty when the live list is unavailable', async () => {
        await selectProfile({ ok: false, status: 500 });
        expect(boxes.llmModel.presets).toEqual([]);
    });

    it('does not overwrite a loaded profile list when the built-in catalog arrives later', async () => {
        const fetchMock = vi.fn((url) => {
            if (String(url).includes('/llm/models')) {
                return Promise.resolve({
                    ok: true,
                    json: async () => ({ success: true, models: ['live/model'] }),
                });
            }
            if (String(url).includes('/llm/provider-models')) {
                return Promise.resolve({ ok: true, json: async () => ({ success: true, models: { openai: ['gpt-4o'] } }) });
            }
            return Promise.resolve({ ok: true, json: async () => ({ success: true }) });
        });
        vi.stubGlobal('fetch', fetchMock);
        await makeManager().loadSettingsToUI();
        const select = document.getElementById('llmProvider');
        select.value = 'profile:trustedrouter';
        select.dispatchEvent(new Event('change'));
        await vi.waitFor(() => expect(boxes.llmModel.presets).toEqual(['live/model']));
        const manager = makeManager();
        manager._llmModelCombobox = boxes.llmModel;
        manager._liveModels = { 'profile:trustedrouter': ['live/model'] };
        await manager._fetchProviderModelsAsync();
        expect(boxes.llmModel.presets).toEqual(['live/model']);
    });
});

describe('AI provider profile management', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', okFetch());
        document.body.innerHTML = `
            <select id="llmProvider">
                <option value="openai">OpenAI</option>
                <option value="custom">Custom</option>
            </select>
            <div id="llmProviderProfilesList"></div>
            <div id="llmProviderProfileEmpty"></div>
            <div id="llmProviderProfileForm" class="is-hidden">
                <input id="llmProfileName">
                <input id="llmProfileApiBase">
                <input id="llmProfileModelListUrl">
                <input type="checkbox" id="llmProfileModelListAuth">
                <p id="llmProfileError"></p>
            </div>`;
        state.global.settings.llm_provider = 'openai';
        state.global.settings.llm_provider_profiles = [];
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
        state.global.settings.llm_provider = 'openai';
        state.global.settings.llm_provider_profiles = [];
    });

    function fillForm(values) {
        document.getElementById('llmProfileName').value = values.name ?? '';
        document.getElementById('llmProfileApiBase').value = values.api_base ?? '';
        document.getElementById('llmProfileModelListUrl').value = values.model_list_url ?? '';
        document.getElementById('llmProfileModelListAuth').checked = !!values.model_list_auth;
    }

    it('adds a saved preset and lists it in the provider dropdown', async () => {
        const manager = makeManager();
        manager._syncLlmProviderOptions();
        manager.renderLlmProviderProfiles();
        expect(document.getElementById('llmProviderProfileEmpty').classList.contains('is-hidden')).toBe(false);

        manager.openLlmProfileForm();
        fillForm({
            name: 'My Gateway',
            api_base: 'https://api.gateway.example/v1/',
            model_list_url: 'https://api.gateway.example/v1/models',
            model_list_auth: true,
        });
        await manager.saveLlmProviderProfile();

        const fetchMock = globalThis.fetch;
        expect(settingsPostBodies(fetchMock)).toEqual([
            {
                llm_provider_profiles: [
                    {
                        id: 'my-gateway',
                        name: 'My Gateway',
                        api_base: 'https://api.gateway.example/v1',
                        model_list_url: 'https://api.gateway.example/v1/models',
                        model_list_auth: true,
                    },
                ],
            },
        ]);
        expect(state.global.settings.llm_provider_profiles).toHaveLength(1);
        expect([...document.getElementById('llmProvider').options].map((option) => option.value)).toEqual([
            'openai',
            'profile:my-gateway',
            'custom',
        ]);
        expect(document.getElementById('llmProviderProfilesList').textContent).toContain('My Gateway');
        expect(document.getElementById('llmProviderProfileForm').classList.contains('is-hidden')).toBe(true);
        expect(document.getElementById('llmProviderProfileEmpty').classList.contains('is-hidden')).toBe(true);
        expect(manager._providerPresets['profile:my-gateway'].api_base).toBe('https://api.gateway.example/v1');
    });

    it('rejects an invalid preset without saving it', async () => {
        const manager = makeManager();
        manager.openLlmProfileForm();
        fillForm({ name: '', api_base: 'https://api.gateway.example/v1' });
        await manager.saveLlmProviderProfile();
        expect(document.getElementById('llmProfileError').textContent).not.toBe('');

        fillForm({ name: 'Gateway', api_base: 'ftp://api.gateway.example/v1' });
        await manager.saveLlmProviderProfile();
        expect(document.getElementById('llmProfileError').textContent).not.toBe('');

        fillForm({ name: 'Gateway', api_base: 'https://api.gateway.example/v1', model_list_url: 'javascript:alert(1)' });
        await manager.saveLlmProviderProfile();
        expect(document.getElementById('llmProfileError').textContent).not.toBe('');
        expect(settingsPostBodies(globalThis.fetch)).toEqual([]);
        expect(state.global.settings.llm_provider_profiles).toEqual([]);
    });

    it('edits an existing preset without changing its id', async () => {
        state.global.settings.llm_provider_profiles = [{ ...TRUSTEDROUTER_PROFILE }];
        const manager = makeManager();
        manager.renderLlmProviderProfiles();
        manager.openLlmProfileForm('trustedrouter');
        expect(document.getElementById('llmProfileName').value).toBe('TrustedRouter');
        expect(document.getElementById('llmProfileModelListUrl').value).toBe(TRUSTEDROUTER_PROFILE.model_list_url);

        fillForm({
            name: 'TrustedRouter EU',
            api_base: 'https://eu.trustedrouter.example/v1',
            model_list_url: '',
            model_list_auth: false,
        });
        await manager.saveLlmProviderProfile();
        expect(settingsPostBodies(globalThis.fetch)).toEqual([
            {
                llm_provider_profiles: [
                    {
                        id: 'trustedrouter',
                        name: 'TrustedRouter EU',
                        api_base: 'https://eu.trustedrouter.example/v1',
                        model_list_url: '',
                        model_list_auth: false,
                    },
                ],
            },
        ]);
        expect(state.global.settings.llm_provider_profiles).toHaveLength(1);
    });

    it('deleting the selected preset falls back to Custom', async () => {
        state.global.settings.llm_provider = 'profile:trustedrouter';
        state.global.settings.llm_provider_profiles = [{ ...TRUSTEDROUTER_PROFILE }];
        const manager = makeManager();
        manager._loadLlmModelPresets = vi.fn();
        manager._syncLlmProviderOptions();
        manager.renderLlmProviderProfiles();
        const select = document.getElementById('llmProvider');
        select.value = 'profile:trustedrouter';

        await manager.deleteLlmProviderProfile('trustedrouter');

        expect(settingsPostBodies(globalThis.fetch)).toEqual([
            { llm_provider_profiles: [] },
            { llm_provider: 'custom' },
        ]);
        expect(state.global.settings.llm_provider_profiles).toEqual([]);
        expect(state.global.settings.llm_provider).toBe('custom');
        expect(select.value).toBe('custom');
        expect(manager._loadLlmModelPresets).toHaveBeenCalledWith('custom');
        expect([...select.options].map((option) => option.value)).toEqual(['openai', 'custom']);
        expect(document.getElementById('llmProviderProfilesList').textContent).not.toContain('TrustedRouter');
    });
});
