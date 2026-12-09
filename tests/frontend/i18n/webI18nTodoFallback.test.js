import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../static/js/state/index.js', () => ({
    state: { global: { settings: { language: 'he' } } }
}));

const fetchMock = vi.fn();

describe('web UI i18n placeholder fallback', () => {
    beforeEach(() => {
        vi.resetModules();
        fetchMock.mockReset();
        fetchMock.mockResolvedValue({
            ok: true,
            json: async () => ({
                common: {
                    save: '[TODO: Translate] Save',
                    cancel: 'ביטול'
                }
            })
        });
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('loads a locale and renders English for untranslated entries', async () => {
        const { i18n } = await import('../../../static/js/i18n/index.js');
        await i18n.waitForReady();

        expect(fetchMock).toHaveBeenCalledWith('/locales/he.json', { cache: 'no-cache' });
        expect(i18n.getCurrentLocale()).toBe('he');
        expect(i18n.t('common.save')).toBe('Save');
        expect(i18n.t('common.cancel')).toBe('ביטול');
    });
});
