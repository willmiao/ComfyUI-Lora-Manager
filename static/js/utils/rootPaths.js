function normalizePosixPath(path) {
    const leadingSlashes = path.match(/^\/+/)?.[0].length || 0;
    const isAbsolute = leadingSlashes > 0;
    const prefix = leadingSlashes === 2 ? '//' : (isAbsolute ? '/' : '');
    const segments = [];

    for (const segment of path.split('/')) {
        if (!segment || segment === '.') continue;
        if (segment === '..') {
            if (segments.length && segments[segments.length - 1] !== '..') {
                segments.pop();
            } else if (!isAbsolute) {
                segments.push(segment);
            }
        } else {
            segments.push(segment);
        }
    }

    return prefix + segments.join('/') || (isAbsolute ? prefix : '.');
}

export function normalizeRootIdentity(path) {
    if (typeof path !== 'string') return '';
    const candidate = path.trim();
    if (!candidate) return '';

    const normalized = normalizePosixPath(candidate.replace(/\\/g, '/'));
    return normalized.length >= 2 && normalized[1] === ':'
        ? normalized.toLowerCase()
        : normalized;
}

export function isSameRoot(left, right) {
    const leftIdentity = normalizeRootIdentity(left);
    const rightIdentity = normalizeRootIdentity(right);
    return !!leftIdentity && !!rightIdentity && leftIdentity === rightIdentity;
}

export function findRootOption(roots, wanted) {
    if (!Array.isArray(roots) || typeof wanted !== 'string' || !wanted.trim()) {
        return null;
    }
    if (roots.includes(wanted)) return wanted;

    const identity = normalizeRootIdentity(wanted);
    return roots.find(root => normalizeRootIdentity(root) === identity) ?? null;
}

export function resolveRootSelection(roots, preferredRoot) {
    const options = Array.isArray(roots) ? roots : [];
    const match = findRootOption(options, preferredRoot);
    if (match !== null) return match;

    return typeof preferredRoot === 'string' && preferredRoot.trim()
        ? ''
        : options[0] || '';
}
