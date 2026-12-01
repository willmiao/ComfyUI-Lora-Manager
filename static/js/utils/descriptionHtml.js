export function sanitizeDescriptionHtml(value) {
    const documentNode = new DOMParser().parseFromString(String(value || ''), 'text/html');
    documentNode.querySelectorAll('script, style, iframe, object, embed, link, meta, base, form, input, button, svg, math')
        .forEach((element) => element.remove());
    documentNode.querySelectorAll('*').forEach((element) => {
        for (const attribute of [...element.attributes]) {
            const name = attribute.name.toLowerCase();
            if (name.startsWith('on')) {
                element.removeAttribute(attribute.name);
                continue;
            }
            if (name === 'style') {
                const color = element.style.color;
                const backgroundColor = element.style.backgroundColor;
                element.removeAttribute(attribute.name);
                if (color) element.style.color = color;
                if (backgroundColor) element.style.backgroundColor = backgroundColor;
                continue;
            }
            if (name !== 'href' && name !== 'src') continue;
            const url = attribute.value.trim();
            const safe = /^(https?:|mailto:)/i.test(url) || /^(#|\/(?!\/)|\.{1,2}\/)/.test(url);
            if (!safe) element.removeAttribute(attribute.name);
        }
        if (element.tagName === 'A') {
            element.setAttribute('target', '_blank');
            element.setAttribute('rel', 'noopener noreferrer nofollow');
        }
    });
    return documentNode.body.innerHTML;
}
