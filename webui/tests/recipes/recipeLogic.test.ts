import { describe, expect, it, vi } from 'vitest'
import {
  buildRecipeQuery,
  DEFAULT_RECIPE_SORT,
  readRecipeDetailQueryId,
  readRecipeQuery,
  recipeActiveFilterCount,
  recipeListQueryParams,
  withRecipeDetailQuery,
} from '@/features/recipes/recipeQuery'
import {
  aggregateMissingLoraRows,
  computeFolderCounts,
  deriveRecipeTitleFromAnalysis,
  distributeMasonryColumns,
  filterNonEmptyFolderNodes,
  foldersListToNestedMap,
  isRecipeResourceDownloadable,
  mergeTagLists,
  normalizeGenParamsForSave,
  prepareLorasForSave,
  recipeFolderTreeToNodes,
  recipeLoraStats,
} from '@/features/recipes/recipeFormat'
import { stripLoraTags } from '@/api/workflow'
import {
  buildMissingLoraDownloadJobs,
  parseImportSourceLines,
  runRecipeImportBatch,
  type ImportTaskStoreLike,
} from '@/features/recipes/recipeImportRunner'
import type { RecipeImportJobSpec } from '@/features/recipes/recipeTypes'

describe('recipeQuery', () => {
  it('defaults to date:desc without polluting URL and preserves recipe-specific sort keys', () => {
    const base = readRecipeQuery({})
    expect(base.sort).toBe(DEFAULT_RECIPE_SORT)
    expect(base.recursive).toBe(true)
    expect(buildRecipeQuery({}, {})).toEqual({})

    const next = buildRecipeQuery({ ui: 'next' }, { sort: 'opened:desc', folder: '/Cyberpunk/Neon/', avail: ['missing'] })
    expect(next.ui).toBe('next')
    expect(next.sort).toBe('opened:desc')
    expect(next.folder).toBe('Cyberpunk/Neon')
    expect(readRecipeQuery(next).sort).toBe('opened:desc')
    expect(readRecipeQuery(next).avail).toEqual(['missing'])
  })

  it('emits backend-compatible list params (repeated tag_include, csv base_models and lora_availability)', () => {
    const q = {
      search: 'neon',
      folder: 'Cyberpunk',
      recursive: false,
      sort: 'loras_count:desc',
      favoritesOnly: true,
      baseModels: ['Pony', 'SDXL'],
      tagInclude: ['cinematic', 'glow'],
      avail: ['missing', 'deleted'] as Array<'missing' | 'deleted'>,
      hasWorkflow: true,
    }
    const params = recipeListQueryParams(q, 2, 60)
    expect(params.get('page')).toBe('2')
    expect(params.get('sort_by')).toBe('loras_count:desc')
    expect(params.get('folder')).toBe('Cyberpunk')
    expect(params.get('recursive')).toBe('false')
    expect(params.get('base_models')).toBe('Pony,SDXL')
    expect(params.get('favorite')).toBe('true')
    expect(params.getAll('tag_include')).toEqual(['cinematic', 'glow'])
    expect(params.get('lora_availability')).toBe('missing,deleted')
    expect(params.get('has_workflow')).toBe('true')
    expect(recipeActiveFilterCount(q)).toBe(4)
  })

  it('manages detail deep-link query key without dropping other params', () => {
    const withId = withRecipeDetailQuery({ q: 'a', ui: 'next' }, 'rec-123')
    expect(withId).toEqual({ q: 'a', ui: 'next', recipe: 'rec-123' })
    expect(readRecipeDetailQueryId(withId)).toBe('rec-123')
    expect(withRecipeDetailQuery(withId, null)).toEqual({ q: 'a', ui: 'next' })
  })
})

