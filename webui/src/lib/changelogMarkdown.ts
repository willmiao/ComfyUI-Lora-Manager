import { sanitizeDescriptionHtml } from './descriptionHtml'

/**
 * Render one release-note item's inline markdown (bold, italic, inline code,
 * https links) to sanitized HTML safe for v-html.
 *
 * HTML entities are escaped BEFORE markdown conversion so angle brackets in
 * text like `<lora:name:1>` stay literal text and raw HTML can never inject tags.
 * Output additionally runs through the project's DOMParser allowlist sanitizer
 * (which strips scripts/handlers and enforces safe href protocols + rel attrs).
 */
export function formatChangelogItemMarkdown(text: unknown): string {
  if (text === null || text === undefined) return ''
  let escaped = String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

  if (!escaped.trim()) return ''

  // Protect inline code spans so emphasis syntax inside them stays literal.
  const codeSpans: string[] = []
  escaped = escaped.replace(/`([^`]+)`/g, (_match, inner: string) => {
    const idx = codeSpans.length
    codeSpans.push(`<code>${inner}</code>`)
    return `\u0000CODE${idx}\u0000`
  })

  // Links [label](https://...) — only http(s) URLs become anchors.
  escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) => {
    if (!/^https?:\/\//i.test(url)) return label
    return `<a href="${url}">${label}</a>`
  })

  // Bold then italic (** before *).
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  escaped = escaped.replace(/\*([^*]+)\*/g, '<em>$1</em>')

  // Restore protected inline code spans.
  escaped = escaped.replace(/\u0000CODE(\d+)\u0000/g, (_m, i: string) => codeSpans[Number(i)] || '')

  return sanitizeDescriptionHtml(escaped)
}
