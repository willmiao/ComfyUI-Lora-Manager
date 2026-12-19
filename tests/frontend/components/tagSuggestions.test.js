import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../static/js/utils/i18nHelpers.js', () => ({
    translate: (_key, _params, fallback) => fallback,
}));

import {
    parseCustomTagSuggestions,
    renderTagSuggestionGroups,
    updateTagSuggestionStates,
} from '../../../static/js/components/shared/TagSuggestions.js';

let container;

beforeEach(() => {
    document.body.innerHTML = '<div id="suggestions"></div>';
    container = document.getElementById('suggestions');
});

describe('TagSuggestions', () => {
    it('parses custom tags in configured order with case-insensitive deduplication', () => {
        expect(parseCustomTagSuggestions(' excellent, good\nuntested, GOOD, ,excellent ')).toEqual([
            'excellent',
            'good',
            'untested',
        ]);
    });

    it('renders custom tags before priority tags and hides empty groups', () => {
        renderTagSuggestionGroups(
            container,
            { customTags: ['excellent'], priorityTags: ['character'] },
            [],
            vi.fn(),
        );

        const groups = Array.from(container.querySelectorAll('.metadata-suggestion-group'));
        expect(groups.map((group) => group.dataset.suggestionGroup)).toEqual([
            'custom',
            'priority',
        ]);
        expect(groups.map((group) => group.querySelector('.metadata-suggestion-group-title').textContent)).toEqual([
            'Custom Tag Order',
            'Priority Tags',
        ]);

        renderTagSuggestionGroups(
            container,
            { customTags: [], priorityTags: ['character'] },
            [],
            vi.fn(),
        );
        expect(container.querySelectorAll('.metadata-suggestion-group')).toHaveLength(1);
        expect(container.querySelector('[data-suggestion-group="custom"]')).toBeNull();
    });

    it('marks existing tags case-insensitively and restores clickable items when removed', () => {
        const onAdd = vi.fn();
        renderTagSuggestionGroups(
            container,
            { customTags: ['Excellent', 'good'], priorityTags: [] },
            ['excellent'],
            onAdd,
        );

        const excellent = container.querySelector('[data-tag="Excellent"]');
        const good = container.querySelector('[data-tag="good"]');
        expect(excellent.classList.contains('already-added')).toBe(true);
        expect(excellent.onclick).toBeNull();

        good.click();
        expect(onAdd).toHaveBeenCalledWith('good');

        updateTagSuggestionStates(container, [], onAdd);
        expect(excellent.classList.contains('already-added')).toBe(false);
        expect(excellent.querySelector('.added-indicator')).toBeNull();
        excellent.click();
        expect(onAdd).toHaveBeenCalledWith('Excellent');
    });
});
