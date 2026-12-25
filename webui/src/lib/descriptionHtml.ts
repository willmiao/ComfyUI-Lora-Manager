/**
 * Sanitize CivitAI description HTML before rendering with v-html.
 * Ported from the legacy `descriptionHtml.js` allowlist so rich descriptions
 * keep basic formatting while scripts, event handlers, styles and unsafe URLs
 * are stripped.
 */
const STRIP_TAGS =
  'script, style, iframe, object, embed, link, meta, base, form, input, button, svg, math, noscript, template, xmp, noembed, noframes, plaintext'

export function sanitizeDescriptionHtml(value: unknown): string {
  if (value === null || value === undefined) return ''
  const source = String(value).trim()
  if (!source.trim()) return ''
  // CivitAI serializes missing version/model descriptions as the literal string "null".
  if (source.toLowerCase() === 'null' || source.toLowerCase() === 'undefined') return ''
  if (typeof DOMParser === 'undefined') return ''
  const documentNode = new DOMParser().parseFromString(source, 'text/html')
  documentNode.querySelectorAll(STRIP_TAGS).forEach((element) => element.remove())
  documentNode.querySelectorAll('*').forEach((element) => {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase()
      if (name.startsWith('on')) {
        element.removeAttribute(attribute.name)
        continue
      }
      if (name === 'style') {
        const color = (element as HTMLElement).style.color
        const backgroundColor = (element as HTMLElement).style.backgroundColor
        element.removeAttribute(attribute.name)
        if (color) (element as HTMLElement).style.color = color
        if (backgroundColor) (element as HTMLElement).style.backgroundColor = backgroundColor
        continue
      }
      if (name === 'srcset' || name === 'poster' || name === 'background') {
        element.removeAttribute(attribute.name)
        continue
      }
      if (name !== 'href' && name !== 'src') continue
      const url = attribute.value.trim()
      let safe =
        name === 'src'
          ? /^https?:/i.test(url)
          : /^(https?:|mailto:)/i.test(url) || /^(#|\/(?!\/)|\.{1,2}\/)/.test(url)
      if (name === 'src' && safe) {
        try {
          safe = !/^\/api\/lm(?:\/|$)/.test(new URL(url).pathname)
        } catch {
          safe = false
        }
      }
      if (!safe) element.removeAttribute(attribute.name)
    }
    if (element.tagName === 'A') {
      element.setAttribute('target', '_blank')
      element.setAttribute('rel', 'noopener noreferrer nofollow')
    }
  })
  return documentNode.body.innerHTML
}
