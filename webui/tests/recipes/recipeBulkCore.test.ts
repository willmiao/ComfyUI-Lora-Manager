import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const httpMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}))

vi.mock('@/api/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/http')>()),
  http: httpMocks,
}))

import { createModelApi } from '@/api/modelApi'
import { buildBulkMenuItems } from '@/features/library/bulkActions'
import { getCivitaiImageInfo, delegateReimport } from '@/lib/extensionReimport'
import { reimportRecipes } from '@/features/recipes/recipeReimport'
import {
  buildRematchReportText,
  isRematchNoop,
  normalizeRematchSummary,
  rematchSummaryHeaderKind,
} from '@/features/recipes/rematchSummary'
import { collectRecipeMissingLoraStats } from '@/features/recipes/recipeDownloads'

describe('recipeModelApi overrides', () => {
  beforeEach(() => {
    httpMocks.get.mockReset()
    httpMocks.post.mockReset()
    httpMocks.put.mockReset()
    httpMocks.put.mockResolvedValue({ success: true })
    httpMocks.post.mockResolvedValue({ success: true })
  })

  it('saveMetadata forwards base_model, preview_nsfw_level, favorite and tags to recipe update endpoint', async () => {
    const api = createModelApi('recipes')
    await api.saveMetadata('r-1', { base_model: 'Illustrious', preview_nsfw_level: 4 })
    expect(httpMocks.put).toHaveBeenCalledWith('/api/lm/recipe/r-1/update', {
      body: { base_model: 'Illustrious', preview_nsfw_level: 4 },
    })

    await api.saveMetadata('r-1', { favorite: true, tags: ['a'] })
    expect(httpMocks.put).toHaveBeenLastCalledWith('/api/lm/recipe/r-1/update', {
      body: { favorite: true, tags: ['a'] },
    })
  })

  it('addTags merges and deduplicates with existing recipe tags (append mode)', async () => {
    httpMocks.get.mockResolvedValueOnce({ id: 'r-1', tags: ['existing', 'keep'] })
    const api = createModelApi('recipes')
    await api.addTags('r-1', ['keep', 'new-tag'])
    expect(httpMocks.get).toHaveBeenCalledWith('/api/lm/recipe/r-1')
    expect(httpMocks.put).toHaveBeenCalledWith('/api/lm/recipe/r-1/update', {
      body: { tags: ['existing', 'keep', 'new-tag'] },
    })
  })

  it('listPaths queries the recipe list-paths endpoint with the active filters', async () => {
    httpMocks.get.mockResolvedValueOnce({ paths: ['r-1', 'r-2'], total: 2 })
    const api = createModelApi('recipes')
    const result = await api.listPaths({
      page: 1,
      page_size: 60,
      sort_by: 'name:asc',
      search: 'portrait',
      favorites_only: true,
      tag_include: ['anime'],
    })
    expect(result).toEqual({ paths: ['r-1', 'r-2'], total: 2 })
    expect(httpMocks.get).toHaveBeenCalledWith(
      '/api/lm/recipes/list-paths',
      expect.objectContaining({ query: expect.any(URLSearchParams) }),
    )
    const query = (httpMocks.get.mock.calls.at(-1)![1] as { query: URLSearchParams }).query
    expect(query.get('search')).toBe('portrait')
    expect(query.get('favorite')).toBe('true')
    expect(query.getAll('tag_include')).toEqual(['anime'])
  })
})

describe('buildBulkMenuItems recipeBulk variant', () => {
  it('returns the classic recipe bulk actions and omits model-only items', () => {
    const items = buildBulkMenuItems({ recipeBulk: true, count: 3, standalone: false, favoriteLabel: 'Set as favorite' })
    const ids = items.map((i) => i.id)
    expect(ids).toEqual([
      'bulk-rematch',
      'bulk-reimport',
      'bulk-tags',
      'bulk-base-model',
      'bulk-favorite',
      'bulk-rating',
      'bulk-download-missing-loras',
      'bulk-move',
      'bulk-delete',
    ])
    expect(ids).not.toContain('bulk-refresh')
    expect(ids).not.toContain('bulk-send')
    expect(ids).not.toContain('bulk-examples')
  })
})

describe('extensionReimport bridge', () => {
  it('parses CivitAI image URLs on supported hosts only', () => {
    expect(getCivitaiImageInfo('https://civitai.com/images/12345?modelId=1')).toEqual({
      imageId: 12345,
      imageUrl: 'https://civitai.com/images/12345?modelId=1',
    })
    expect(getCivitaiImageInfo('https://civitai.red/images/99')).toMatchObject({ imageId: 99 })
    expect(getCivitaiImageInfo('https://example.com/images/123')).toBeNull()
    expect(getCivitaiImageInfo('https://civitai.com/models/123')).toBeNull()
    expect(getCivitaiImageInfo('not a url')).toBeNull()
  })

  it('delegateReimport dispatches protocol payload and resolves only its own batchDone', async () => {
    const seenRequests: Array<Record<string, unknown>> = []
    const onReq = (e: Event): void => {
      seenRequests.push(JSON.parse(String((e as CustomEvent<string>).detail)))
    }
    document.addEventListener('lm:reimportViaExtension', onReq)
    try {
      const promise = delegateReimport([{ recipeId: 'r1', imageId: 12, imageUrl: 'https://civitai.com/images/12', title: 'T' }], {
        timeoutMs: 500,
      })
      await vi.waitFor(() => expect(seenRequests.length).toBe(1))
      const requestId = String(seenRequests[0]!.requestId)
      // Unrelated batch completion must be ignored.
      document.dispatchEvent(
        new CustomEvent('lm:reimportBatchDone', { detail: JSON.stringify({ requestId: 'other', completed: 0, failed: 5 }) }),
      )
      document.dispatchEvent(
        new CustomEvent('lm:reimportBatchDone', { detail: JSON.stringify({ requestId, completed: 1, failed: 0 }) }),
      )
      await expect(promise).resolves.toEqual({ completed: 1, failed: 0 })
    } finally {
      document.removeEventListener('lm:reimportViaExtension', onReq)
    }
  })
})