describe('recipeFormat', () => {
  it('computes LoRA readiness stats excluding exclude:true and separating Deleted from downloadable', () => {
    const stats = recipeLoraStats({
      loras: [
        { name: 'A', inLibrary: true },
        { name: 'B', inLibrary: false, modelVersionId: 555 },
        { name: 'C', inLibrary: false, isDeleted: true, modelVersionId: 556 },
        { name: 'D', inLibrary: false, exclude: true, modelVersionId: 557 },
        { name: 'E-name-only', inLibrary: false },
        { name: 'F-hash-invalid', inLibrary: false, hashInvalid: true, hash: 'deadbeef' },
      ],
    })
    expect(stats.total).toBe(6)
    expect(stats.nonExcluded).toBe(5)
    expect(stats.ready).toBe(1)
    expect(stats.missing).toBe(3)
    expect(stats.deleted).toBe(1)
    expect(stats.downloadableMissingCount).toBe(1)
  })

  it('normalizes gen_params aliases into keys accepted by save_recipe', () => {
    const out = normalizeGenParamsForSave({
      prompt: 'a',
      cfg: 6.5,
      sampler_name: 'DPM++ 2M',
      checkpoint: { name: 'should-drop' },
      steps: 28,
    } as never)
    expect(out).toEqual({ prompt: 'a', cfg_scale: 6.5, sampler: 'DPM++ 2M', steps: 28 })
  })

  it('strips <lora:...> tokens cleanly via Studio stripLoraTags', () => {
    expect(stripLoraTags('<lora:foo:0.8>, 1girl, <lora:bar:1>')).toBe('1girl')
  })

  it('builds folder tree nodes, recursive counts and hides empty folders', () => {
    const map = foldersListToNestedMap(['Cyberpunk', 'Cyberpunk/Neon', 'Portrait', 'EmptyDir'])
    const counts = computeFolderCounts(['Cyberpunk', 'Cyberpunk/Neon', 'Portrait', 'EmptyDir'], ['Cyberpunk/Neon', 'Portrait'])
    const nodes = recipeFolderTreeToNodes(map, counts)
    expect(nodes.map((n) => n.name)).toEqual(['Cyberpunk', 'EmptyDir', 'Portrait'])
    expect(nodes[0]!.count).toBe(1)
    expect(nodes[0]!.children[0]!.path).toBe('Cyberpunk/Neon')
    const nonEmpty = filterNonEmptyFolderNodes(nodes)
    expect(nonEmpty.map((n) => n.name)).toEqual(['Cyberpunk', 'Portrait'])
  })

  it('distributes Masonry items by shortest estimated column height', () => {
    const cols = distributeMasonryColumns(
      [
        { id: 'tall', h: 3 },
        { id: 'short1', h: 0.5 },
        { id: 'short2', h: 0.5 },
        { id: 'short3', h: 0.5 },
      ],
      2,
      (item) => item.h,
    )
    expect(cols[0]!.map((i) => i.id)).toEqual(['tall'])
    expect(cols[1]!.map((i) => i.id)).toEqual(['short1', 'short2', 'short3'])
  })

  it('derives titles, merges tags, aggregates deduped missing LoRA rows with deleted boundary', () => {
    expect(deriveRecipeTitleFromAnalysis({}, '/data/cyber-01.png')).toBe('cyber-01')
    expect(deriveRecipeTitleFromAnalysis({ name: 'Custom' }, '/data/cyber-01.png')).toBe('Custom')
    expect(deriveRecipeTitleFromAnalysis({ title: 'SharedTitle', gen_params: { prompt: 'prompt words' } }, '/data/f.png')).toBe('SharedTitle')
    expect(deriveRecipeTitleFromAnalysis({ gen_params: { prompt: 'a b c d e f g h i j k l' } }, '/data/fallback.png')).toBe('a b c d e f g h i j')
    expect(deriveRecipeTitleFromAnalysis({ gen_params: { prompt: '中'.repeat(200) } }, '/data/x.png')).toHaveLength(80)
    expect(mergeTagLists(['Neon', 'Art'], ['neon', ' Glow '])).toEqual(['Neon', 'Art', 'Glow'])

    const rows = aggregateMissingLoraRows([
      {
        title: 'R1',
        analysis: {
          loras: [
            { name: 'Shared', modelVersionId: 10, inLibrary: false },
            { name: 'Gone', modelVersionId: 20, inLibrary: false, isDeleted: true },
          ],
        },
      },
      {
        title: 'R2',
        analysis: {
          loras: [{ name: 'Shared', modelVersionId: 10, inLibrary: false }],
        },
      },
    ])
    expect(rows.length).toBe(2)
    expect(rows[0]!.deleted).toBe(false)
    expect(rows[0]!.recipeTitles).toEqual(['R1', 'R2'])
    expect(rows[1]!.deleted).toBe(true)
  })
})

