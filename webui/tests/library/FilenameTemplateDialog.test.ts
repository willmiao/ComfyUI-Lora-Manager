import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import FilenameTemplateDialog from '@/features/library/components/FilenameTemplateDialog.vue'
import { runFilenameTemplate, type FilenameTemplateRunDto } from '@/api/lora'
import { openDownloadProgressSocket } from '@/lib/wsProgress'
import { openLegacy } from '@/runtime/bridge'
import { setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { useToastStore } from '@/stores/toasts'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...actual,
    runFilenameTemplate: vi.fn(),
  }
})

vi.mock('@/lib/wsProgress', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/wsProgress')>()
  return {
    ...actual,
    openDownloadProgressSocket: vi.fn().mockReturnValue({ close: vi.fn() }),
  }
})

vi.mock('@/runtime/bridge', () => ({
  openLegacy: vi.fn(),
  legacyUrlFor: vi.fn(() => '/loras?ui=legacy'),
}))

const mockRun = vi.mocked(runFilenameTemplate)
const mockOpenSocket = vi.mocked(openDownloadProgressSocket)
const mockOpenLegacy = vi.mocked(openLegacy)

let wrappers: VueWrapper[] = []
let pinia: Pinia
let queryClient: QueryClient

async function settle(): Promise<void> {
  await nextTick()
  await flushPromises()
  await nextTick()
}

