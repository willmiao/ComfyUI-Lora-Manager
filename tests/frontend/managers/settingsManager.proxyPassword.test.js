import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsManager } from '../../../static/js/managers/SettingsManager.js';
import { state } from '../../../static/js/state/index.js';

describe('proxy password settings', () => {
    beforeEach(() => {
        document.body.innerHTML = '<input id="proxyPassword" type="password">';
        state.global.settings.proxy_password_set = true;
        state.global.settings.proxy_password = '';
    });

    it('uses a placeholder instead of the secret and preserves it without edits', async () => {
        const manager = Object.create(SettingsManager.prototype);
        manager.saveSetting = vi.fn();
        manager.loadProxySettings();
        const input = document.getElementById('proxyPassword');

        expect(input.value).toBe('********');
        expect(input.dataset.masked).toBe('true');
        await manager.saveInputSetting(input, 'proxy_password');
        expect(manager.saveSetting).not.toHaveBeenCalled();

        input.dispatchEvent(new Event('focus'));
        expect(input.value).toBe('');
        expect(input.dataset.masked).toBeUndefined();
    });
});
