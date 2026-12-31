import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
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
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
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
    expect(q('[data-testid="dup-summary-text"]').textContent).toContain('Groups: 2 · Extra copies: 3')
    const h1s = qa('h1')
    expect(h1s).toHaveLength(1)
    expect(h1s[0]!.textContent?.trim()).toBe('Find Duplicates')
    expect(h1s[0]!.className).toContain('lm-t-h1')
    expect(q('[data-testid="dup-summary-bar"]').className).not.toContain('border')
    expect(q('[data-testid="dup-back"]').getAttribute('aria-label')).toBe('Back')
    expect(q('[data-testid="dup-refresh"]').textContent?.trim()).toBe('Refresh')
    expect(qa('[data-testid="dup-group-card"]')).toHaveLength(2)

    expect(candidate('/g1/original_style.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g1/original_style.safetensors').dataset.marked).toBe('false')
    expect(candidate('/g1/copy_a.safetensors').dataset.marked).toBe('true')
    expect(candidate('/g1/copy_b.safetensors').dataset.marked).toBe('true')
    expect(candidate('/g2/keep.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g2/other.safetensors').dataset.marked).toBe('true')

    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('3 marked')
    expect(q('[data-testid="dup-preview-cleanup"]').textContent).toContain('Review & delete (3)')

    expect(w.find('a').exists()).toBe(false)
    await w.get('[data-testid="dup-back"]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('1b. group header shows 8-char muted hash and candidate cards show root plus short directory', async () => {
    api.fetchDuplicateGroups.mockResolvedValueOnce({
      groups: [
        {
          hash: 'abcdef0123456789abcdef0123456789',
          models: [
            model('/models/Flux.1 D/style/a.safetensors', 1024),
            model('/models/Flux.1 D/style/b.safetensors', 1024),
          ],
        },
      ],
      count: 1,
    })
    await mountWorkspace()

    const hashEl = q('[data-testid="dup-group-hash"]')
    expect(hashEl.textContent?.trim()).toBe('abcdef01')
    expect(hashEl.getAttribute('title')).toBe('abcdef0123456789abcdef0123456789')
    expect(hashEl.className).toContain('font-mono')
    expect(hashEl.className).toContain('text-muted')

    const card = candidate('/models/Flux.1 D/style/a.safetensors')
    const pathEl = card.querySelector('[data-testid="dup-candidate-path"]')!
    expect(pathEl.textContent?.trim()).toBe('models/Flux.1 D/style')
    expect(pathEl.getAttribute('title')).toBe('/models/Flux.1 D/style/a.safetensors')
    expect(pathEl.className).not.toContain('font-mono')
    expect(card.querySelector('[data-testid="dup-candidate-root"]')?.textContent?.trim()).toBe('/')
    expect(card.textContent).not.toContain('/models/Flux.1 D/style/a.safetensors')
  })

  it('1c. shows drive and network-share labels outside the truncated directory', async () => {
    api.fetchDuplicateGroups.mockResolvedValueOnce({
      groups: [
        {
          hash: 'h-windows',
          models: [
            model('Y:/Civitai_files/Sorted/loras/lili v2.safetensors', 1024),
            model('Z:/Archive/Deep/Sorted/loras/lili v2-8f50.safetensors', 1024),
            model('//nas/share/backups/loras/lili v2-copy.safetensors', 1024),
          ],
        },
      ],
      count: 1,
    })
    await mountWorkspace()

    const drive = candidate('Y:/Civitai_files/Sorted/loras/lili v2.safetensors')
    expect(drive.querySelector('[data-testid="dup-candidate-root"]')?.textContent?.trim()).toBe('Y:')
    expect(drive.querySelector('[data-testid="dup-candidate-path"]')?.textContent?.trim()).toBe('Civitai_files/Sorted/loras')

    const otherDrive = candidate('Z:/Archive/Deep/Sorted/loras/lili v2-8f50.safetensors')
    expect(otherDrive.querySelector('[data-testid="dup-candidate-root"]')?.textContent?.trim()).toBe('Z:')
    expect(otherDrive.querySelector('[data-testid="dup-candidate-path"]')?.textContent?.trim()).toBe('…/Deep/Sorted/loras')

    const share = candidate('//nas/share/backups/loras/lili v2-copy.safetensors')
    expect(share.querySelector('[data-testid="dup-candidate-root"]')?.textContent?.trim()).toBe('//nas/share')
    expect(share.querySelector('[data-testid="dup-candidate-path"]')?.textContent?.trim()).toBe('backups/loras')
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
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('3 marked')

    await w.get('[data-testid="dup-preview-cleanup"]').trigger('click')
    await settle()
    const pathEls = qa('[data-testid="dup-confirm-item-path"]')
    const items = pathEls.map((el) => el.getAttribute('title'))
    expect(items).toContain('/g1/original_style.safetensors')
    expect(items).not.toContain('/g1/copy_a.safetensors')
    expect(items).toHaveLength(3)
  })

  it('3. selecting candidate card button moves keep; Keep all marks 0 and Reset keep restores default', async () => {
    const w = await mountWorkspace()

    await w
      .get('[data-testid="dup-candidate"][data-file-path="/g1/copy_b.safetensors"]')
      .trigger('click')
    await settle()

    expect(candidate('/g1/copy_b.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g1/copy_b.safetensors').getAttribute('aria-pressed')).toBe('true')
    expect(candidate('/g1/copy_b.safetensors').dataset.marked).toBe('false')
    expect(candidate('/g1/original_style.safetensors').dataset.keep).toBe('false')
    expect(candidate('/g1/original_style.safetensors').getAttribute('aria-pressed')).toBe('false')
    expect(candidate('/g1/original_style.safetensors').dataset.marked).toBe('true')
    expect(candidate('/g1/copy_a.safetensors').dataset.marked).toBe('true')
    // Group still marks 2 files (not all 3).
    const h1Marked = G1_PATHS.filter((p) => candidate(p).dataset.marked === 'true')
    expect(h1Marked).toHaveLength(2)

    // Clicking another candidate card button also selects keep.
    await w.get('[data-testid="dup-candidate"][data-file-path="/g2/other.safetensors"]').trigger('click')
    await settle()
    expect(candidate('/g2/other.safetensors').dataset.keep).toBe('true')
    expect(candidate('/g2/keep.safetensors').dataset.marked).toBe('true')

    // Keep all on h1 -> none marked for deletion in h1, action becomes Reset keep.
    await groupAction('dup-keep-all', 'h1').click()
    await settle()
    expect(keepAllCardLabels()).toContain('Reset keep')
    for (const p of G1_PATHS) {
      expect(candidate(p).dataset.marked).toBe('false')
    }
    expect(q('[data-testid="dup-marked-summary"]').textContent?.trim()).toBe('1 marked · 100 B')
    expect(q<HTMLButtonElement>('[data-testid="dup-preview-cleanup"]').disabled).toBe(false)

    // Reset keep on h1 restores default keep (strategy first -> G1_PATHS[0]).
    await groupAction('dup-keep-all', 'h1').click()
    await settle()
    expect(groupAction('dup-keep-all', 'h1').textContent?.trim()).toBe('Keep all')
    expect(candidate(G1_PATHS[0]!).dataset.keep).toBe('true')
    expect(candidate(G1_PATHS[1]!).dataset.marked).toBe('true')
    expect(q('[data-testid="dup-marked-summary"]').textContent?.trim()).toBe('3 marked · 500 B')

    // Keep all on both groups -> concise 0 files summary (no long safety copy) and preview disabled.
    await groupAction('dup-keep-all', 'h1').click()
    await groupAction('dup-keep-all', 'h2').click()
    await settle()
    const zeroSummary = q('[data-testid="dup-marked-summary"]').textContent?.trim()
    expect(zeroSummary).toBe('0 marked · 0 B')
    expect(q('[data-testid="dup-cleanup-bar"]').textContent).not.toContain('file(s)')
    expect(q('[data-testid="dup-cleanup-bar"]').textContent).not.toContain('Safety invariant')
    expect(q<HTMLButtonElement>('[data-testid="dup-preview-cleanup"]').disabled).toBe(true)
  })

  it('4. Ignore group persists to localStorage, excludes from cleanup and can be shown/unignored', async () => {
    await mountWorkspace()

    groupAction('dup-ignore-group', 'h1').click()
    await settle()

    expect(localStorage.getItem('lora_manager_ignored_duplicate_hashes')).toBe('["h1"]')
    expect(qa('[data-testid="dup-group-card"]')).toHaveLength(1)
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('1 marked')
    expect(q('[data-testid="dup-summary-text"]').textContent).toContain('Groups: 1')
    expect(q('[data-testid="dup-toggle-ignored"]').textContent).toContain('Show ignored (1)')

    // Toggle Show ignored -> ignored group appears with data-ignored="true" and is not marked.
    ;(q('[data-testid="dup-toggle-ignored"]') as HTMLButtonElement).click()
    await settle()
    expect(qa('[data-testid="dup-group-card"]')).toHaveLength(2)
    expect(q('[data-testid="dup-group-card"][data-hash="h1"]').dataset.ignored).toBe('true')
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('1 marked')

    // Unignore restores it to active cleanup.
    groupAction('dup-ignore-group', 'h1').click()
    await settle()
    expect(localStorage.getItem('lora_manager_ignored_duplicate_hashes')).toBe('[]')
    expect(q('[data-testid="dup-group-card"][data-hash="h1"]').dataset.ignored).toBe('false')
    expect(q('[data-testid="dup-marked-summary"]').textContent).toContain('3 marked')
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

    // Each group is verified in its own request so group 2 is never compared to group 1's hash.
    expect(api.verifyDuplicateHashes).toHaveBeenCalledTimes(3)
    expect(api.verifyDuplicateHashes.mock.calls[1]![0]).toEqual(G1_PATHS)
    expect(api.verifyDuplicateHashes.mock.calls[2]![0]).toEqual(G2_PATHS)
    expect(useToastStore().items.some((t) => t.kind === 'warning' && t.message.includes('Mismatched files: 1'))).toBe(true)
    expect(api.fetchDuplicateGroups.mock.calls.length).toBeGreaterThan(fetchCallsBefore)
  })

  it('5b. Verify hashes checks each visible group separately with no false cross-group mismatch', async () => {
    await mountWorkspace()

    // Simulate real backend behavior: only files matching file_paths[0] hash match.
    const groupHashes: Record<string, string> = {
      [G1_PATHS[0]!]: 'hash-one',
      [G1_PATHS[1]!]: 'hash-one',
      [G1_PATHS[2]!]: 'hash-one',
      [G2_PATHS[0]!]: 'hash-two',
      [G2_PATHS[1]!]: 'hash-two',
    }
    api.verifyDuplicateHashes.mockImplementation(async (paths: string[]) => {
      const firstHash = groupHashes[paths[0]!]
      const mismatched = paths.filter((p) => groupHashes[p] !== firstHash)
      return {
        success: true,
        verified_as_duplicates: mismatched.length === 0,
        mismatched_files: mismatched,
        new_hash_map: Object.fromEntries(mismatched.map((p) => [p, groupHashes[p]])),
      }
    })

    const fetchCallsBefore = api.fetchDuplicateGroups.mock.calls.length
    await q<HTMLButtonElement>('[data-testid="dup-verify"]').click()
    await settle()

    expect(api.verifyDuplicateHashes).toHaveBeenCalledTimes(2)
    expect(api.verifyDuplicateHashes.mock.calls[0]![0]).toEqual(G1_PATHS)
    expect(api.verifyDuplicateHashes.mock.calls[1]![0]).toEqual(G2_PATHS)
    expect(useToastStore().items.some((t) => t.kind === 'success' && t.message === 'All checked files verified with matching SHA256 hashes')).toBe(true)
    expect(useToastStore().items.some((t) => t.kind === 'warning')).toBe(false)
    expect(useToastStore().items.some((t) => t.kind === 'error')).toBe(false)
    expect(api.fetchDuplicateGroups.mock.calls.length).toBe(fetchCallsBefore)
    expect(q<HTMLButtonElement>('[data-testid="dup-verify"]').disabled).toBe(false)
  })

  it('5c. Verify mismatch reload preserves valid manual keepMap and dedupes mismatched count', async () => {
    await mountWorkspace()

    // Manually pick copy_b in group h1 and KEEP_ALL in group h2.
    q<HTMLElement>(`[data-testid="dup-candidate"][data-file-path="${G1_PATHS[2]}"]`).click()
    groupAction('dup-keep-all', 'h2').click()
    await settle()
    expect(candidate(G1_PATHS[2]!).dataset.keep).toBe('true')

    api.verifyDuplicateHashes
      .mockResolvedValueOnce({
        success: true,
        verified_as_duplicates: false,
        mismatched_files: [G1_PATHS[0], G1_PATHS[1]],
      })
      .mockResolvedValueOnce({
        success: true,
        verified_as_duplicates: false,
        mismatched_files: [G1_PATHS[1], G2_PATHS[1]],
      })

    await q<HTMLButtonElement>('[data-testid="dup-verify"]').click()
    await settle()

    expect(api.verifyDuplicateHashes).toHaveBeenCalledTimes(2)
    expect(useToastStore().items.some((t) => t.kind === 'warning' && t.message.includes('Mismatched files: 3'))).toBe(true)
    expect(api.fetchDuplicateGroups.mock.calls.length).toBeGreaterThanOrEqual(2)
    // Manual keep for h1 and KEEP_ALL for h2 survive the verification reload.
    expect(candidate(G1_PATHS[2]!).dataset.keep).toBe('true')
    expect(candidate(G2_PATHS[0]!).dataset.marked).toBe('false')
    expect(candidate(G2_PATHS[1]!).dataset.marked).toBe('false')
  })

  it('5d. Verify continues remaining groups on network error, shows error toast and resets verifyBusy', async () => {
    await mountWorkspace()

    api.verifyDuplicateHashes
      .mockRejectedValueOnce(new Error('Network unreachable'))
      .mockResolvedValueOnce({ success: true, verified_as_duplicates: true })

    await q<HTMLButtonElement>('[data-testid="dup-verify"]').click()
    await settle()

    expect(api.verifyDuplicateHashes).toHaveBeenCalledTimes(2)
    const errorToasts = useToastStore().items.filter((t) => t.kind === 'error')
    expect(errorToasts.some((t) => t.message.includes('Failed hash checks: 1'))).toBe(true)
    expect(useToastStore().items.some((t) => t.kind === 'success')).toBe(false)
    expect(useToastStore().items.some((t) => t.kind === 'warning')).toBe(false)
    expect(q<HTMLButtonElement>('[data-testid="dup-verify"]').disabled).toBe(false)
  })

  it('11. loadGroups ignores out-of-order stale responses when scope changes quickly', async () => {
    const w = await mountWorkspace({ activeFolder: '/f1' })
    const staleGroups: DuplicateGroup[] = [
      {
        hash: 'stale-hash',
        models: [model('/stale/a.safetensors', 10), model('/stale/b.safetensors', 10)],
      },
    ]
    const freshGroups: DuplicateGroup[] = [
      {
        hash: 'fresh-hash',
        models: [model('/fresh/a.safetensors', 10), model('/fresh/b.safetensors', 10)],
      },
    ]

    let resolveStale!: (value: { groups: DuplicateGroup[]; count: number }) => void
    const stalePromise = new Promise<{ groups: DuplicateGroup[]; count: number }>((r) => {
      resolveStale = r
    })
    api.fetchDuplicateGroups
      .mockReturnValueOnce(stalePromise)
      .mockResolvedValueOnce({ groups: freshGroups, count: 1 })

    await w.get('[data-testid="dup-scope-select"]').setValue('folder')
    await w.setProps({ activeFolder: '/f2' })
    await settle()

    // Newer request resolved while stale request is still pending.
    expect(qa('[data-testid="dup-group-card"]').map((el) => el.dataset.hash)).toEqual(['fresh-hash'])
    expect(document.body.querySelector('[data-testid="dup-loading"]')).toBeNull()

    resolveStale({ groups: staleGroups, count: 1 })
    await settle()

    expect(qa('[data-testid="dup-group-card"]').map((el) => el.dataset.hash)).toEqual(['fresh-hash'])
    expect(document.body.querySelector('[data-testid="dup-loading"]')).toBeNull()
  })

  it('6. Preview cleanup confirms list, Cancel avoids delete, Confirm deletes, refetches, emits and supports Undo', async () => {
    const w = await mountWorkspace()
    const expectedPaths = ['/g1/copy_a.safetensors', '/g1/copy_b.safetensors', '/g2/other.safetensors']

    await w.get('[data-testid="dup-preview-cleanup"]').trigger('click')
    await settle()
    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).not.toBeNull()
    const shown = qa('[data-testid="dup-confirm-item-path"]').map((el) => el.getAttribute('title'))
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
    expect(undoToast!.message).toBe('3 duplicate files staged for deletion')
    expect(undoToast!.message).not.toContain('file(s)')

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

  it('7b. Confirm button unifies busy label to Deleting… and uses the destructive CTA', async () => {
    const w = await mountWorkspace()
    let resolveDelete!: (value: unknown) => void
    api.bulkDeleteModelsByPath.mockReturnValueOnce(
      new Promise((r) => {
        resolveDelete = r
      }),
    )

    await w.get('[data-testid="dup-preview-cleanup"]').trigger('click')
    await settle()
    const accept = q<HTMLButtonElement>('[data-testid="dup-confirm-accept"]')
    expect(accept.textContent?.trim()).toBe('Delete 3 files')
    expect(accept.className).toContain('bg-coral')
    expect(accept.className).toContain('text-coral-ink')

    accept.click()
    await settle()
    expect(accept.textContent?.trim()).toBe('Deleting…')
    expect(accept.textContent).not.toContain('staged delete')
    expect(accept.disabled).toBe(true)

    resolveDelete({ success: true, total_deleted: 3, batch_id: 'b-busy' })
    await settle(10)
    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).toBeNull()
  })

  it('8. Single keep signal: accent ring + check circle on kept card, hover hint on others, no redundant labels', async () => {
    const w = await mountWorkspace()

    const orig = candidate('/g1/original_style.safetensors')
    expect(orig.tagName).toBe('BUTTON')
    expect(orig.getAttribute('aria-label')).toBe('Keep this file')
    expect(orig.getAttribute('aria-pressed')).toBe('true')
    expect(orig.className).toContain('ring-2')
    expect(orig.className).toContain('ring-accent')
    expect(orig.parentElement?.className).toContain('grid')
    expect(orig.parentElement?.className).not.toContain('flex-[1_1_200px]')
    const keptBadge = orig.querySelector<HTMLElement>('[data-testid="dup-keep-badge"]')!
    expect(keptBadge).not.toBeNull()
    expect(keptBadge.className).toContain('rounded-full')
    expect(keptBadge.className).toContain('bg-accent')
    expect(keptBadge.className).toContain('text-accent-ink')
    expect(orig.querySelector('[data-testid="dup-candidate-meta"]')?.textContent).toContain('FLUX.1 D')

    const copyA = candidate('/g1/copy_a.safetensors')
    expect(copyA.getAttribute('aria-pressed')).toBe('false')
    expect(copyA.getAttribute('aria-label')).toBe('Keep this file')
    expect(copyA.className.split(/\s+/)).not.toContain('ring-2')
    expect(copyA.querySelector('[data-testid="dup-keep-badge"]')).toBeNull()
    const hint = copyA.querySelector<HTMLElement>('[data-testid="dup-keep-hint"]')!
    expect(hint).not.toBeNull()
    expect(hint.textContent?.trim()).toBe('Keep')
    expect(hint.className).toContain('opacity-0')
    expect(hint.className).toContain('group-hover:opacity-100')

    // Triple keep signals and bottom status button are gone.
    expect(qa('[data-testid="dup-original-label"]')).toHaveLength(0)
    expect(qa('[data-testid="dup-copy-label"]')).toHaveLength(0)
    expect(qa('[data-testid="dup-keep-candidate"]')).toHaveLength(0)
    expect(qa('[data-testid="dup-marked-badge"]')).toHaveLength(0)
    for (const card of qa('[data-testid="dup-candidate"]')) {
      expect(card.textContent).not.toContain('Original')
      expect(card.textContent).not.toContain('Copy')
      expect(card.textContent).not.toContain('Keeping this file')
      expect(card.textContent).not.toContain('Keep instead')
    }

    expect(q('[data-testid="dup-group-card"][data-hash="h1"] [data-testid="dup-group-marked-size"]').textContent?.trim()).toMatch(/^Marked /)
    expect(q('[data-testid="dup-marked-summary"]').textContent?.trim()).toBe('3 marked · 500 B')
    expect(q('[data-testid="dup-marked-summary"]').className).toContain('font-mono')
    expect(document.body.querySelector('[data-testid="dup-marked-count-badge"]')).toBeNull()
    expect(q<HTMLButtonElement>('[data-testid="dup-preview-cleanup"]').className).toContain('bg-coral')
    expect(q<HTMLButtonElement>('[data-testid="dup-preview-cleanup"]').className).toContain('text-coral-ink')

    // Clicking another card switches the single kept indicator.
    await w.get('[data-testid="dup-candidate"][data-file-path="/g1/copy_b.safetensors"]').trigger('click')
    await settle()
    const newKept = candidate('/g1/copy_b.safetensors')
    expect(newKept.getAttribute('aria-pressed')).toBe('true')
    expect(newKept.querySelector('[data-testid="dup-keep-badge"]')).not.toBeNull()
    expect(orig.getAttribute('aria-pressed')).toBe('false')
    expect(orig.querySelector('[data-testid="dup-keep-badge"]')).toBeNull()
    expect(orig.dataset.marked).toBe('true')
    expect(w.findAll('[data-testid="dup-keep-badge"]')).toHaveLength(2)
  })

  it('9. Confirm dialog renders concise subtitle, manifest rows, destructive CTA and footer with only Cancel + Delete', async () => {
    const w = await mountWorkspace()

    groupAction('dup-ignore-group', 'h2').click()
    await settle()

    await w.get('[data-testid="dup-preview-cleanup"]').trigger('click')
    await settle()

    expect(q('[data-testid="dup-confirm-subtitle"]').textContent?.trim()).toBe('Keep 1 file per group · Undo within 20s')
    expect(q('[data-testid="dup-confirm-dialog"]').textContent).not.toContain('One file stays kept in every marked group')
    expect(q('[data-testid="dup-confirm-dialog"]').textContent).not.toContain('Safety invariant')

    const rows = qa('[data-testid="dup-confirm-item"]')
    expect(rows).toHaveLength(2)
    const first = rows[0]!
    expect(first.querySelector('[data-testid="dup-confirm-item-name"]')?.textContent).toContain('.safetensors')
    const firstPath = first.querySelector('[data-testid="dup-confirm-item-path"]')!
    expect(firstPath.getAttribute('title')).toMatch(/^\/g1\//)
    expect(firstPath.textContent).not.toMatch(/^\//)
    expect(first.querySelector('[data-testid="dup-confirm-item-size"]')?.textContent).toBe('200 B')
    expect(first.querySelector('img.h-11.w-9, div.h-11.w-9')).not.toBeNull()

    expect(document.body.querySelector('[data-testid="dup-confirm-footer-note"]')).toBeNull()
    expect(q('[data-testid="dup-confirm-dialog"]').textContent).not.toContain('Library refreshes after cleanup')
    const accept = q<HTMLButtonElement>('[data-testid="dup-confirm-accept"]')
    expect(accept.className).toContain('bg-coral')
    expect(accept.className).toContain('text-coral-ink')
    expect(accept.textContent?.trim()).toBe('Delete 2 files')
    const footerButtons = accept.parentElement!.querySelectorAll('button')
    expect(footerButtons).toHaveLength(2)
    expect(footerButtons[0]!.getAttribute('data-testid')).toBe('dup-confirm-cancel')
    expect(footerButtons[0]!.textContent?.trim()).toBe('Cancel')

    ;(q('[data-testid="dup-confirm-close"]') as HTMLButtonElement).click()
    await settle()
    expect(document.body.querySelector('[data-testid="dup-confirm-dialog"]')).toBeNull()
    expect(api.bulkDeleteModelsByPath).not.toHaveBeenCalled()
  })

  it('10. Undo toast uses singular form without file(s) parentheses for a single staged file', async () => {
    await mountWorkspace()
    groupAction('dup-keep-all', 'h1').click()
    await settle()
    ;(q('[data-testid="dup-preview-cleanup"]') as HTMLButtonElement).click()
    await settle()
    ;(q('[data-testid="dup-confirm-accept"]') as HTMLButtonElement).click()
    await settle(10)

    const infoToast = useToastStore().items.find((item) => item.actionLabel === 'Undo')
    expect(infoToast).toBeTruthy()
    expect(infoToast!.message).toBe('1 duplicate file staged for deletion')
  })
})

function keepAllCardLabels(): string[] {
  return qa('[data-testid="dup-keep-all"]').map((el) => el.textContent?.trim() || '')
}
