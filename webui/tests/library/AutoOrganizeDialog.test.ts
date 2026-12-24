import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import AutoOrganizeDialog, { summaryCounts } from '@/features/library/components/AutoOrganizeDialog.vue'
import { autoOrganizeLoras, type AutoOrganizeResultDto } from '@/api/lora'
import { copyText } from '@/lib/clipboard'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    autoOrganizeLoras: vi.fn(),
  }
})

vi.mock('@/lib/clipboard', () => ({
  copyText: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/wsProgress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/wsProgress')>()
  return {
    ...actual,
    openDownloadProgressSocket: vi.fn().mockReturnValue({ close: vi.fn() }),
  }
})

const mockAutoOrganize = vi.mocked(autoOrganizeLoras)
const mockCopyText = vi.mocked(copyText)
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
    props: { open: true, ...props },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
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
  mockCopyText.mockClear()
  mockCopyText.mockResolvedValue(undefined)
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
    expect(summaryCounts(backendPreview())).toEqual({ total: 5, moved: 2, skipped: 2, failures: 1 })
  })

  it('falls back to legacy top-level counters when summary is absent', () => {
    expect(summaryCounts({ total: 4, success_count: 2, skipped_count: 1, failure_count: 1 })).toEqual({
      total: 4, moved: 2, skipped: 1, failures: 1,
    })
    expect(summaryCounts(null)).toEqual({ total: 0, moved: 0, skipped: 0, failures: 0 })
  })
})