function makeFakeTaskStore() {
  const state: Record<string, unknown> = {}
  const patches: Array<{ id: string; patch: Record<string, unknown> }> = []
  const cancelHandlers = new Map<string, () => unknown | Promise<unknown>>()
  const actionHandlers = new Map<string, () => void>()
  const store: ImportTaskStoreLike = {
    upsert: (entry) => Object.assign(state, entry),
    patch: (id, patch) => {
      patches.push({ id, patch: patch as Record<string, unknown> })
      Object.assign(state, patch)
    },
    registerCancelHandler: (id, handler) => cancelHandlers.set(id, handler),
    unregisterCancelHandler: (id) => cancelHandlers.delete(id),
    registerActionHandler: (id, handler) => actionHandlers.set(id, handler),
  }
  return { state, patches, cancelHandlers, actionHandlers, store }
}

function makeJob(key: string, title: string): RecipeImportJobSpec {
  return {
    candidateKey: key,
    sourceType: 'url',
    source: `https://civitai.com/images/${key}`,
    title,
    tags: ['cyberpunk'],
    analysis: {
      image_base64: 'AAAA',
      gen_params: { prompt: '1girl', steps: 30 },
      loras: [
        { name: 'StyleLora', modelId: 100, modelVersionId: 200, inLibrary: true, strength: 0.8 },
        { name: 'MissingLora', modelId: 101, modelVersionId: 201, inLibrary: false },
        { name: 'DeletedLora', modelId: 102, modelVersionId: 202, inLibrary: false, isDeleted: true },
      ],
    },
    downloadSelectedLoras: [{ name: 'MissingLora', modelId: 101, modelVersionId: 201, inLibrary: false }],
    loraRoot: '/models/loras',
    loraRelativePath: 'Neon',
  }
}

const messages = {
  taskTitle: 'Import recipes',
  summaryActionLabel: 'Summary',
  cancellingText: 'Cancelling…',
  saveFailedText: 'Save failed',
}

describe('shared model-library profile integration for recipes', () => {
  it('maps recipes onto LoraModel for shared LibraryView/ModelCard plumbing', async () => {
    const { recipeToLoraModel } = await import('@/api/recipeModelApi')
    const mapped = recipeToLoraModel({
      id: 'rec-42', title: 'Neon Alley', base_model: 'SDXL 1.0', tags: ['neon'],
      loras: [], favorite: true, preview_nsfw_level: 1, file_url: '/media/rec42.webp', width: 768, height: 1024, folder: 'Cyberpunk',
    })
    expect(mapped.file_path).toBe('rec-42')
    expect(mapped.model_name).toBe('Neon Alley')
    expect(mapped.preview_url).toBe('/media/rec42.webp')
    expect(mapped.width).toBe(768)
    expect(mapped.height).toBe(1024)
    expect(mapped.recipe_data).toMatchObject({ id: 'rec-42', title: 'Neon Alley' })
  })

  it('round-trips recipe availability and workflow filters through shared LibraryFilters state', async () => {
    const { readLibraryFilters, buildLibraryQuery } = await import('@/features/library/libraryQuery')
    const { activeFilterCount } = await import('@/features/library/filterState')
    const filters = readLibraryFilters({ avail: ['missing'], wf: '1' })
    expect(filters.loraAvail).toEqual(['missing'])
    expect(filters.hasWorkflow).toBe(true)
    const built = buildLibraryQuery({}, { loraAvail: ['missing'], hasWorkflow: true }) as Record<string, unknown>
    expect(built.avail).toBe('missing')
    expect(built.wf).toBe('1')
    expect(activeFilterCount({ ...readLibraryFilters(built) })).toBe(2)
  })
})

