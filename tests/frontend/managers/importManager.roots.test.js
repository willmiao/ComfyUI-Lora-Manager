import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../static/js/state/index.js', () => ({
    state: { global: { settings: {} } },
}));

vi.mock('../../../static/js/utils/storageHelpers.js', () => ({
    getStorageItem: vi.fn((_key, fallback) => fallback),
    setStorageItem: vi.fn(),
}));

vi.mock('../../../static/js/utils/uiHelpers.js', () => ({
    showToast: vi.fn(),
}));

vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
    translate: vi.fn((_key, _params, fallback) => fallback ?? ''),
}));

import { ImportManager } from '../../../static/js/managers/ImportManager.js';
import { state } from '../../../static/js/state/index.js';

describe('ImportManager LoRA root selection', () => {
    let manager;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="locationStep"></div>
            <select id="importLoraRoot"></select>
            <input id="importFolderPath" />
        `;
        state.global.settings = {};
        manager = new ImportManager();
        manager.stepManager = { showStep: vi.fn() };
        manager.folderTreeManager = { init: vi.fn() };
        manager.apiClient = {
            fetchModelRoots: vi.fn().mockResolvedValue({
                roots: ['C:/AI/LoRAs', 'D:/AI/LoRAs'],
            }),
        };
        manager.initializeFolderTree = vi.fn().mockResolvedValue();
        manager.loadDefaultPathSetting = vi.fn();
        manager.updateTargetPath = vi.fn();
        manager.updateImportButtonsVisibility = vi.fn();
        manager.missingLoras = [];
    });

    it('preselects the saved root spelled with Windows separators', async () => {
        state.global.settings.default_lora_root = 'D:\\AI\\LoRAs';

        await manager.proceedToLocation();

        expect(document.getElementById('importLoraRoot').value).toBe('D:/AI/LoRAs');
    });

    it('does not silently replace an unmatched saved root with the first root', async () => {
        state.global.settings.default_lora_root = 'E:/AI/Missing';

        await manager.proceedToLocation();

        expect(document.getElementById('importLoraRoot').value).toBe('');
    });
});
