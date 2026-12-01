import { describe, expect, it } from 'vitest';
import { sanitizeDescriptionHtml } from '../../../static/js/utils/descriptionHtml.js';

describe('description HTML sanitization', () => {
    it('removes executable markup and unsafe URLs while preserving formatting', () => {
        const sanitized = sanitizeDescriptionHtml(
            '<p>Hello <strong>world</strong><img src="https://example.com/a.png" onerror="alert(1)">'
            + '<a href="javascript:alert(2)" onclick="alert(3)">link</a><script>alert(4)</script></p>'
        );
        const container = document.createElement('div');
        container.innerHTML = sanitized;

        expect(container.querySelector('strong').textContent).toBe('world');
        expect(container.querySelector('script')).toBeNull();
        expect(container.querySelector('img').getAttribute('src')).toBe('https://example.com/a.png');
        expect(container.querySelector('img').hasAttribute('onerror')).toBe(false);
        expect(container.querySelector('a').hasAttribute('href')).toBe(false);
        expect(container.querySelector('a').hasAttribute('onclick')).toBe(false);
        expect(container.querySelector('a').getAttribute('rel')).toBe('noopener noreferrer nofollow');
    });
});