function mountDialog(props: Record<string, unknown> = {}): VueWrapper {
  const wrapper = mount(FilenameTemplateDialog, {
    attachTo: document.body,
    props: { open: true, ...props },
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

function samplePreview(overrides: Partial<FilenameTemplateRunDto> = {}): FilenameTemplateRunDto {
  return {
    success: true,
    dry_run: true,
    summary: { total: 5, success: 2, skipped: 2, failures: 1 },
    planned_moves: [
      { model: 'Alpha', from: '/root/alpha_v1.safetensors', to: '/root/Artist-Alpha_v1.safetensors' },
      { model: 'Beta', from: '/root/beta.safetensors', to: '/root/Artist-Beta.safetensors' },
    ],
    results: [
      { model: 'Gamma', success: false, message: 'A file named Artist-Gamma.safetensors already exists' },
    ],
    ...overrides,
  }
}

beforeEach(() => {
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  pinia = createPinia()
  queryClient = new QueryClient()
  mockRun.mockReset()
  mockRun.mockResolvedValue(samplePreview())
  mockOpenSocket.mockClear()
  mockOpenSocket.mockReturnValue({ close: vi.fn() })
  mockOpenLegacy.mockReset()
  useToastStore(pinia).clearAll()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  wrappers = []
  useToastStore(pinia).clearAll()
  queryClient.clear()
  document.body.innerHTML = ''
})

describe('FilenameTemplateDialog', () => {
  it('runs dry-run on open with scope paths, shows Moves/Skipped/Issues tabs with counts and separate issue rows', async () => {
    mountDialog({ filePaths: ['/root/alpha_v1.safetensors'], folderPaths: ['/root/sub'] })
    await settle()

    expect(mockRun).toHaveBeenCalledTimes(1)
    expect(mockRun).toHaveBeenCalledWith({
      filePaths: ['/root/alpha_v1.safetensors'],
      folderPaths: ['/root/sub'],
      dryRun: true,
    })

    const dialog = q('filename-template-dialog')
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.classList.contains('w-[min(860px,calc(100vw-32px))]')).toBe(true)
    expect(dialog.textContent).not.toContain('/api/')

    expect(maybeQ('filename-template-summary')).toBeNull()
    expect(maybeQ('filename-template-stat-success')).toBeNull()
    expect(maybeQ('filename-template-stat-skipped')).toBeNull()
    expect(maybeQ('filename-template-stat-failures')).toBeNull()
    expect(maybeQ('filename-template-stat-total')).toBeNull()
    expect(q('filename-template-tab-moves').textContent).toContain('Moves (2)')
    expect(q('filename-template-tab-skipped').textContent).toContain('Skipped (2)')
    expect(q('filename-template-tab-issues').textContent).toContain('Issues (1)')
    expect(q('filename-template-tab-issues').querySelector('span.text-amber')?.textContent).toBe('1')

    expect(qAll('filename-template-row')).toHaveLength(2)
    expect(qAll('filename-template-row')[0].textContent).toContain('alpha_v1.safetensors')
    expect(qAll('filename-template-row')[0].textContent).toContain('Artist-Alpha_v1.safetensors')
    // Issues are NOT mixed into the move list.
    expect(qAll('filename-template-issue-row')).toHaveLength(0)

    q('filename-template-tab-issues').click()
    await nextTick()
    expect(qAll('filename-template-row')).toHaveLength(0)
    expect(qAll('filename-template-issue-row')).toHaveLength(1)
    expect(q('filename-template-issue-row').textContent).toContain('already exists')

    q('filename-template-tab-skipped').click()
    await nextTick()
    expect(maybeQ('filename-template-empty')).not.toBeNull()
    expect(q('filename-template-empty').textContent).toContain('2 skipped')

    expect(q<HTMLButtonElement>('filename-template-apply').disabled).toBe(false)
    expect(q('filename-template-apply').textContent).toContain('Rename 2 files')
    expect(maybeQ('filename-template-footer-note')).toBeNull()
    expect(dialog.textContent).not.toContain('Files keep metadata in place')
    const footerBar = q('filename-template-cancel').parentElement!
    expect(Array.from(footerBar.children).map((el) => el.getAttribute('data-testid'))).toEqual([
      'filename-template-cancel',
      'filename-template-apply',
    ])
    expect(q<HTMLButtonElement>('filename-template-refresh').getAttribute('aria-label')).toBeTruthy()
  })

  it('shows configured pattern from settings and opens native Settings without listener (never classic bridge)', async () => {
    useUiStore(pinia).settings.download_filename_templates = { lora: '{model_name} [{base_model}]' }
    mountDialog()
    await settle()

    expect(q('filename-template-pattern').textContent).toContain('{model_name} [{base_model}]')
    q('filename-template-open-settings').click()
    await nextTick()
    expect(mockOpenLegacy).not.toHaveBeenCalled()
    expect(useUiStore(pinia).settingsDialogOpen).toBe(true)
  })

  it('emits open-settings without opening classic bridge when parent handles open-settings', async () => {
    const onOpenSettings = vi.fn()
    const wrapper = mountDialog({ onOpenSettings })
    await settle()

    q('filename-template-open-settings').click()
    await nextTick()
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('open-settings')).toHaveLength(1)
    expect(mockOpenLegacy).not.toHaveBeenCalled()
    expect(useUiStore(pinia).settingsDialogOpen).toBe(false)
  })

  it('disables Apply when summary.success is 0 and enables when summary.success > 0 via refresh', async () => {
    mockRun.mockResolvedValueOnce(
      samplePreview({
        summary: { total: 4, success: 0, skipped: 4, failures: 0 },
        planned_moves: [],
        results: [],
      }),
    )
    mountDialog()
    await settle()

    expect(q<HTMLButtonElement>('filename-template-apply').disabled).toBe(true)
    expect(q('filename-template-tab-moves').textContent).toContain('Moves (0)')
    expect(q('filename-template-apply').textContent).toContain('Rename 0 files')
    expect(maybeQ('filename-template-empty')).not.toBeNull()

    mockRun.mockResolvedValueOnce(samplePreview())
    q('filename-template-refresh').click()
    await settle()

    expect(mockRun).toHaveBeenLastCalledWith(expect.objectContaining({ dryRun: true }))
    expect(q<HTMLButtonElement>('filename-template-apply').disabled).toBe(false)
  })

  it('calls non-dry-run API on Apply, invalidates loras, shows toast and emits applied + close on full success', async () => {
    mockRun.mockResolvedValueOnce(samplePreview())
    mockRun.mockResolvedValueOnce({
      success: true,
      dry_run: false,
      summary: { total: 2, success: 2, skipped: 0, failures: 0 },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = mountDialog({ filePaths: ['/root/alpha_v1.safetensors'] })
    await settle()

    q('filename-template-apply').click()
    await settle()

    expect(mockRun).toHaveBeenCalledTimes(2)
    expect(mockRun).toHaveBeenNthCalledWith(2, {
      filePaths: ['/root/alpha_v1.safetensors'],
      folderPaths: undefined,
      dryRun: false,
    })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['loras'] })
    expect(wrapper.emitted('applied')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(useToastStore(pinia).items.some((item) => item.kind === 'success')).toBe(true)
  })

  it('shows inline failure review with reasons and keeps dialog open on partial apply failure', async () => {
    mockRun.mockResolvedValueOnce(samplePreview())
    mockRun.mockResolvedValueOnce({
      success: true,
      dry_run: false,
      summary: { total: 3, success: 1, skipped: 0, failures: 2 },
      results: [
        { model: 'Beta', success: false, message: 'Target filename already taken' },
        { model: 'Gamma', success: false, message: 'Permission denied' },
      ],
    })
    const wrapper = mountDialog()
    await settle()

    q('filename-template-apply').click()
    await settle()

    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('applied')).toBeUndefined()
    expect(maybeQ('filename-template-dialog')).not.toBeNull()
    expect(q('filename-template-apply-warning').textContent).toContain('2')
    expect(q('filename-template-tab-issues').getAttribute('aria-selected')).toBe('true')
    expect(q('filename-template-tab-issues').querySelector('span.text-amber')?.textContent).toBe('2')

    const issueText = qAll('filename-template-issue-row').map((el) => el.textContent || '').join(' ')
    expect(issueText).toContain('Target filename already taken')
    expect(issueText).toContain('Permission denied')
    expect(useToastStore(pinia).items.some((item) => item.kind === 'success')).toBe(false)
  })

  it('handles refusal body and network rejection without closing or success toast', async () => {
    mockRun.mockResolvedValueOnce(samplePreview())
    mockRun.mockResolvedValueOnce({ success: false, error: 'Another library operation is already running' })
    const wrapper = mountDialog()
    await settle()

    q('filename-template-apply').click()
    await settle()

    expect(q('filename-template-error').textContent).toContain('Another library operation is already running')
    expect(q('filename-template-error').getAttribute('role')).toBe('alert')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(useToastStore(pinia).items.some((item) => item.kind === 'success')).toBe(false)

    mockRun.mockRejectedValueOnce(new Error('Network disconnected'))
    q('filename-template-apply').click()
    await settle()
    expect(q('filename-template-error').textContent).toContain('Network disconnected')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('handles missing from/to in planned moves gracefully and shows results_truncated note', async () => {
    mockRun.mockResolvedValueOnce(
      samplePreview({
        planned_moves: [{ model: 'OnlyModelName' }],
        results: [],
        results_truncated: true,
      }),
    )
    mountDialog()
    await settle()

    expect(qAll('filename-template-row')).toHaveLength(1)
    expect(q('filename-template-row').textContent).toContain('OnlyModelName')
    expect(maybeQ('filename-template-truncated')).not.toBeNull()
  })

  it('closes on Escape when idle, ignores Escape during apply and restores focus on close (Cancel stays enabled for cancel requests)', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'trigger'
    document.body.appendChild(trigger)
    trigger.focus()

    let resolveApply!: (value: FilenameTemplateRunDto) => void
    mockRun.mockResolvedValueOnce(samplePreview())
    mockRun.mockImplementationOnce(
      () =>
        new Promise<FilenameTemplateRunDto>((resolve) => {
          resolveApply = resolve
        }),
    )

    const wrapper = mountDialog()
    await settle()
    expect(document.activeElement).toBe(q('filename-template-cancel'))

    q('filename-template-apply').click()
    await settle()
    expect(q<HTMLButtonElement>('filename-template-cancel').disabled).toBe(false)

    const busyEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(busyEscape)
    await settle()
    expect(busyEscape.defaultPrevented).toBe(true)
    expect(wrapper.emitted('close')).toBeUndefined()

    // Resolve partial failure so dialog stays open for idle Escape test.
    resolveApply({ success: true, dry_run: false, summary: { total: 2, success: 1, skipped: 0, failures: 1 }, results: [] })
    await settle()
    expect(q<HTMLButtonElement>('filename-template-cancel').disabled).toBe(false)

    await wrapper.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(trigger)

    await wrapper.setProps({ open: true })
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
