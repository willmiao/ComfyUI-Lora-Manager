import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createMemoryHistory, createRouter } from 'vue-router'
import DuplicatesWorkspace from '@/features/duplicates/components/DuplicatesWorkspace.vue'
import type { DuplicateGroup } from '@/api/lora'
import type { LoraModel } from '@/api/types'
import { setI18nMessagesForTests } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import enCatalog from '../../../locales/en.json'

const api = vi.hoisted(() => ({
  fetchDuplicateGroups: vi.fn(),
  verifyDuplicateHashes: vi.fn(),
  bulkDeleteModelsByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  fetchDuplicateGroups: api.fetchDuplicateGroups,
  verifyDuplicateHashes: api.verifyDuplicateHashes,
  bulkDeleteModelsByPath: api.bulkDeleteModelsByPath,
  undoDeleteBatch: api.undoDeleteBatch,
}))

const G1_PATHS = [
  '/g1/original_style.safetensors',
  '/g1/copy_a.safetensors',
  '/g1/copy_b.safetensors',
]
const G2_PATHS = ['/g2/keep.safetensors', '/g2/other.safetensors']

function model(path: string, size: number): LoraModel {
  const fileName = path.split('/').pop()!
  return {
    file_path: path,
    file_name: fileName,
    model_name: fileName.replace('.safetensors', ''),
    file_size: size,
    sha256: 'a'.repeat(64),
    folder: path.split('/').slice(1, -1).join('/'),
    base_model: 'FLUX.1 D',
    preview_url: '',
    preview_nsfw_level: 0,
    modified: 100,
  } as LoraModel
}

function fixtureGroups(): DuplicateGroup[] {
  return [
    {
      hash: 'h1',
      models: [model(G1_PATHS[0]!, 200), model(G1_PATHS[1]!, 200), model(G1_PATHS[2]!, 200)],
    },
    {
      hash: 'h2',
      models: [model(G2_PATHS[0]!, 100), model(G2_PATHS[1]!, 100)],
    },
  ]
}

let wrapper: VueWrapper | null = null
let queryClient: QueryClient

async function settle(ms = 0): Promise<void> {
  await flushPromises()
  if (ms > 0) await new Promise((r) => setTimeout(r, ms))
  await flushPromises()
}

async function mountWorkspace(
  initialUrl = '/loras',
  props: { activeFolder?: string } = {},
): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/loras', component: DuplicatesWorkspace }],
  })
  await router.push(initialUrl)
  await router.isReady()
  wrapper = mount(DuplicatesWorkspace, {
    props,
    attachTo: document.body,
    global: {
      plugins: [pinia, router, [VueQueryPlugin, { queryClient }]],
    },
  })
  await settle()
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.body.querySelector<T>(selector)
  if (!el) throw new Error(`Missing element for selector: ${selector}`)
  return el
}

function candidate(path: string): HTMLElement {
  return q(`[data-testid="dup-candidate"][data-file-path="${path}"]`)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchDuplicateGroups.mockReset().mockResolvedValue({ groups: fixtureGroups(), count: 2 })
  api.verifyDuplicateHashes.mockReset().mockResolvedValue({ success: true, verified_as_duplicates: true })
  api.bulkDeleteModelsByPath.mockReset().mockResolvedValue({
    success: true,
    total_deleted: 3,
    batch_id: 'b1',
    cache_updated: true,
  })
  api.undoDeleteBatch.mockReset().mockResolvedValue({ success: true })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient?.clear()
  useToastStore().clearAll()
  document.body.innerHTML = ''
})

