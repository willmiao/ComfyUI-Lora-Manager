import { describe, expect, it } from 'vitest'
import { civitaiThumbnailUrl, videoFirstFrameUrl } from '@/lib/media'

const base = 'https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/2af1b2a9-2b70-4cbf-8a92-d31178d15aff'

describe('civitaiThumbnailUrl', () => {
  it('swaps original=true for a width derivative on the Civitai CDN', () => {
    expect(civitaiThumbnailUrl(`${base}/original=true/135097163.jpeg`)).toBe(
      `${base}/width=450/135097163.jpeg`,
    )
    expect(civitaiThumbnailUrl(`${base}/original=true/135097163.jpeg`, 600)).toBe(
      `${base}/width=600/135097163.jpeg`,
    )
  })

  it('leaves transformed Civitai URLs, other hosts and empty input unchanged', () => {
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

describe('videoFirstFrameUrl', () => {
  it('appends the first-frame media fragment to paused video URLs', () => {
    expect(videoFirstFrameUrl('/loras_static/videos/demo.mp4')).toBe(
      '/loras_static/videos/demo.mp4#t=0.001',
    )
    expect(videoFirstFrameUrl('/loras_static/videos/demo.mp4?t=42')).toBe(
      '/loras_static/videos/demo.mp4?t=42#t=0.001',
    )
  })

  it('replaces an existing fragment instead of stacking another one', () => {
    expect(videoFirstFrameUrl('/loras_static/videos/demo.mp4#t=5')).toBe(
      '/loras_static/videos/demo.mp4#t=0.001',
    )
  })

  it('returns an empty string for empty input', () => {
    expect(videoFirstFrameUrl('')).toBe('')
    expect(videoFirstFrameUrl(null)).toBe('')
  })
})
