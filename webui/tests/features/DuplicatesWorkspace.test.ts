import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import DuplicatesWorkspace from '@/features/duplicates/components/DuplicatesWorkspace.vue'
import type { DuplicateGroup } from '@/api/lora'
import type { LoraModel } from '@/api/types'
import { setI18nMessagesForTests } from '@/i18n'
import { useToastStore } from '@/stores/toasts'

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

async function mountWorkspace(props: { activeFolder?: string } = {}): Promise<VueWrapper> {
  const pinia = createPinia()
  setActivePinia(pinia)
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  wrapper = mount(DuplicatesWorkspace, {
    props,
    attachTo: document.body,
    global: {
      plugins: [pinia, [VueQueryPlugin, { queryClient }]],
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

function qa(selector: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(selector))
}

function candidate(path: string): HTMLElement {
  return q(`[data-testid="dup-candidate"][data-file-path="${path}"]`)
}

function groupAction(testId: string, hash: string): HTMLElement {
  return q(`[data-testid="${testId}"][data-hash="${hash}"]`)
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  localStorage.clear()
  document.body.innerHTML = ''
  api.fetchDuplicateGroups.mockReset().mockImplementation(async () =>
    api.bulkDeleteModelsByPath.mock.calls.length > 0
      ? { groups: [], count: 0 }
      : { groups: fixtureGroups(), count: 2 },
  )
  api.verifyDuplicateHashes.mockReset().mockResolvedValue({
    success: true,
    verified_as_duplicates: true,
  })
  api.bulkDeleteModelsByPath.mockReset().mockResolvedValue({
    success: true,
    batch_id: 'b1',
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

describe('DuplicatesWorkspace', () => {
  it('1. mounts, fetches once, renders summary, default keep and marked candidates', async () => {
    const w = await mountWorkspace()

    expect(api.fetchDuplicateGroups).toHaveBeenCalledTimes(1)
    expect(api.fetchDuplicateGroups).toHaveBeenCalledWith({ folder: undefined })
    expect(q('[data-testid="dup-summary-text"]').textContent).toContain('2 groups · 3 extra copies')
    expect(qa('[data-testid="dup-group-card"]')).toHaveLength(2)

    expect(candidate('/g1/original_style.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g1/original_style.safetensors').dataset.marked).toBe('false')
    expect(candidate('/g1/copy_a.safetensors').dataset.marked).toBe('true')
    expect(candidate('/g1/copy_b.safetensors').dataset.marked).toBe('true')
    expect(candidate('/g2/keep.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g2/other.safetensors').dataset.marked).toBe('true')

    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('3 files')
    expect(q('[data-testid="dup-preview-cleanup"]').textContent).toContain('Preview cleanup (3)')

    expect(w.find('a').exists()).toBe(false)
    await w.get('[data-testid="dup-back"]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('2. strategy change to shortest_path updates keep selection and marked paths', async () => {
    await mountWorkspace()

    const w = wrapper!
    await w.get('[data-testid="dup-strategy-select"]').setValue('shortest_path')

    expect(candidate('/g1/copy_a.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g1/copy_a.safetensors').dataset.marked).toBe('false')
    // Previous default keep becomes marked for deletion.
    expect(candidate('/g1/original_style.safetensors').dataset.keep).toBe('false')
    expect(candidate('/g1/original_style.safetensors').dataset.marked).toBe('true')
    expect(candidate('/g1/copy_b.safetensors').dataset.marked).toBe('true')
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('3 files')

    await w.get('[data-testid="dup-preview-cleanup"]').trigger('click')
    await settle()
    const items = qa('[data-testid="dup-confirm-item"]').map((el) => el.textContent?.trim())
    expect(items).toContain('/g1/original_style.safetensors')
    expect(items).not.toContain('/g1/copy_a.safetensors')
    expect(items).toHaveLength(3)
  })

  it('3. selecting another candidate moves keep and never marks all; Keep all marks 0 in group', async () => {
    const w = await mountWorkspace()

    await w
      .get('[data-testid="dup-candidate"][data-file-path="/g1/copy_b.safetensors"] [data-testid="dup-keep-candidate"]')
      .trigger('click')
    await settle()

    expect(candidate('/g1/copy_b.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g1/copy_b.safetensors').dataset.marked).toBe('false')
    expect(candidate('/g1/original_style.safetensors').dataset.keep).toBe('false')
    expect(candidate('/g1/original_style.safetensors').dataset.marked).toBe('true')
    expect(candidate('/g1/copy_a.safetensors').dataset.marked).toBe('true')
    // Group still marks 2 files (not all 3).
    const h1Marked = G1_PATHS.filter((p) => candidate(p).dataset.marked === 'true')
    expect(h1Marked).toHaveLength(2)

    // Clicking candidate card body also selects keep.
    await w.get('[data-testid="dup-candidate"][data-file-path="/g2/other.safetensors"]').trigger('click')
    await settle()
    expect(candidate('/g2/other.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g2/keep.safetensors').dataset.marked).toBe('true')

    // Keep all on h1 -> none marked for deletion in h1, summary marked count drops from 3 to 1.
    await groupAction('dup-keep-all', 'h1').click()
    await settle()
    expect(keepAllCardLabels()).toContain('Default keep')
    for (const p of G1_PATHS) {
      expect(candidate(p).dataset.marked).toBe('false')
    }
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('1 files')
    expect(q<HTMLButtonElement>('[data-testid="dup-preview-cleanup"]').disabled).toBe(false)

    // Keep all on h2 as well -> nothing marked and preview disabled.
    await groupAction('dup-keep-all', 'h2').click()
    await settle()
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('No files marked')
    expect(q<HTMLButtonElement>('[data-testid="dup-preview-cleanup"]').disabled).toBe(true)
  })

  it('4. Ignore group persists to localStorage, excludes from cleanup and can be shown/unignored', async () => {
    await mountWorkspace()

    groupAction('dup-ignore-group', 'h1').click()
    await settle()

    expect(localStorage.getItem('lora_manager_ignored_duplicate_hashes')).toBe('["h1"]')
    expect(qa('[data-testid="dup-group-card"]')).toHaveLength(1)
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('1 files')
    expect(q('[data-testid="dup-summary-text"]').textContent).toContain('1 groups')
    expect(q('[data-testid="dup-toggle-ignored"]').textContent).toContain('Show ignored (1)')

    // Toggle Show ignored -> ignored group appears with data-ignored="true" and is not marked.
    ;(q('[data-testid="dup-toggle-ignored"]') as HTMLButtonElement).click()
    await settle()
    expect(qa('[data-testid="dup-group-card"]')).toHaveLength(2)
    expect(q('[data-testid="dup-group-card"][data-hash="h1"]').dataset.ignored).toBe('true')
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('1 files')

    // Unignore restores it to active cleanup.
    groupAction('dup-ignore-group', 'h1').click()
    await settle()
    expect(localStorage.getItem('lora_manager_ignored_duplicate_hashes')).toBe('[]')
    expect(q('[data-testid="dup-group-card"][data-hash="h1"]').dataset.ignored).toBe('false')
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('3 files')
  })

  it('5. Verify hashes sends only non-ignored paths, toasts success and warns+reloads on mismatch', async () => {
    await mountWorkspace()

    groupAction('dup-ignore-group', 'h2').click()
    await settle()

    await q<HTMLButtonElement>('[data-testid="dup-verify"]').click()
    await settle()

    expect(api.verifyDuplicateHashes).toHaveBeenCalledTimes(1)
    const sentPaths = api.verifyDuplicateHashes.mock.calls[0]![0] as string[]
    expect([...sentPaths].sort()).toEqual([...G1_PATHS].sort())
    expect(sentPaths).not.toContain('/g2/keep.safetensors')
    expect(useToastStore().items.some((t) => t.kind === 'success' && t.message === 'All checked files verified with matching SHA256 hashes')).toBe(true)

    // Unignore h2 (reveal ignored first) so both groups are verified, and simulate hash mismatch -> warning + reload.
    ;(q('[data-testid="dup-toggle-ignored"]') as HTMLButtonElement).click()
    await settle()
    groupAction('dup-ignore-group', 'h2').click()
    await settle()
    ;(q('[data-testid="dup-toggle-ignored"]') as HTMLButtonElement).click()
    await settle()
    const fetchCallsBefore = api.fetchDuplicateGroups.mock.calls.length
    api.verifyDuplicateHashes.mockResolvedValueOnce({
      success: true,
      verified_as_duplicates: false,
      mismatched_files: ['/g1/copy_a.safetensors'],
    })

    await q<HTMLButtonElement>('[data-testid="dup-verify"]').click()
    await settle()

    const sentSecond = api.verifyDuplicateHashes.mock.calls[1]![0] as string[]
    expect(sentSecond).toHaveLength(5)
    expect(useToastStore().items.some((t) => t.kind === 'warning' && t.message.includes('1 file(s) had mismatched hashes'))).toBe(true)
    expect(api.fetchDuplicateGroups.mock.calls.length).toBeGreaterThan(fetchCallsBefore)
  })

  it('6. Preview cleanup confirms list, Cancel avoids delete, Confirm deletes, refetches, emits and supports Undo', async () => {
    const w = await mountWorkspace()
    const expectedPaths = ['/g1/copy_a.safetensors', '/g1/copy_b.safetensors', '/g2/other.safetensors']

    await w.get('[data-testid="dup-preview-cleanup"]').trigger('click')
    await settle()
    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).not.toBeNull()
    const shown = qa('[data-testid="dup-confirm-item"]').map((el) => el.textContent?.trim())
    expect(shown).toHaveLength(3)
    expect([...shown].sort()).toEqual([...expectedPaths].sort())

    // Cancel closes without calling delete.
    ;(q('[data-testid="dup-confirm-cancel"]') as HTMLButtonElement).click()
    await settle()
    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).toBeNull()
    expect(api.bulkDeleteModelsByPath).not.toHaveBeenCalled()

    // Reopen and confirm staged delete.
    await w.get('[data-testid="dup-preview-cleanup"]').trigger('click')
    await settle()
    ;(q('[data-testid="dup-confirm-accept"]') as HTMLButtonElement).click()
    await settle(10)

    expect(api.bulkDeleteModelsByPath).toHaveBeenCalledTimes(1)
    expect(api.bulkDeleteModelsByPath).toHaveBeenCalledWith(expectedPaths)
    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).toBeNull()
    expect(api.fetchDuplicateGroups.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(w.emitted('models-changed')).toHaveLength(1)
    expect(qa('[data-testid="dup-group-card"]')).toHaveLength(0)
    expect(document.body.querySelector('[data-testid="dup-empty"]')).not.toBeNull()

    const undoToast = useToastStore().items.find((item) => item.actionLabel === 'Undo')
    expect(undoToast).toBeTruthy()
    expect(undoToast!.message).toContain('3 duplicate file(s)')

    const emitsBeforeUndo = w.emitted('models-changed')!.length
    await undoToast!.onAction!()
    await settle(10)

    expect(api.undoDeleteBatch).toHaveBeenCalledTimes(1)
    expect(api.undoDeleteBatch).toHaveBeenCalledWith('b1')
    expect(useToastStore().items.some((item) => item.kind === 'success' && item.message === 'Restored deleted duplicate files')).toBe(true)
    expect(w.emitted('models-changed')!.length).toBeGreaterThan(emitsBeforeUndo)
  })

  it('7. Delete failure keeps confirmation dialog open with inline error', async () => {
    const w = await mountWorkspace()
    api.bulkDeleteModelsByPath.mockRejectedValueOnce(new Error('Staged delete unavailable'))

    await w.get('[data-testid="dup-preview-cleanup"]').trigger('click')
    await settle()
    ;(q('[data-testid="dup-confirm-accept"]') as HTMLButtonElement).click()
    await settle(10)

    expect(api.bulkDeleteModelsByPath).toHaveBeenCalledTimes(1)
    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).not.toBeNull()
    expect(q('[data-testid="dup-confirm-error"]').textContent).toContain('Staged delete unavailable')
    expect(w.emitted('models-changed')).toBeUndefined()
    expect(q<HTMLButtonElement>('[data-testid="dup-confirm-accept"]').disabled).toBe(false)
  })
})

function keepAllCardLabels(): string[] {
  return qa('[data-testid="dup-keep-all"]').map((el) => el.textContent?.trim() || '')
}