describe('DuplicatesWorkspace Batch 4', () => {
  it('defaults to filtered scope when route has narrowing filters and forwards them to API', async () => {
    await mountWorkspace(
      '/loras?base_model=FLUX.1%20D&base_model=SDXL&tag_include=style&tag_exclude=nsfw&model_type=lora&fav=1&folder=sub',
    )
    const select = q<HTMLSelectElement>('[data-testid="dup-scope-select"]')
    expect(select.value).toBe('filtered')
    expect(q('[data-testid="duplicates-scope-filtered"]').textContent).toContain('Current filter')
    expect(api.fetchDuplicateGroups).toHaveBeenCalledTimes(1)
    expect(api.fetchDuplicateGroups).toHaveBeenCalledWith({
      baseModels: ['FLUX.1 D', 'SDXL'],
      modelTypes: ['lora'],
      tagInclude: ['style'],
      tagExclude: ['nsfw'],
      favoritesOnly: true,
      folder: 'sub',
    })
  })

  it('defaults to all scope without facet filters, switches scopes and reloads', async () => {
    const w = await mountWorkspace('/loras?sort=name', { activeFolder: 'abc' })
    expect((q<HTMLSelectElement>('[data-testid="dup-scope-select"]')).value).toBe('all')
    expect(api.fetchDuplicateGroups).toHaveBeenLastCalledWith({ folder: undefined })

    await w.get('[data-testid="dup-scope-select"]').setValue('filtered')
    await settle()
    expect(api.fetchDuplicateGroups).toHaveBeenCalledTimes(2)
    expect(api.fetchDuplicateGroups).toHaveBeenLastCalledWith(
      expect.objectContaining({ baseModels: [], folder: undefined }),
    )

    await w.get('[data-testid="dup-scope-select"]').setValue('all')
    await settle()
    expect(api.fetchDuplicateGroups).toHaveBeenCalledTimes(3)
    expect(api.fetchDuplicateGroups).toHaveBeenLastCalledWith({ folder: undefined })
  })

  it('strips EMPTY_WILDCARD_MARKER from baseModels in filtered scope', async () => {
    await mountWorkspace('/loras?base_model=__EMPTY_WILDCARD_RESULT__&tag_include=keep')
    expect(api.fetchDuplicateGroups).toHaveBeenCalledWith(
      expect.objectContaining({ baseModels: [], tagInclude: ['keep'] }),
    )
  })

  it('partial delete warns, keeps dialog open, unmarks succeeded paths and keeps failed items marked', async () => {
    await mountWorkspace()
    // Succeeded file still returned by reload mock -> unmark override must prevent re-marking it.
    api.bulkDeleteModelsByPath.mockResolvedValueOnce({
      success: true,
      total_deleted: 1,
      batch_id: 'b-partial',
      cache_updated: true,
      results: [
        { file_path: G1_PATHS[1]!, success: true },
        { file_path: G1_PATHS[2]!, success: false, error: 'Permission denied' },
        { file_path: G2_PATHS[1]!, success: false, error: 'File locked' },
      ],
    })

    await q('[data-testid="dup-preview-cleanup"]').click()
    await settle()
    await q('[data-testid="dup-confirm-accept"]').click()
    await settle(10)

    // Dialog stays open for retry of the failed items only.
    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).not.toBeNull()
    const remaining = Array.from(
      document.body.querySelectorAll('[data-testid="dup-confirm-item-path"]'),
    ).map((el) => el.getAttribute('title'))
    expect(remaining.sort()).toEqual([G1_PATHS[2]!, G2_PATHS[1]!].sort())

    // Succeeded item unmarked, failed items still marked in group cards.
    expect(candidate(G1_PATHS[1]!).dataset.marked).toBe('false')
    expect(candidate(G1_PATHS[2]!).dataset.marked).toBe('true')
    expect(candidate(G2_PATHS[1]!).dataset.marked).toBe('true')

    const warnings = useToastStore().items.filter((item) => item.kind === 'warning')
    expect(warnings.some((item) => item.message.includes('1 staged, 2 failed'))).toBe(true)
    expect(useToastStore().items.some((item) => item.kind === 'success')).toBe(false)
    expect(q('[data-testid="dup-confirm-error"]').textContent).toContain('Permission denied')
  })

  it('cache_updated=false warns even when all files staged', async () => {
    await mountWorkspace()
    api.bulkDeleteModelsByPath.mockResolvedValueOnce({
      success: true,
      total_deleted: 3,
      batch_id: 'b-cache',
      cache_updated: false,
    })
    await q('[data-testid="dup-preview-cleanup"]').click()
    await settle()
    await q('[data-testid="dup-confirm-accept"]').click()
    await settle(10)

    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).toBeNull()
    expect(useToastStore().items.some((t) => t.kind === 'warning' && /cache/i.test(t.message))).toBe(true)
  })

  it('undo toast uses fixedDeadline true and duration from undo_expires_in_ms', async () => {
    await mountWorkspace()
    api.bulkDeleteModelsByPath.mockResolvedValueOnce({
      success: true,
      total_deleted: 3,
      batch_id: 'b-ttl',
      undo_expires_in_ms: 14500,
    })
    await q('[data-testid="dup-preview-cleanup"]').click()
    await settle()
    await q('[data-testid="dup-confirm-accept"]').click()
    await settle(10)

    const undoToast = useToastStore().items.find((item) => item.actionLabel === 'Undo')
    expect(undoToast).toBeTruthy()
    expect(undoToast!.fixedDeadline).toBe(true)
    expect(undoToast!.duration).toBe(14500)

    // Fallback TTL is 20000ms when backend omits window metadata.
    useToastStore().clearAll()
    api.bulkDeleteModelsByPath.mockResolvedValueOnce({
      success: true,
      total_deleted: 3,
      batch_id: 'b-default-ttl',
    })
    await q('[data-testid="dup-preview-cleanup"]').click()
    await settle()
    await q('[data-testid="dup-confirm-accept"]').click()
    await settle(10)
    const fallbackToast = useToastStore().items.find((item) => item.actionLabel === 'Undo')
    expect(fallbackToast).toBeTruthy()
    expect(fallbackToast!.fixedDeadline).toBe(true)
    expect(fallbackToast!.duration).toBe(20000)
  })

  it('applies visual polish classes: centered cover crop, 11px meta/path labels and single keep signal', async () => {
    const withPreviews = fixtureGroups().map((group) => ({
      ...group,
      models: group.models.map((m) => ({ ...m, preview_url: '/loras_static/images/preview.jpg' })),
    }))
    api.fetchDuplicateGroups.mockResolvedValueOnce({ groups: withPreviews, count: 2 })
    await mountWorkspace()
    const card = candidate(G1_PATHS[1]!)
    const img = card.querySelector('img')!
    expect(img.className).toContain('object-cover')
    expect(img.className).toContain('object-center')
    expect(img.className).toContain('opacity-85')

    const meta = card.querySelector('[data-testid="dup-candidate-meta"]')!
    expect(meta.className).toContain('text-[11px]')
    expect(meta.className).not.toContain('text-[10px]')
    const pathLabel = card.querySelector<HTMLElement>('[data-testid="dup-candidate-path"]')!
    expect(pathLabel.className).toContain('text-[11px]')
    expect(pathLabel.className).not.toContain('text-[10px]')
    expect(pathLabel.className).not.toContain('font-mono')
    expect(card.querySelector('[title="' + G1_PATHS[1] + '"]:not(img)')!.className).toContain('text-[11px]')
    expect(card.querySelector('[data-testid="dup-copy-label"]')).toBeNull()
    expect(card.querySelector('[data-testid="dup-original-label"]')).toBeNull()
    expect(card.querySelector('[data-testid="dup-keep-candidate"]')).toBeNull()

    // Kept candidate in group 1 has the accent ring and check mark; others only hover hint.
    const kept = candidate(G1_PATHS[0]!)
    expect(kept.getAttribute('aria-pressed')).toBe('true')
    expect(kept.className).toContain('ring-2')
    expect(kept.className).toContain('ring-accent')
    expect(kept.querySelector('img')!.className).not.toContain('opacity-85')
    expect(kept.querySelector('[data-testid="dup-keep-badge"]')).not.toBeNull()
    expect(card.getAttribute('aria-pressed')).toBe('false')
    expect(card.querySelector('[data-testid="dup-keep-hint"]')).not.toBeNull()

    await q('[data-testid="dup-preview-cleanup"]').click()
    await settle()
    const badge = q('[data-testid="dup-confirm-trash-badge"]')
    expect(badge.className).toContain('bg-coral')
    expect(badge.className).toContain('text-coral-ink')
    expect(badge.className).not.toContain('bg-coral/20')
  })

  it('renders the inline fallback component instead of an img when a candidate has no preview', async () => {
    await mountWorkspace()
    const card = candidate(G1_PATHS[1]!)
    expect(card.querySelector('img')).toBeNull()
    const fallback = card.querySelector('[data-testid="dup-candidate-fallback"]')!
    expect(fallback).not.toBeNull()
    expect(fallback.getAttribute('data-fallback')).toBe('true')
    expect(fallback.textContent).toContain('No preview')
  })
})
