import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import AutoOrganizeDialog, { summaryCounts } from '@/features/library/components/AutoOrganizeDialog.vue'
import { autoOrganizeLoras, type AutoOrganizeResultDto } from '@/api/lora'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { setI18nMessagesForTests } from '@/i18n'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    autoOrganizeLoras: vi.fn(),
  }
})

vi.mock('@/lib/wsProgress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/wsProgress')>()
  return {
    ...actual,
    openDownloadProgressSocket: vi.fn().mockReturnValue({ close: vi.fn() }),
  }
})

const mockAutoOrganize = vi.mocked(autoOrganizeLoras)
const mockOpenSocket = vi.mocked(openDownloadProgressSocket)

let wrappers: VueWrapper[] = []
let pinia: Pinia
let queryClient: QueryClient

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(AutoOrganizeDialog, {
    attachTo: document.body,
    props: {
      open: true,
      ...props,
    },
    global: {
      plugins: [pinia, [VueQueryPlugin, { queryClient }]],
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

function maybeQ(testId: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
}

function qAll(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function backendPreview(overrides: Partial<AutoOrganizeResultDto> = {}): AutoOrganizeResultDto {
  return {
    success: true,
    status: 'success',
    dry_run: true,
    summary: { total: 5, success: 2, skipped: 2, failures: 1 },
    planned_moves: [
      { model: 'Alpha', from: '/root/loras/a.safetensors', to: '/root/loras/SDXL/a.safetensors' },
      { model: 'Beta', from: '/root/loras/b.safetensors', to: '/root/loras/Illustrious/b.safetensors' },
    ],
    results: [
      {
        model: 'Gamma',
        success: false,
        status: 'issue',
        reason: 'target_exists',
        message: 'Target file already exists: /root/loras/SDXL/g.safetensors',
      },
      {
        model: 'Delta',
        success: false,
        status: 'skipped',
        reason: 'already_organized',
        message: 'Already in the correct location',
      },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {})
  pinia = createPinia()
  queryClient = new QueryClient()
  mockAutoOrganize.mockReset()
  mockAutoOrganize.mockResolvedValue(backendPreview())
  mockOpenSocket.mockClear()
  mockOpenSocket.mockReturnValue({ close: vi.fn() })
  useToastStore(pinia).clearAll()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  useToastStore(pinia).clearAll()
  queryClient.clear()
  document.body.innerHTML = ''
})

describe('summaryCounts helper', () => {
  it('reads canonical summary.* counters from backend DTO', () => {
    expect(summaryCounts(backendPreview())).toEqual({
      total: 5,
      moved: 2,
      skipped: 2,
      failures: 1,
    })
  })

  it('falls back to legacy top-level counters when summary is absent', () => {
    expect(
      summaryCounts({ total: 4, success_count: 2, skipped_count: 1, failure_count: 1 }),
    ).toEqual({ total: 4, moved: 2, skipped: 1, failures: 1 })
    expect(summaryCounts(null)).toEqual({ total: 0, moved: 0, skipped: 0, failures: 0 })
  })
})

describe('AutoOrganizeDialog', () => {
  it('automatically runs a dry-run preview on open and renders summary.* stat cards, moves and conflicts', async () => {
    const wrapper = mountDialog()
    await settle()

    expect(mockAutoOrganize).toHaveBeenCalledTimes(1)
    expect(mockAutoOrganize).toHaveBeenCalledWith({
      dryRun: true,
      filePaths: undefined,
      exclusionPatterns: undefined,
    })

    expect(q('auto-organize-dialog').getAttribute('role')).toBe('dialog')
    expect(q('auto-organize-dialog').classList.contains('w-[min(920px,calc(100vw-32px))]')).toBe(true)
    expect(q('auto-organize-dry-run-badge').textContent?.trim()).toBe('DRY RUN · 0 MOVED')
    expect(q('auto-organize-dialog').textContent).toContain('Auto-organize · Preview')
    expect(q('auto-organize-scope').textContent?.trim()).toBe('All library models')
    expect(q('auto-organize-dialog').textContent).not.toContain('/api/')

    expect(q('auto-organize-stat-move').textContent?.trim()).toBe('2')
    expect(q('auto-organize-stat-skip').textContent?.trim()).toBe('2')
    expect(q('auto-organize-stat-fail').textContent?.trim()).toBe('1')
    expect(q('auto-organize-stat-total').textContent?.trim()).toBe('5')

    expect(q('auto-organize-tab-all').textContent).toContain('All (3)')
    expect(q('auto-organize-tab-moves').textContent).toContain('Moves (2)')
    expect(q('auto-organize-tab-conflicts').textContent).toContain('Conflicts (1)')

    expect(qAll('auto-organize-move-row')).toHaveLength(2)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Alpha')
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('/root/loras/a.safetensors')
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('/root/loras/SDXL/a.safetensors')

    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)
    expect(q('auto-organize-conflict-row').textContent).toContain('Gamma')
    expect(q('auto-organize-conflict-row').textContent).toContain('Target file already exists')

    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
    expect(q('auto-organize-apply').textContent).toContain('Apply 2 moves')
    expect(maybeQ('auto-organize-confirm-banner')).toBeNull()
    expect(maybeQ('auto-organize-confirm-apply')).toBeNull()
  })

  it('renders scope label for selected file paths and legacy top-level mock counters', async () => {
    mockAutoOrganize.mockResolvedValueOnce({
      success: true,
      dry_run: true,
      total: 1,
      success_count: 1,
      planned_moves: [{ model: 'Alpha', from: '/m/a.safetensors', to: '/m/FLUX/a.safetensors' }],
    })
    mountDialog({ filePaths: ['/m/a.safetensors', '/m/b.safetensors'] })
    await settle()

    expect(q('auto-organize-scope').textContent?.trim()).toBe('2 selected model(s)')
    expect(q('auto-organize-stat-move').textContent?.trim()).toBe('1')
    expect(qAll('auto-organize-move-row')).toHaveLength(1)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Alpha')
    expect(mockAutoOrganize).toHaveBeenCalledWith({
      dryRun: true,
      filePaths: ['/m/a.safetensors', '/m/b.safetensors'],
      exclusionPatterns: undefined,
    })
  })

  it('filters by All / Moves / Conflicts tabs and by search text on model and target path', async () => {
    mountDialog()
    await settle()

    q('auto-organize-tab-conflicts').click()
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(0)
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)

    q('auto-organize-tab-moves').click()
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(2)
    expect(qAll('auto-organize-conflict-row')).toHaveLength(0)

    q('auto-organize-tab-all').click()
    await nextTick()
    const search = q<HTMLInputElement>('auto-organize-search')
    search.value = 'Illustrious'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(qAll('auto-organize-move-row')).toHaveLength(1)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Beta')
    expect(qAll('auto-organize-conflict-row')).toHaveLength(0)

    search.value = 'gamma'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(0)
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)
  })

  it('debounces exclusions edits into automatic re-preview without blanking existing preview', async () => {
    const nextPlan = backendPreview({
      summary: { total: 5, success: 1, skipped: 4, failures: 0 },
      planned_moves: [{ model: 'Alpha', from: '/root/a.safetensors', to: '/root/SDXL/a.safetensors' }],
      results: [],
    })
    mountDialog()
    await settle()

    expect(qAll('auto-organize-move-row')).toHaveLength(2)
    mockAutoOrganize.mockResolvedValueOnce(nextPlan)
    const input = q<HTMLInputElement>('auto-organize-exclusions')
    input.value = ' ignore-me , another '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    // Existing preview stays visible while waiting for debounce.
    expect(maybeQ('auto-organize-preview-section')).not.toBeNull()
    expect(qAll('auto-organize-move-row')).toHaveLength(2)
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(true)

    await new Promise((resolve) => setTimeout(resolve, 400))
    await settle()

    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(mockAutoOrganize).toHaveBeenLastCalledWith({
      dryRun: true,
      filePaths: undefined,
      exclusionPatterns: ['ignore-me', 'another'],
    })
    expect(q('auto-organize-stat-move').textContent?.trim()).toBe('1')
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
  })

  it('refreshes dry-run preview when the Refresh preview button (auto-organize-preview) is clicked', async () => {
    mountDialog()
    await settle()

    q('auto-organize-preview').click()
    await settle()

    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(mockAutoOrganize).toHaveBeenLastCalledWith(expect.objectContaining({ dryRun: true }))
    expect(qAll('auto-organize-move-row').length).toBeGreaterThan(0)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Alpha')
  })

  it('disables Apply and shows empty state when nothing moves', async () => {
    mockAutoOrganize.mockResolvedValueOnce(
      backendPreview({
        summary: { total: 3, success: 0, skipped: 3, failures: 0 },
        planned_moves: [],
        results: [],
      }),
    )
    mountDialog()
    await settle()

    expect(maybeQ('auto-organize-empty-plan')).not.toBeNull()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(true)
    expect(mockOpenSocket).not.toHaveBeenCalled()
  })

  it('applies directly in one step without a red confirm banner, emits applied and close on full success', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockResolvedValueOnce({
      success: true,
      dry_run: false,
      summary: { total: 5, success: 2, skipped: 2, failures: 0 },
      message: 'Moved 2 files',
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = mountDialog({ filePaths: ['/root/loras/a.safetensors'] })
    await settle()

    clickApply()
    await settle()

    expect(maybeQ('auto-organize-confirm-banner')).toBeNull()
    expect(maybeQ('auto-organize-confirm-apply')).toBeNull()
    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(mockAutoOrganize).toHaveBeenNthCalledWith(2, {
      dryRun: false,
      filePaths: ['/root/loras/a.safetensors'],
      exclusionPatterns: undefined,
    })
    expect(wrapper.emitted('applied')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['loras'] })

    const toasts = useToastStore(pinia).items
    expect(toasts.some((item) => item.kind === 'success')).toBe(true)

    const task = useTaskStore(pinia).items.find((item) => item.id === 'auto-organize-apply')
    expect(task?.status).toBe('completed')
  })

  it('keeps dialog open with persistent amber warning and reasons when apply has summary.failures > 0', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockResolvedValueOnce({
      success: true,
      dry_run: false,
      summary: { total: 2, success: 1, skipped: 0, failures: 1 },
      results: [
        {
          model: 'Beta',
          success: false,
          status: 'issue',
          reason: 'move_failed',
          message: 'Permission denied on target folder',
        },
      ],
      message: 'Auto-organize partially failed',
    })
    const wrapper = mountDialog()
    await settle()

    clickApply()
    await settle()

    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('applied')).toBeUndefined()
    expect(maybeQ('auto-organize-dialog')).not.toBeNull()
    expect(maybeQ('auto-organize-preview-section')).not.toBeNull()

    const warning = q('auto-organize-apply-warning')
    expect(warning.textContent).toContain('Permission denied on target folder')
    expect(warning.textContent).toContain('1')
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)
    expect(qAll('auto-organize-conflict-row')[0].textContent).toContain('Permission denied on target folder')

    const toasts = useToastStore(pinia).items
    expect(toasts.some((item) => item.kind === 'success')).toBe(false)

    const task = useTaskStore(pinia).items.find((item) => item.id === 'auto-organize-apply')
    expect(task?.status).toBe('error')

    // User can refresh or retry after partial failure.
    expect(q<HTMLButtonElement>('auto-organize-preview').disabled).toBe(false)
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    q('auto-organize-preview').click()
    await settle()
    expect(maybeQ('auto-organize-apply-warning')).toBeNull()
    expect(mockAutoOrganize).toHaveBeenLastCalledWith(expect.objectContaining({ dryRun: true }))
  })

  it('reads legacy failure_count when summary is missing on partial apply failure', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockResolvedValueOnce({
      dry_run: false,
      success_count: 1,
      failure_count: 1,
      total: 2,
      results: [{ model: 'Beta', success: false, message: 'Legacy conflict message' }],
    })
    const wrapper = mountDialog()
    await settle()

    clickApply()
    await settle()

    expect(wrapper.emitted('close')).toBeUndefined()
    expect(q('auto-organize-apply-warning').textContent).toContain('Legacy conflict message')
  })

  it('shows error banner and keeps dialog open when apply API rejects', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockRejectedValueOnce(new Error('Disk write denied'))
    const wrapper = mountDialog()
    await settle()

    clickApply()
    await settle()

    expect(q('auto-organize-error').textContent).toContain('Disk write denied')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('applied')).toBeUndefined()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
  })

  it('closes once on Escape with defaultPrevented when idle, ignores when closed or busy', async () => {
    let resolveApply!: (value: AutoOrganizeResultDto) => void
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockImplementationOnce(
      () =>
        new Promise<AutoOrganizeResultDto>((resolve) => {
          resolveApply = resolve
        }),
    )
    const wrapper = mountDialog()
    await settle()

    clickApply()
    await settle()
    expect(q<HTMLButtonElement>('auto-organize-cancel').disabled).toBe(true)

    const busyEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(busyEscape)
    await settle()
    expect(busyEscape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    resolveApply({
      success: true,
      dry_run: false,
      summary: { total: 5, success: 2, skipped: 3, failures: 0 },
    })
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.setProps({ open: false })
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('emits close on idle Escape and focuses Cancel on open', async () => {
    const wrapper = mountDialog()
    await settle()

    expect(document.activeElement).toBe(q('auto-organize-cancel'))

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(escape)
    await settle()
    expect(escape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('applied')).toBeUndefined()
  })
})

function clickApply(): void {
  q('auto-organize-apply').click()
}