describe('recipeImportRunner', () => {
  it('parses URLs and local paths while rejecting malformed lines with exact line numbers', () => {
    const out = parseImportSourceLines('https://civitai.com/images/123\nnot a url\n/data/images/a.png\nC:\\pics\\b.png\n')
    expect(out.map((r) => r.type)).toEqual(['url', null, 'path', 'path'])
    expect(out[1]!.line).toBe(2)
  })

  it('maps raw parser weight/id fields into persistence save fields and handles id-based download URLs', () => {
    const saved = prepareLorasForSave([
      { name: 'W', file_name: 'W', weight: 0.65, id: 777101, isDeleted: false } as never,
      { name: 'Gone', file_name: 'Gone', strength: 0.4, modelVersionId: 888, isDeleted: true } as never,
    ])
    expect(saved[0]!.weight).toBe(0.65)
    expect(saved[0]!.id).toBe(777101)
    expect(saved[0]!.modelVersionId).toBe(777101)
    expect(saved[1]!.weight).toBe(0.4)
    expect(saved[1]!.exclude).toBe(true)
    expect(isRecipeResourceDownloadable({ name: 'Raw', id: 555, inLibrary: false })).toBe(true)
    expect(isRecipeResourceDownloadable({ name: 'HashOnly', hash: 'abc123', inLibrary: false })).toBe(true)
    expect(isRecipeResourceDownloadable({ name: 'BrokenHash', hash: 'abc123', hashInvalid: true, inLibrary: false })).toBe(false)
    expect(isRecipeResourceDownloadable({ name: 'NameOnly', inLibrary: false })).toBe(false)
  })

  it('builds native civitai download bodies without deleted LoRAs', () => {
    const jobs = buildMissingLoraDownloadJobs([
      { loras: [makeJob('k', 't').analysis.loras![1]!, makeJob('k', 't').analysis.loras![2]!], loraRoot: '/models/loras', loraRelativePath: 'Neon' },
    ])
    expect(jobs.length).toBe(1)
    expect(jobs[0]!.body.model_version_id).toBe(201)
    expect(jobs[0]!.body.model_root).toBe('/models/loras')
    expect(jobs[0]!.body.relative_path).toBe('Neon')
    expect(jobs[0]!.body.use_default_paths).toBe(false)
  })

  it('passes loraUseDefaultPath through import batch into default-path download bodies', async () => {
    const manualJobs = buildMissingLoraDownloadJobs([
      { loras: [makeJob('k', 't').analysis.loras![1]!], loraRoot: '/models/loras', loraRelativePath: 'Neon', loraUseDefaultPath: false },
    ])
    expect(manualJobs[0]!.body).toMatchObject({ use_default_paths: false, model_root: '/models/loras', relative_path: 'Neon' })
    expect('use_save_dir_as_root' in manualJobs[0]!.body).toBe(false)

    const fake = makeFakeTaskStore()
    const runDownloads = vi.fn(async (_jobs: Array<{ body: Record<string, unknown> }>) => ({}))
    const spec = { ...makeJob('1', 'One'), loraUseDefaultPath: true }
    await runRecipeImportBatch([spec], {
      taskStore: fake.store,
      saveRecipe: vi.fn(async () => 'recipe-1') as never,
      runDownloadJobs: runDownloads,
      onSummaryReady: vi.fn(),
      onBatchSaved: vi.fn(),
      messages,
    })
    expect(runDownloads).toHaveBeenCalledTimes(1)
    const loraJobs = runDownloads.mock.calls[0]![0]
    expect(loraJobs).toHaveLength(1)
    expect(loraJobs[0]!.body).toMatchObject({
      use_default_paths: true,
      model_root: '/models/loras',
      use_save_dir_as_root: true,
    })
    expect('relative_path' in loraJobs[0]!.body).toBe(false)
  })

  it('runs clean batch: excludes deleted LoRAs in saved metadata, completes card without actionLabel, skips auto-summary', async () => {
    const fake = makeFakeTaskStore()
    const saveRecipe = vi.fn(async (_p: { name: string }) => 'new-recipe-id')
    const onSummaryReady = vi.fn()
    const onBatchSaved = vi.fn()
    const runDownloads = vi.fn(async () => ({}))

    const summary = await runRecipeImportBatch([makeJob('1', 'One'), makeJob('2', 'Two')], {
      taskStore: fake.store,
      saveRecipe: saveRecipe as never,
      runDownloadJobs: runDownloads,
      onSummaryReady,
      onBatchSaved,
      messages,
    })

    expect(summary).toMatchObject({ total: 2, succeeded: 2, failed: 0, cancelled: 0 })
    expect(saveRecipe).toHaveBeenCalledTimes(2)
    const firstCall = saveRecipe.mock.calls[0]![0] as unknown as { metadata: { loras: Array<{ name: string; exclude?: boolean }> } }
    const byName = Object.fromEntries(firstCall.metadata.loras.map((l) => [l.name, l.exclude]))
    expect(byName['StyleLora']).toBe(false)
    expect(byName['DeletedLora']).toBe(true)
    expect(byName['MissingLora']).toBe(false)
    expect(fake.state.status).toBe('completed')
    expect(fake.state.progress).toBe(100)
    expect(fake.state.actionLabel).toBeUndefined()
    expect(onSummaryReady).not.toHaveBeenCalled()
    expect(runDownloads).toHaveBeenCalledTimes(1)
    expect(onBatchSaved).toHaveBeenCalled()
  })

  it('opens summary on partial failure and keeps Summary action button handler alive', async () => {
    const fake = makeFakeTaskStore()
    const saveRecipe = vi.fn(async (p: { name: string }) => {
      if (p.name === 'Bad') throw new Error('disk full')
      return 'ok-id'
    })
    const onSummaryReady = vi.fn()

    const summary = await runRecipeImportBatch([makeJob('1', 'Good'), makeJob('2', 'Bad')], {
      taskStore: fake.store,
      saveRecipe: saveRecipe as never,
      runDownloadJobs: vi.fn(async () => ({})),
      onSummaryReady,
      onBatchSaved: vi.fn(),
      messages,
    })

    expect(summary.failed).toBe(1)
    expect(summary.succeeded).toBe(1)
    expect(onSummaryReady).toHaveBeenCalledTimes(1)
    expect(fake.state.actionLabel).toBe('Summary')
    expect(fake.actionHandlers.size).toBe(1)
    onSummaryReady.mockClear()
    fake.actionHandlers.get('recipe-import-batch')!()
    expect(onSummaryReady).toHaveBeenCalledTimes(1)
  })

  it('marks Cancelling… and disables cancel immediately, then settles unfinished items as retryable cancelled', async () => {
    const fake = makeFakeTaskStore()
    let abortSignal!: AbortSignal | undefined
    const saveRecipe = vi.fn((_p: { name: string }, signal?: AbortSignal) => {
      abortSignal = signal
      return new Promise<string>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    })

    const promise = runRecipeImportBatch([makeJob('1', 'First'), makeJob('2', 'Second')], {
      taskStore: fake.store,
      saveRecipe: saveRecipe as never,
      runDownloadJobs: vi.fn(async () => ({})),
      onSummaryReady: vi.fn(),
      onBatchSaved: vi.fn(),
      messages,
    })

    await vi.waitFor(() => expect(saveRecipe).toHaveBeenCalledTimes(1))
    const cancel = fake.cancelHandlers.get('recipe-import-batch')!
    const cancelDone = cancel()
    // Synchronous cancel phase: immediately disables cancel and surfaces Cancelling…
    expect(fake.state.canCancel).toBe(false)
    expect(fake.state.detail).toBe('Cancelling…')
    expect(abortSignal?.aborted).toBe(true)
    await cancelDone

    const summary = await promise
    expect(summary.cancelled).toBe(2)
    expect(summary.results.every((r) => r.retryJob !== undefined)).toBe(true)
    expect(fake.state.status).toBe('cancelled')
    expect(fake.actionHandlers.size).toBe(1)
  })
})
