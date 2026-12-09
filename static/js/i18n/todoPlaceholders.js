/**
 * `[TODO: Translate]` placeholder handling for locale payloads.
 *
 * The translation pipeline seeds an untranslated string with the English
 * source behind a marker (scripts/sync_translation_keys.py). The marker is the
 * translator's queue in the JSON file and must never reach the UI: a locale
 * that nobody translates (see docs/i18n-translation-guidelines.md §7) would
 * otherwise show `[TODO: Translate] Save` on every new string.
 *
 * Stripping the marker leaves the embedded English source, so untranslated
 * text degrades to English and keeps its `{param}` placeholders. No English
 * catalog has to be loaded to do it.
 */

export const TODO_PREFIX = '[TODO: Translate] ';

/**
 * Remove a leading `[TODO: Translate] ` marker from every string in a locale
 * payload. Objects and arrays are traversed; everything else is returned as is.
 *
 * @param {*} value - Parsed locale JSON
 * @returns {*} The same value with markers stripped
 */
export function stripTodoPlaceholders(value) {
    if (typeof value === 'string') {
        return value.startsWith(TODO_PREFIX) ? value.slice(TODO_PREFIX.length) : value;
    }

    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
            value[index] = stripTodoPlaceholders(value[index]);
        }
        return value;
    }

    if (value && typeof value === 'object') {
        for (const key of Object.keys(value)) {
            value[key] = stripTodoPlaceholders(value[key]);
        }
    }

    return value;
}
