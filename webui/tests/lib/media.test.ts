import { describe, expect, it } from 'vitest'
import { civitaiThumbnailUrl } from '@/lib/media'

const base = 'https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/2af1b2a9-2b70-4cbf-8a92-d31178d15aff'

describe('civitaiThumbnailUrl', () => {
  it('swaps original=true for a width derivative on the CivitAI CDN', () => {
    expect(civitaiThumbnailUrl(`${base}/original=true/135097163.jpeg`)).toBe(
      `${base}/width=450/135097163.jpeg`,
    )
    expect(civitaiThumbnailUrl(`${base}/original=true/135097163.jpeg`, 600)).toBe(
      `${base}/width=600/135097163.jpeg`,
    )
  })

  it('leaves transformed CivitAI URLs, other hosts and empty input unchanged', () => {
    expect(civitaiThumbnailUrl(`${base}/width=450/135097163.jpeg`)).toBe(
      `${base}/width=450/135097163.jpeg`,
    )
    expect(civitaiThumbnailUrl('https://cdn.example/x.jpg')).toBe('https://cdn.example/x.jpg')
    expect(civitaiThumbnailUrl('')).toBe('')
    expect(civitaiThumbnailUrl(null)).toBe('')
    expect(civitaiThumbnailUrl('not a url')).toBe('not a url')
  })

  it('clamps tiny widths to a sane derivative size', () => {
    expect(civitaiThumbnailUrl(`${base}/original=true/1.jpeg`, 1)).toContain('/width=64/1.jpeg')
  })
})
