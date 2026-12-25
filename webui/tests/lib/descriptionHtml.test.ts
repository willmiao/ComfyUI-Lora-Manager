import { describe, expect, it } from 'vitest'
import { sanitizeDescriptionHtml } from '@/lib/descriptionHtml'
import { formatIsoDate } from '@/lib/format'

describe('sanitizeDescriptionHtml', () => {
  it('keeps basic formatting and safe links', () => {
    const html = sanitizeDescriptionHtml('<p>Hello <strong>world</strong></p><a href="https://example.com/x">link</a>')
    expect(html).toContain('<p>Hello <strong>world</strong></p>')
    expect(html).toContain('href="https://example.com/x"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer nofollow"')
  })

  it('removes scripts, event handlers and dangerous tags', () => {
    const html = sanitizeDescriptionHtml(
      '<p onclick="alert(1)">safe</p><script>alert(2)</script><iframe src="https://evil.example"></iframe><img src="javascript:alert(3)">',
    )
    expect(html).toContain('safe')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('script')
    expect(html).not.toContain('iframe')
    expect(html).not.toContain('javascript:')
  })

  it('strips unsafe href/src schemes and internal API src URLs', () => {
    const html = sanitizeDescriptionHtml(
      '<a href="javascript:alert(1)">bad</a><a href="mailto:a@b.c">mail</a><img src="/api/lm/delete?x=1"><img src="https://cdn.example/x.png">',
    )
    expect(html).not.toContain('javascript:')
    expect(html).toContain('mailto:a@b.c')
    expect(html).not.toContain('/api/lm/delete')
    expect(html).toContain('https://cdn.example/x.png')
  })

  it('keeps only colour styles, strips layout/position styles', () => {
    const html = sanitizeDescriptionHtml('<span style="color: rgb(255, 0, 0); position: fixed">red</span>')
    expect(html).toContain('color')
    expect(html).not.toContain('position')
  })

  it('handles empty and non-string input', () => {
    expect(sanitizeDescriptionHtml('')).toBe('')
    expect(sanitizeDescriptionHtml(null)).toBe('')
    expect(sanitizeDescriptionHtml(undefined)).toBe('')
    expect(sanitizeDescriptionHtml(123)).toContain('123')
  })

  it('treats serialized null and undefined strings from CivitAI as empty', () => {
    expect(sanitizeDescriptionHtml('null')).toBe('')
    expect(sanitizeDescriptionHtml('  NULL ')).toBe('')
    expect(sanitizeDescriptionHtml('undefined')).toBe('')
    expect(sanitizeDescriptionHtml('<p>null</p>'.replace('null', 'useful notes'))).toContain('useful notes')
  })
})

describe('formatIsoDate', () => {
  it('formats ISO timestamps and ignores invalid values', () => {
    expect(formatIsoDate('2026-12-01T10:00:00.000Z')).toMatch(/2026/)
    expect(formatIsoDate('not-a-date')).toBe('')
    expect(formatIsoDate(null)).toBe('')
    expect(formatIsoDate('')).toBe('')
  })
})
