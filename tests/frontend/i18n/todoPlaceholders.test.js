import { describe, expect, it } from 'vitest';

import {
    TODO_PREFIX,
    stripTodoPlaceholders
} from '../../../static/js/i18n/todoPlaceholders.js';

describe('stripTodoPlaceholders', () => {
    it('replaces a placeholder with its embedded English source', () => {
        expect(stripTodoPlaceholders(`${TODO_PREFIX}Save`)).toBe('Save');
    });

    it('leaves real translations and mid-string markers alone', () => {
        expect(stripTodoPlaceholders('保存')).toBe('保存');
        expect(stripTodoPlaceholders('[TODO: Translate]starts later')).toBe(
            '[TODO: Translate]starts later'
        );
    });

    it('walks nested objects and arrays without touching other leaves', () => {
        const payload = {
            common: {
                save: `${TODO_PREFIX}Save {name}`,
                cancel: 'ביטול',
                list: [`${TODO_PREFIX}One`, 'Two']
            },
            count: 3,
            enabled: true,
            empty: null
        };

        expect(stripTodoPlaceholders(payload)).toEqual({
            common: { save: 'Save {name}', cancel: 'ביטול', list: ['One', 'Two'] },
            count: 3,
            enabled: true,
            empty: null
        });
    });

    it('is safe on nullish input', () => {
        expect(stripTodoPlaceholders(null)).toBeNull();
        expect(stripTodoPlaceholders(undefined)).toBeUndefined();
    });
});
