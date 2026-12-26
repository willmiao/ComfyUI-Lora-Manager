import { describe, expect, it } from 'vitest';
import { resolveUiSwitchTarget } from '../../../static/js/utils/uiSwitchTarget.js';

// Keep in sync with webui/tests/lib/uiSwitchTarget.test.ts.
const VECTORS = [
    ['https://h/loras', 'next', '/loras'],
    ['https://h/loras?ui=legacy&open=x#model=1', 'next', '/loras'],
    ['https://h/checkpoints?ui=legacy&folder=anime&q=sdxl#row-3', 'next', '/checkpoints'],
    ['https://h/embeddings?tag=a', 'legacy', '/embeddings'],
    ['https://h/other?foo=1', 'next', '/other'],
    ['https://h/workflows', 'next', '/workflows'],
    ['https://h/wildcards', 'legacy', '/wildcards'],
    ['https://h/loras/recipes?recipe=abc', 'next', '/recipes'],
    ['https://h/loras/recipes?recipe=abc', 'legacy', '/loras/recipes'],
    ['https://h/recipes', 'next', '/recipes'],
    ['https://h/recipes', 'legacy', '/loras/recipes'],
    ['https://h/statistics?tab=downloads&days=30&ui=next&open=1#chart', 'next', '/statistics?tab=downloads&days=30'],
    ['https://h/statistics?tab=storage&ui=legacy', 'legacy', '/statistics?tab=storage'],
    ['https://h/statistics/', 'next', '/statistics'],
    ['https://h/loras/', 'next', '/loras'],
    ['https://h/comfy/checkpoints?ui=legacy', 'next', '/comfy/checkpoints'],
    ['https://h/comfy/loras/recipes', 'next', '/comfy/recipes'],
    ['https://h/comfy/loras/recipes', 'legacy', '/comfy/loras/recipes'],
    ['https://h/comfy/statistics?tab=downloads', 'next', '/comfy/statistics?tab=downloads'],
    ['https://h/comfyui/other', 'legacy', '/comfyui/other'],
    ['https://h/unrelated/path?foo=1', 'next', '/loras'],
    ['https://h/', 'legacy', '/loras'],
    ['https://h/comfyui', 'next', '/loras']
];

describe('uiSwitchTarget.resolveUiSwitchTarget', () => {
    it.each(VECTORS)('%s -> %s resolves to %s', (href, mode, expected) => {
        expect(resolveUiSwitchTarget(href, mode)).toBe(expected);
    });
});
