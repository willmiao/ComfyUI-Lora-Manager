import { describe, expect, it } from 'vitest'
import type { CivitaiImage } from '@/api/types'
import { normalizePreviewSource, resolvePreviewSourceKey } from '@/features/detail/previewSource'
import { extractExamples } from '@/features/detail/modelDetail'
import { makeSettings } from './sheetFixtures'

const IMAGES: CivitaiImage[] = [
  { url: 'https://image.civitai.com/0.jpeg', nsfwLevel: 8, type: 'image' },
  { url: 'https://image.civitai.com/1.jpeg', nsfwLevel: 16, type: 'image' },
  { url: 'https://image.civitai.com/2.jpeg', nsfwLevel: 2, type: 'image' },
  { url: 'https://image.civitai.com/3.mp4', nsfwLevel: 4, type: 'video' },
]

function examplesFor(images: CivitaiImage[] = IMAGES, customImages: CivitaiImage[] = []) {
  return extractExamples({ images, customImages } as never, [])
}

describe('resolvePreviewSourceKey', () => {
  it('prefers explicit persisted civitai/custom sources over heuristics and settings', () => {
    const examples = examplesFor(IMAGES, [{ id: 'abc', url: 'https://image.civitai.com/c.png', nsfwLevel: 1, type: 'image' }])
    const civitaiResult = resolvePreviewSourceKey({
      previewSource: { type: 'civitai', index: 1, url: 'https://image.civitai.com/1.jpeg' },
      previewUrl: '/local/preview.webp',
      previewIsVideo: false,
      previewNsfwLevel: 16,
      examples,
      civitai: { images: IMAGES },
      settings: makeSettings({ blur_mature_content: true, mature_blur_level: 'PG13' }),
    })
    expect(civitaiResult).toEqual({ key: 'civitai:1', explicit: true })

    const customResult = resolvePreviewSourceKey({
      previewSource: { type: 'custom', id: 'abc' },
      previewUrl: '/local/preview.webp',
      examples,
    })
    expect(customResult).toEqual({ key: 'custom:abc', explicit: true })
  })

  it('treats upload/external sources and dangling explicit ids as independent Local preview', () => {
    const examples = examplesFor()
    expect(
      resolvePreviewSourceKey({
        previewSource: { type: 'upload' },
        previewUrl: '/local/preview.webp',
        previewNsfwLevel: 2,
        examples,
        civitai: { images: IMAGES },
      }),
    ).toEqual({ key: null, explicit: true })

    expect(
      resolvePreviewSourceKey({
        previewSource: { type: 'external', url: 'https://example.com/x.png' },
        previewUrl: '/local/preview.webp',
        examples,
        civitai: { images: IMAGES },
      }).key,
    ).toBeNull()

    // Source custom example was deleted: dangling explicit id resolves to null, not images[0].
    expect(
      resolvePreviewSourceKey({
        previewSource: { type: 'custom', id: 'gone' },
        previewUrl: '/local/preview.webp',
        examples,
      }),
    ).toEqual({ key: null, explicit: true })
  })

  it('mirrors backend select_preview_media for legacy previews (blur skip, threshold, lowest fallback)', () => {
    const examples = examplesFor()
    const civitai = { images: IMAGES }
    // Blur enabled (R = 4): skips NSFW 8 and 16, picks index 2 (nsfwLevel 2).
    expect(
      resolvePreviewSourceKey({
        previewUrl: '/local/p.webp',
        previewIsVideo: false,
        previewNsfwLevel: 2,
        examples,
        civitai,
        settings: makeSettings({ blur_mature_content: true, mature_blur_level: 'R' }),
      }),
    ).toEqual({ key: 'civitai:2', explicit: false })

    // Blur disabled: picks images[0].
    expect(
      resolvePreviewSourceKey({
        previewUrl: '/local/p.webp',
        previewIsVideo: false,
        previewNsfwLevel: 8,
        examples,
        civitai,
        settings: makeSettings({ blur_mature_content: false }),
      }).key,
    ).toBe('civitai:0')

    // All above threshold: picks lowest NSFW (first PG13 level 2 at index 2 over R 4 at index 3).
    expect(
      resolvePreviewSourceKey({
        previewUrl: '/local/p.webp',
        previewIsVideo: false,
        previewNsfwLevel: 2,
        examples,
        civitai,
        settings: makeSettings({ blur_mature_content: true, mature_blur_level: 'PG13' }),
      }).key,
    ).toBe('civitai:2')

    // Strictly-below rule: candidates[1:] only replaces when strictly lower (never re-picks index 0 if equal).
    const tieImages: CivitaiImage[] = [
      { url: 'https://image.civitai.com/a.jpeg', nsfwLevel: 8, type: 'image' },
      { url: 'https://image.civitai.com/b.jpeg', nsfwLevel: 8, type: 'image' },
    ]
    expect(
      resolvePreviewSourceKey({
        previewUrl: '/local/p.webp',
        previewIsVideo: false,
        previewNsfwLevel: 8,
        examples: examplesFor(tieImages),
        civitai: { images: tieImages },
        settings: makeSettings({ blur_mature_content: true, mature_blur_level: 'PG13' }),
      }).key,
    ).toBe('civitai:0')
  })

  it('rejects legacy heuristic when preview_nsfw_level or media kind disagrees (manual preview swap)', () => {
    const examples = examplesFor()
    const civitai = { images: IMAGES }
    expect(
      resolvePreviewSourceKey({
        previewUrl: '/local/p.webp',
        previewIsVideo: false,
        previewNsfwLevel: 16,
        examples,
        civitai,
        settings: makeSettings({ blur_mature_content: true, mature_blur_level: 'R' }),
      }).key,
    ).toBeNull()

    // Video preview must match a video candidate (index 2 is an image).
    expect(
      resolvePreviewSourceKey({
        previewUrl: '/local/p.mp4',
        previewIsVideo: true,
        previewNsfwLevel: 2,
        examples,
        civitai,
        settings: makeSettings({ blur_mature_content: true, mature_blur_level: 'R' }),
      }).key,
    ).toBeNull()

    // Explicit video source maps a video preview to its video example.
    expect(
      resolvePreviewSourceKey({
        previewSource: { type: 'civitai', index: 3 },
        previewUrl: '/local/p.mp4',
        previewIsVideo: true,
        previewNsfwLevel: 4,
        examples,
        civitai,
      }).key,
    ).toBe('civitai:3')
  })

  it('normalizePreviewSource rejects malformed records', () => {
    expect(normalizePreviewSource({ type: 'civitai', index: -1 })).toBeNull()
    expect(normalizePreviewSource({ type: 'civitai', index: true })).toBeNull()
    expect(normalizePreviewSource({ type: 'custom', id: '' })).toBeNull()
    expect(normalizePreviewSource({ type: 'mystery' })).toBeNull()
    expect(normalizePreviewSource(null)).toBeNull()
  })
})
