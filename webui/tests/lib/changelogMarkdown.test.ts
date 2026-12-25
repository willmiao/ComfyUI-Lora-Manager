import { describe, expect, it } from 'vitest'
import { formatChangelogItemMarkdown } from '@/lib/changelogMarkdown'

describe('formatChangelogItemMarkdown', () => {
  it('renders bold, italic and inline code tags', () => {
    const html = formatChangelogItemMarkdown('**Bold title** and *emphasis* plus `config.json`')
    expect(html).toContain('<strong>Bold title</strong>')
    expect(html).toContain('<em>emphasis</em>')
    expect(html).toContain('<code>config.json</code>')
    expect(html).not.toContain('**')
  })

  it('keeps markdown-like asterisks inside inline code literal', () => {
    const html = formatChangelogItemMarkdown('Use `**not bold**` literal')
    expect(html).toContain('<code>**not bold**</code>')
    expect(html).not.toContain('<strong>not bold</strong>')
  })

  it('escapes angle bracket tokens like <lora:name:1> as literal text', () => {
    const html = formatChangelogItemMarkdown('Example `<lora:style:1>` or <lora:style:1> works')
    expect(html).toContain('&lt;lora:style:1&gt;')
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
    expect(doc.querySelector('lora\\:style\\:1')).toBeNull()
    expect(doc.body.textContent).toContain('<lora:style:1>')
  })

  it('strips scripts and javascript: URLs while keeping https links safe', () => {
    const html = formatChangelogItemMarkdown('[Site](https://example.com/a) [Bad](javascript:alert(1)) <img src=x onerror="alert(1)"> <script>alert(1)</script>')
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
    const links = Array.from(doc.querySelectorAll('a'))
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBe('https://example.com/a')
    expect(links[0].getAttribute('rel')).toContain('noopener')
    expect(doc.querySelector('script, img')).toBeNull()
    expect(doc.querySelector('[onerror]')).toBeNull()
  })
})