describe('reimportRecipes orchestration', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  const recipes = [
    { id: 'c1', title: 'C1', source_path: 'https://civitai.com/images/101' },
    { id: 'n1', title: 'N1', source_path: 'https://example.com/local.png' },
    { id: 'c2', title: 'C2', source_path: 'https://civitai.green/images/102' },
  ]

  it('delegates CivitAI image recipes when extension is ready and runs native loop for the rest', async () => {
    const probe = vi.fn().mockResolvedValue({ supported: true, licenseValid: true })
    const delegate = vi.fn().mockResolvedValue({ completed: 2, failed: 0 })
    const postReimport = vi.fn().mockResolvedValue({ success: true })
    const progress: number[] = []

    const res = await reimportRecipes(
      recipes,
      { onProgress: (p) => progress.push(p.processed) },
      { probe, delegate, postReimport },
    )
    expect(delegate).toHaveBeenCalledTimes(1)
    expect(delegate.mock.calls[0]![0]).toHaveLength(2)
    expect(postReimport).toHaveBeenCalledTimes(1)
    expect(postReimport).toHaveBeenCalledWith('n1')
    expect(res).toEqual({ completed: 3, failed: 0, cancelled: false })
    expect(progress).toContain(3)
  })

  it('falls back to native re-import when extension is missing or delegation fails', async () => {
    const postReimport = vi.fn().mockResolvedValue({ success: true })
    const resMissing = await reimportRecipes(
      recipes,
      {},
      { probe: vi.fn().mockResolvedValue(null), delegate: vi.fn(), postReimport },
    )
    expect(resMissing).toEqual({ completed: 3, failed: 0, cancelled: false })
    expect(postReimport).toHaveBeenCalledTimes(3)

    postReimport.mockClear()
    const delegateFail = vi.fn().mockRejectedValue(new Error('boom'))
    const resFallback = await reimportRecipes(
      recipes,
      {},
      { probe: vi.fn().mockResolvedValue({ supported: true, licenseValid: true }), delegate: delegateFail, postReimport },
    )
    expect(resFallback.completed).toBe(3)
    expect(postReimport).toHaveBeenCalledTimes(3)
  })

  it('stops native loop on cancel and counts success:false responses as failed', async () => {
    const postReimport = vi.fn().mockResolvedValue({ success: false })
    let checks = 0
    const cancelledAfterFirst = (): boolean => {
      checks += 1
      return checks > 1
    }
    const res = await reimportRecipes(
      [
        { id: 'a', source_path: '' },
        { id: 'b', source_path: '' },
      ],
      { isCancelled: cancelledAfterFirst },
      { probe: vi.fn(), delegate: vi.fn(), postReimport },
    )
    expect(postReimport).toHaveBeenCalledTimes(1)
    expect(res).toEqual({ completed: 0, failed: 1, cancelled: true })
  })
})

describe('rematchSummary helpers', () => {
  it('normalizes counters with legacy fallbacks and builds status + report', () => {
    const s = normalizeRematchSummary(
      {
        success: true,
        total: 4,
        rematched: 3,
        skipped: 1,
        errors: 0,
        unresolved_entries: 0,
        l4_matches: [{ recipe_id: 'r1', type: 'lora', entry: 'OldLoRA', file_name: 'old.safetensors', lora_index: 2 }],
      },
      4,
      'bulk',
    )
    expect(s.matchedEntries).toBe(3)
    expect(s.matchedRecipes).toBe(4)
    expect(isRematchNoop(s)).toBe(false)
    expect(rematchSummaryHeaderKind(s)).toBe('warning')
    expect(rematchSummaryHeaderKind({ ...s, l4Matches: [] })).toBe('success')
    expect(rematchSummaryHeaderKind({ ...s, matchedEntries: 0, errors: 1 })).toBe('error')
    expect(isRematchNoop({ ...s, matchedEntries: 0, l4Matches: [] })).toBe(true)

    const report = buildRematchReportText(s, new Set([0]), new Date('2026-01-01T00:00:00Z'), 'Selected recipes')
    expect(report).toContain('Scope: Selected recipes')
    expect(report).toContain('Total recipes: 4')
    expect(report).toContain('-> old.safetensors [undone]')
  })
})

describe('collectRecipeMissingLoraStats', () => {
  it('deduplicates downloadable LoRAs across recipes and tracks total missing count', () => {
    const stats = collectRecipeMissingLoraStats([
      {
        loras: [
          { name: 'A', modelVersionId: 10, inLibrary: false },
          { name: 'B', modelVersionId: 20, inLibrary: false },
          { name: 'InLib', modelVersionId: 30, inLibrary: true },
        ],
      },
      {
        loras: [
          { name: 'A duplicate', modelVersionId: 10, inLibrary: false },
          { name: 'Excluded', modelVersionId: 40, inLibrary: false, exclude: true },
          { name: 'BadHash', hash: 'bad', inLibrary: false, hashInvalid: true },
        ],
      },
    ])
    expect(stats.uniqueCount).toBe(2)
    expect(stats.totalMissingCount).toBe(3)
    expect(stats.previewNames).toHaveLength(2)
  })
})