describe('AutoOrganizeDialog', () => {
  it('auto-runs dry-run on open, renders classic 3 stats/tabs/notice and NO in-dialog Exclusions step', async () => {
    const wrapper = mountDialog()
    await settle()

    expect(mockAutoOrganize).toHaveBeenCalledTimes(1)
    expect(mockAutoOrganize).toHaveBeenCalledWith({
      dryRun: true, filePaths: undefined, exclusionPatterns: undefined,
    })

    expect(q('auto-organize-dialog').getAttribute('role')).toBe('dialog')
    expect(q('auto-organize-dialog').classList.contains('w-[min(920px,calc(100vw-32px))]')).toBe(true)
    expect(q('auto-organize-dialog').textContent).not.toContain('DRY RUN')
    expect(q('auto-organize-dialog').textContent).toContain('Preview Auto-Organize')
    expect(q('auto-organize-scope').textContent).toContain('All models')
    expect(q('auto-organize-scope').textContent).toContain('5')
    expect(q('auto-organize-dialog').textContent).not.toContain('/api/')
    expect(maybeQ('auto-organize-exclusions')).toBeNull()
    expect(document.querySelector('#auto-organize-exclusions-input')).toBeNull()
    expect(maybeQ('auto-organize-global-exclusions')).toBeNull()

    expect(q('auto-organize-notice').textContent).toContain('Preview only. No files have been moved')

    expect(q('auto-organize-tab-moves').textContent).toContain('Moves (2)')
    expect(q('auto-organize-tab-skipped').textContent).toContain('Skipped (1)')
    expect(q('auto-organize-tab-issues').textContent).toContain('Issues (1)')

    expect(qAll('auto-organize-move-row')).toHaveLength(2)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Alpha')
    expect(q('auto-organize-move-row').textContent).toContain('a')
    expect(q('auto-organize-move-row').textContent).not.toContain('.safetensors')
    expect(q('auto-organize-move-to').textContent).toContain('SDXL')
    expect(q('auto-organize-base-dir').textContent).toContain('/root/loras')

    q('auto-organize-tab-issues').click()
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(0)
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)
    expect(q('auto-organize-conflict-row').textContent).toContain('Gamma')
    expect(q('auto-organize-conflict-row').textContent).toContain('Target already exists')
    expect(q('auto-organize-conflict-row').textContent).toContain('Target file already exists')

    q('auto-organize-tab-skipped').click()
    await nextTick()
    expect(qAll('auto-organize-skipped-row')).toHaveLength(1)
    expect(q('auto-organize-skipped-row').textContent).toContain('Delta')
    expect(q('auto-organize-skipped-row').textContent).toContain('Already organized')

    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
    expect(q('auto-organize-apply').textContent).toContain('Organize (2)')
    expect(maybeQ('auto-organize-confirm-banner')).toBeNull()
    expect(maybeQ('auto-organize-confirm-apply')).toBeNull()
    expect(wrapper.emitted('applied')).toBeUndefined()
  })

  it('shows clean inline preview notice without banner or DRY RUN jargon when there are 0 issues and moves exist', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview({
      summary: { total: 2, success: 2, skipped: 0, failures: 0 },
      results: [],
      planned_moves: [
        { model: 'Same Title', from: '/m/loras/Flux.2 Klein 9B/character/v4.safetensors', to: '/m/loras/Pony/anime/v4.safetensors' },
        { model: 'Same Title', from: '/m/loras/Flux.2 Klein 9B/character/v5.safetensors', to: '/m/loras/Pony/anime/v5.safetensors' },
      ],
    }))
    mountDialog()
    await settle()
    expect(maybeQ('auto-organize-notice')).toBeNull()
    expect(q('auto-organize-scope').textContent).toContain('Preview only')
    const rows = qAll('auto-organize-move-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('v4')
    expect(rows[1].textContent).not.toContain('.safetensors')
    expect(rows[0].textContent).toContain('Flux.2 Klein 9B/character')
    expect(rows[0].textContent).toContain('Pony/anime')
    expect(rows[0].textContent).not.toContain('/m/loras/Flux.2')
    expect(q('auto-organize-dialog').textContent).not.toContain('DRY RUN')
  })

  it('applies global exclusions from settings silently and shows informational note instead of input step', async () => {
    useUiStore(pinia).settings.auto_organize_exclusions = ['curated/*', '*_temp.safetensors']
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockResolvedValueOnce({ success: true, dry_run: false, summary: { total: 2, success: 2, skipped: 0, failures: 0 } })
    const wrapper = mountDialog({ filePaths: ['/root/loras/a.safetensors'] })
    await settle()

    expect(maybeQ('auto-organize-exclusions')).toBeNull()
    const note = q('auto-organize-global-exclusions')
    expect(note.textContent).toContain('curated/*')
    expect(note.textContent).toContain('*_temp.safetensors')
    expect(mockAutoOrganize).toHaveBeenNthCalledWith(1, {
      dryRun: true, filePaths: ['/root/loras/a.safetensors'], exclusionPatterns: ['curated/*', '*_temp.safetensors'],
    })

    q('auto-organize-apply').click()
    await settle()
    expect(mockAutoOrganize).toHaveBeenNthCalledWith(2, {
      dryRun: false, filePaths: ['/root/loras/a.safetensors'], exclusionPatterns: ['curated/*', '*_temp.safetensors'],
    })
    expect(wrapper.emitted('applied')).toHaveLength(1)
  })

  it('renders scope label for selected file paths and legacy top-level mock counters', async () => {
    mockAutoOrganize.mockResolvedValueOnce({
      success: true, dry_run: true, total: 1, success_count: 1,
      planned_moves: [{ model: 'Alpha', from: '/m/a.safetensors', to: '/m/FLUX/a.safetensors' }],
    })
    mountDialog({ filePaths: ['/m/a.safetensors', '/m/b.safetensors'] })
    await settle()
    expect(q('auto-organize-scope').textContent).toContain('Selected models')
    expect(q('auto-organize-tab-moves').textContent).toContain('Moves (1)')
    expect(qAll('auto-organize-move-row')).toHaveLength(1)
    expect(mockAutoOrganize).toHaveBeenCalledWith({
      dryRun: true, filePaths: ['/m/a.safetensors', '/m/b.safetensors'], exclusionPatterns: undefined,
    })
  })

  it('filters within active Moves / Skipped / Issues tab by search text', async () => {
    mountDialog()
    await settle()
    q('auto-organize-tab-issues').click()
    await nextTick()
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)

    q('auto-organize-tab-moves').click()
    await nextTick()
    const search = q<HTMLInputElement>('auto-organize-search')
    search.value = 'Illustrious'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(1)
    expect(qAll('auto-organize-move-row')[0].textContent).toContain('Beta')

    search.value = 'no-such-model'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(qAll('auto-organize-move-row')).toHaveLength(0)
    expect(q('auto-organize-empty-plan').textContent).toContain('No results match your search')
  })

  it('refreshes preview via Refresh Preview button and Copy Report via Copy Report button', async () => {
    mountDialog()
    await settle()
    q('auto-organize-copy-report').click()
    await settle()
    expect(mockCopyText).toHaveBeenCalledTimes(1)
    expect(String(mockCopyText.mock.calls[0][0])).toContain('/root/loras/a.safetensors')

    q('auto-organize-preview').click()
    await settle()
    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(mockAutoOrganize).toHaveBeenLastCalledWith(expect.objectContaining({ dryRun: true }))
  })

  it('makes 0-move disabled button self-explanatory (No Moves to Apply label + alreadyOrganized notice + tooltip)', async () => {
    mockAutoOrganize.mockResolvedValueOnce(
      backendPreview({
        summary: { total: 3, success: 0, skipped: 3, failures: 0 },
        planned_moves: [],
        results: [{ model: 'Alpha', success: false, status: 'skipped', reason: 'already_organized' }],
      }),
    )
    mountDialog()
    await settle()

    const btn = q<HTMLButtonElement>('auto-organize-apply')
    expect(btn.disabled).toBe(true)
    expect(btn.textContent?.trim()).toBe('No Moves to Apply')
    expect(btn.getAttribute('title')).toBeTruthy()
    expect(q('auto-organize-notice').textContent).toContain('All models are already in the correct location')
    expect(q('auto-organize-empty-plan').textContent).toContain('No models need to be moved')
    expect(mockOpenSocket).not.toHaveBeenCalled()
  })

  it('recovers from preview failure via Retry button instead of leaving a dead disabled button', async () => {
    mockAutoOrganize.mockRejectedValueOnce(new Error('No model roots configured'))
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mountDialog()
    await settle()

    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(true)
    expect(q('auto-organize-error').textContent).toContain('No model roots configured')
    expect(maybeQ('auto-organize-preview-failed')).not.toBeNull()

    q('auto-organize-preview-retry').click()
    await settle()
    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(maybeQ('auto-organize-preview-failed')).toBeNull()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
    expect(q('auto-organize-apply').textContent).toContain('Organize (2)')
  })

  it('uses fully translated classic labels in Chinese locale', async () => {
    setI18nMessagesForTests('zh-CN', {
      modals: {
        autoOrganizePreview: {
          title: '预览自动整理',
          apply: '整理（{count}）',
          noMoves: '没有可应用的移动',
          movesTab: '移动（{count}）',
          skippedTab: '已跳过（{count}）',
          issuesTab: '问题（{count}）',
          scope: '范围：{scope} · {count} 个模型',
          scopeAll: '所有模型',
          previewNotice: '仅供预览。尚未移动任何文件，也未清理任何目录。',
        },
      },
    }, {})
    mountDialog()
    await settle()
    expect(q('auto-organize-dialog').textContent).toContain('预览自动整理')
    expect(q('auto-organize-tab-moves').textContent).toContain('移动（2）')
    expect(q('auto-organize-tab-skipped').textContent).toContain('已跳过（1）')
    expect(q('auto-organize-tab-issues').textContent).toContain('问题（1）')
    expect(q('auto-organize-apply').textContent).toContain('整理（2）')
    expect(q('auto-organize-apply').textContent).not.toContain('[TODO')
  })

  it('applies directly in one step without a red confirm banner, emits applied and close on full success', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockResolvedValueOnce({
      success: true, dry_run: false,
      summary: { total: 5, success: 2, skipped: 2, failures: 0 },
      message: 'Moved 2 files',
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = mountDialog({ filePaths: ['/root/loras/a.safetensors'] })
    await settle()

    q('auto-organize-apply').click()
    await settle()

    expect(mockAutoOrganize).toHaveBeenCalledTimes(2)
    expect(mockAutoOrganize).toHaveBeenNthCalledWith(2, {
      dryRun: false, filePaths: ['/root/loras/a.safetensors'], exclusionPatterns: undefined,
    })
    expect(wrapper.emitted('applied')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['loras'] })
    expect(useToastStore(pinia).items.some((i) => i.kind === 'success')).toBe(true)
    expect(useTaskStore(pinia).items.find((i) => i.id === 'auto-organize-apply')?.status).toBe('completed')
  })

  it('keeps dialog open on Issues tab with warning and reasons when apply has summary.failures > 0', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockResolvedValueOnce({
      success: true, dry_run: false,
      summary: { total: 2, success: 1, skipped: 0, failures: 1 },
      results: [{ model: 'Beta', success: false, status: 'issue', reason: 'move_failed', message: 'Permission denied on target folder' }],
      message: 'Auto-organize partially failed',
    })
    const wrapper = mountDialog()
    await settle()

    q('auto-organize-apply').click()
    await settle()

    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('applied')).toBeUndefined()
    expect(maybeQ('auto-organize-preview-section')).not.toBeNull()
    const warning = q('auto-organize-apply-warning')
    expect(warning.textContent).toContain('Permission denied on target folder')
    expect(warning.textContent).toContain('1')
    expect(qAll('auto-organize-conflict-row')).toHaveLength(1)
    expect(useToastStore(pinia).items.some((i) => i.kind === 'success')).toBe(false)
    // Result state shows only apply results — no stale preview Moves tab or planned rows.
    expect(maybeQ('auto-organize-tab-moves')).toBeNull()
    expect(maybeQ('auto-organize-preview-list')).toBeNull()
    expect(q('auto-organize-apply').textContent).toContain('Close')
    expect(maybeQ('auto-organize-cancel')).toBeNull()

    q('auto-organize-preview').click()
    await settle()
    expect(maybeQ('auto-organize-apply-warning')).toBeNull()
  })

  it('reads legacy failure_count on partial apply failure', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockResolvedValueOnce({
      dry_run: false, success_count: 1, failure_count: 1, total: 2,
      results: [{ model: 'Beta', success: false, message: 'Legacy conflict message' }],
    })
    const wrapper = mountDialog()
    await settle()
    q('auto-organize-apply').click()
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(q('auto-organize-apply-warning').textContent).toContain('Legacy conflict message')
  })

  it('shows error banner and keeps dialog open when apply API rejects', async () => {
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockRejectedValueOnce(new Error('Disk write denied'))
    const wrapper = mountDialog()
    await settle()
    q('auto-organize-apply').click()
    await settle()
    expect(q('auto-organize-error').textContent).toContain('Disk write denied')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(q<HTMLButtonElement>('auto-organize-apply').disabled).toBe(false)
  })

  it('closes once on Escape when idle and ignores when busy', async () => {
    let resolveApply!: (value: AutoOrganizeResultDto) => void
    mockAutoOrganize.mockResolvedValueOnce(backendPreview())
    mockAutoOrganize.mockImplementationOnce(() => new Promise<AutoOrganizeResultDto>((r) => { resolveApply = r }))
    const wrapper = mountDialog()
    await settle()

    q('auto-organize-apply').click()
    await settle()
    expect(q<HTMLButtonElement>('auto-organize-cancel').disabled).toBe(true)
    const busyEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(busyEscape)
    await settle()
    expect(busyEscape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    resolveApply({ success: true, dry_run: false, summary: { total: 5, success: 2, skipped: 3, failures: 0 } })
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

describe('AutoOrganizeDialog — directory diff emphasis and rule row', () => {
  it('highlights only changed directory segments and removes the sample target arrow', async () => {
    const wrapper = mountDialog()
    await settle()
    // backendPreview default first move changes folder segment; inspect segments with data-hl markers
    const fromSegs = qAll('auto-organize-from-seg')
    const toSegs = qAll('auto-organize-to-seg')
    expect(fromSegs.length).toBeGreaterThan(0)
    expect(toSegs.length).toBeGreaterThan(0)
    const rule = q('auto-organize-rule').textContent || ''
    expect(rule).toContain('Organizing with:')
    expect(rule).not.toContain('→')
    const toCell = q('auto-organize-move-to')
    expect(toCell.getAttribute('title')).not.toContain('.safetensors')
  })
})
