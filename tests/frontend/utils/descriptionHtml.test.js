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

    it('removes parser-ambiguous elements and automatic same-origin requests', () => {
        const sanitized = sanitizeDescriptionHtml(
            '<p>safe</p><noscript><img src=x onerror=alert(1)></noscript>'
            + '<template><img src=x onerror=alert(2)></template><xmp><img src=x onerror=alert(3)></xmp>'
            + '<img src="/api/lm/downloads/history/clear" srcset="/api/lm/scan 1x">'
            + '<img src="http://127.0.0.1:8188/api/lm/delete-model-version?modelVersionId=1">'
            + '<video poster="/api/lm/scan"></video>'
        );
        const container = document.createElement('div');
        container.innerHTML = sanitized;

        expect(container.querySelector('noscript, template, xmp, noembed, noframes, plaintext')).toBeNull();
        expect([...container.querySelectorAll('img')].every((img) => !img.hasAttribute('src'))).toBe(true);
        expect(container.querySelector('img').hasAttribute('srcset')).toBe(false);
        expect(container.querySelector('video').hasAttribute('poster')).toBe(false);
        expect(container.querySelector('p').textContent).toBe('safe');
    });
});
