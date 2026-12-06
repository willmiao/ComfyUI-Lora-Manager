import { describe, expect, it } from 'vitest';

import {
    findRootOption,
    isSameRoot,
    normalizeRootIdentity,
    resolveRootSelection,
} from '../../../static/js/utils/rootPaths.js';

describe('root path identity', () => {
    it.each([
        ['D:\\AI\\Models\\', 'd:/ai/models'],
        ['d:/AI/./Models/Archive/../', 'd:/ai/models'],
        ['/models/LoRA/', '/models/LoRA'],
        ['  /models/a//b/./c/../  ', '/models/a/b'],
        ['\\\\Server\\Share\\Models\\', '//Server/Share/Models'],
        ['', ''],
        [null, ''],
    ])('normalizes %j without changing path semantics', (path, expected) => {
        expect(normalizeRootIdentity(path)).toBe(expected);
    });

    it('folds case for drive-letter paths but preserves POSIX case', () => {
        expect(isSameRoot('D:\\AI\\Models', 'd:/ai/models')).toBe(true);
        expect(isSameRoot('/Models/LoRA', '/models/lora')).toBe(false);
    });

    it('returns the API option spelling rather than the saved spelling', () => {
        const roots = ['C:/AI/Models', 'D:/AI/Models'];

        expect(findRootOption(roots, 'd:\\ai\\models')).toBe('D:/AI/Models');
        expect(findRootOption(roots, 'E:/AI/Missing')).toBeNull();
    });

    it('falls back to the first root only when no preferred root is configured', () => {
        const roots = ['C:/AI/Models', 'D:/AI/Models'];

        expect(resolveRootSelection(roots, '')).toBe('C:/AI/Models');
        expect(resolveRootSelection(roots, null)).toBe('C:/AI/Models');
        expect(resolveRootSelection(roots, 'E:/AI/Missing')).toBe('');
        expect(resolveRootSelection([], '')).toBe('');
    });
});
