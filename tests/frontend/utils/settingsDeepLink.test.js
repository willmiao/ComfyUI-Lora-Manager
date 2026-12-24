import { describe, expect, it } from 'vitest';
import {
    applySettingsDeepLinkControls,
    cleanSettingsDeepLinkParams,
    normalizeSettingsDeepLink,
} from '../../../static/js/utils/settingsDeepLink.js';

describe('settingsDeepLink helpers', () => {
    it('recognizes open=settings and settings-only intents while rejecting unknown open values', () => {
        expect(normalizeSettingsDeepLink({ openParam: 'settings' }).shouldOpenSettings).toBe(true);
        expect(
            normalizeSettingsDeepLink({ openParam: null, settingsTarget: 'llmProvider' }).shouldOpenSettings,
        ).toBe(true);
        expect(normalizeSettingsDeepLink({ openParam: 'help', settingsTarget: 'llmProvider' }).shouldOpenSettings).toBe(
            false,
        );
        expect(normalizeSettingsDeepLink({ openParam: 'evil', settingsTarget: 'llmProvider' }).valid).toBe(false);
    });

    it('sanitizes target id and caps query length', () => {
        const bad = normalizeSettingsDeepLink({ openParam: null, settingsTarget: 'a b;alert(1)' });
        expect(bad.target).toBe('');
        const long = normalizeSettingsDeepLink({ openParam: null, settingsQuery: 'x'.repeat(300) });
        expect(long.query).toHaveLength(120);
    });

    it('fills settings search input, fires input event, and focuses target control', () => {
        document.body.innerHTML = `
            <input id="settingsSearchInput" />
            <button id="settingsSearchClear" style="display:none"></button>
            <select id="llmProvider"></select>
        `;
        const input = document.getElementById('settingsSearchInput');
        const target = document.getElementById('llmProvider');
        target.scrollIntoView = () => {};
        let inputEvents = 0;
        input.addEventListener('input', () => {
            inputEvents += 1;
        });

        applySettingsDeepLinkControls({ query: 'LLM', target: 'llmProvider' });
        expect(input.value).toBe('LLM');
        expect(inputEvents).toBe(1);
        expect(document.getElementById('settingsSearchClear').style.display).toBe('flex');
        expect(document.activeElement).toBe(target);
    });

    it('strips open, settings_query and settings_target from URL while preserving others and hash', () => {
        const cleaned = cleanSettingsDeepLinkParams(
            'https://example.com/loras?ui=legacy&open=settings&settings_target=llmProvider&folder=anime#keep',
        );
        expect(cleaned).toBe('/loras?ui=legacy&folder=anime#keep');
    });
});
