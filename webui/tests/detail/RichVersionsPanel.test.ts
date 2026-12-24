import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import type { UpdateVersionItem, UpdateVersionRecord } from '@/api/lora'
import RichVersionsPanel from '@/features/detail/components/RichVersionsPanel.vue'
import { useToastStore } from '@/stores/toasts'
import { useTaskStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import { setI18nMessagesForTests } from '@/i18n'
import { inlineVersionDownloads } from '@/features/download/inlineVersionDownloads'
import { resetI18n } from '../components/fixtures'

const inlineMock = vi.hoisted(() => ({ start: vi.fn() }))
vi.mock('@/features/download/inlineVersionDownloads', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/features/download/inlineVersionDownloads')>()
  inlineMock.start.mockImplementation(async (opts: { version: UpdateVersionItem; modelId: number }) => {
    orig.inlineVersionDownloads[String(opts.version.versionId)] = {
      versionId: opts.version.versionId, modelId: opts.modelId, taskId: 'inline-task-1',
      status: 'running', progress: 40, bytesLabel: '4.0 MB / 10.0 MB', detail: 'Downloading…',
      canCancel: true, earlyAccessUrl: `https://civitai.com/models/${opts.modelId}?modelVersionId=${opts.version.versionId}`,
    }
  })
  return { ...orig, startInlineVersionDownload: inlineMock.start }
})

const api = vi.hoisted(() => ({
  fetchLoraUpdateVersionsRecord: vi.fn(),
  setModelUpdateIgnored: vi.fn(),
  setVersionUpdateIgnored: vi.fn(),
  deleteModelByPath: vi.fn(),
  undoDeleteBatch: vi.fn(),
}))

vi.mock('@/api/lora', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/api/lora')>()
  return {
    ...orig,
    fetchLoraUpdateVersionsRecord: api.fetchLoraUpdateVersionsRecord,
    setModelUpdateIgnored: api.setModelUpdateIgnored,
    setVersionUpdateIgnored: api.setVersionUpdateIgnored,
    deleteModelByPath: api.deleteModelByPath,
    undoDeleteBatch: api.undoDeleteBatch,
  }
})

function makeVersion(overrides: Partial<UpdateVersionItem> = {}): UpdateVersionItem {
  return {
    versionId: 101,
    name: 'v1.0',
    baseModel: 'FLUX.1 D',
    releasedAt: '2026-01-15T12:00:00Z',
    sizeBytes: 20 * 1048576,
    isInLibrary: false,
    shouldIgnore: false,
    previewUrl: 'https://example.test/preview.jpg',
    ...overrides,
  }
}

function makeRecord(overrides: Partial<UpdateVersionRecord> = {}): UpdateVersionRecord {
  return {
    modelId: 42,
    shouldIgnore: false,
    hasUpdate: true,
    versions: [
      makeVersion({
        versionId: 101,
        name: 'v1.0 Flux',
        baseModel: 'FLUX.1 D',
        isInLibrary: true,
        filePath: '/m/v1.safetensors',
        fileCount: 2,
      }),
      makeVersion({
        versionId: 102,
        name: 'v2.0 SDXL',
        baseModel: 'SDXL',
        isInLibrary: false,
        fileCount: 1,
      }),
    ],
    ...overrides,
  }
}

let wrappers: VueWrapper[] = []
let pinia: Pinia

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

async function mountPanel(
  props: Partial<InstanceType<typeof RichVersionsPanel>['$props']> = {},
  options: { versionGrouping?: string } = {},
) {
  pinia = createPinia()
  setActivePinia(pinia)
  if (options.versionGrouping !== undefined) {
    useUiStore().settings = { version_grouping: options.versionGrouping }
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const wrapper = mount(RichVersionsPanel, {
    props: { modelId: 42, currentVersionId: 101, baseModel: 'FLUX.1 D', ...props },
    global: { plugins: [pinia, [VueQueryPlugin, { queryClient }]] },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  await settle()
  return wrapper
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing [data-testid="${testId}"]`)
  return el
}

beforeEach(() => {
  resetI18n()
  inlineMock.start.mockClear()
  document.body.innerHTML = ''
  for (const fn of Object.values(api)) fn.mockReset()
  api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord())
})

afterEach(() => {
  for (const k of Object.keys(inlineVersionDownloads)) delete inlineVersionDownloads[k]
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  if (pinia) useToastStore(pinia).clearAll()
  document.body.innerHTML = ''
})

describe('RichVersionsPanel F02/F03', () => {
  it('renders the no-model info box and skips API when modelId is null', async () => {
    const wrapper = await mountPanel({ modelId: null })
    expect(q('rich-versions-no-model').textContent).toContain(
      'This model has no CivitAI model ID for version tracking.',
    )
    expect(q('rich-versions-no-model').classList.contains('text-xs')).toBe(true)
    expect(api.fetchLoraUpdateVersionsRecord).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="rich-version-row"]').exists()).toBe(false)
  })

  it('defaults to Same base from version_grouping and respects explicit any setting', async () => {
    const wrapper = await mountPanel()
    expect(wrapper.get('[data-testid="versions-filter-same-base"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="versions-filter-all"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(1)

    await wrapper.get('[data-testid="versions-filter-all"]').trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="versions-filter-all"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="versions-filter-all"]').classes()).toContain('bg-active')
    expect(wrapper.get('[data-testid="versions-filter-all"]').classes()).not.toContain('bg-accent')
    expect(wrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(2)

    const anyWrapper = await mountPanel({}, { versionGrouping: 'any' })
    expect(anyWrapper.get('[data-testid="versions-filter-all"]').attributes('aria-pressed')).toBe('true')
    expect(anyWrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(2)
  })

  it('Same base filter compares baseModel case-insensitively and trimmed', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 1, baseModel: ' flux.1 d ' }),
        makeVersion({ versionId: 2, baseModel: 'Flux.1 D' }),
        makeVersion({ versionId: 3, baseModel: 'SDXL' }),
      ],
    }))
    const wrapper = await mountPanel({ baseModel: '  FlUx.1 D ', currentVersionId: 99 })
    expect(wrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(2)
  })

  it('renders F02 rows: 48x60 thumbs + placeholder, solid Current badge, no duplicate EA on library rows, buttons in right column', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, filePath: '/m/v1.safetensors', isEarlyAccess: true, fileCount: 1 }),
        makeVersion({ versionId: 103, name: 'Older local', isInLibrary: true, filePath: '/m/v0.safetensors', previewUrl: '', shouldIgnore: true, fileCount: 1 }),
        makeVersion({ versionId: 102, name: 'Remote', isInLibrary: false, fileCount: 1 }),
      ],
    }))
    const wrapper = await mountPanel()
    const rows = wrapper.findAll('[data-testid="rich-version-row"]')
    expect(rows).toHaveLength(3)
    expect(rows[0]!.attributes('data-current')).toBe('true')

    const currentBadge = rows[0]!.get('[data-testid="rich-badge-current"]')
    expect(currentBadge.text()).toBe('Current')
    expect(currentBadge.classes()).toContain('bg-accent')
    expect(currentBadge.classes()).toContain('text-accent-ink')
    // No redundant In library or Early Access badges on the Current local row
    expect(rows[0]!.find('[data-testid="rich-badge-library"]').exists()).toBe(false)
    expect(rows[0]!.find('[data-testid="rich-badge-ea"]').exists()).toBe(false)

    expect(rows[1]!.find('[data-testid="version-thumb-placeholder"]').classes()).toEqual(expect.arrayContaining(['h-[60px]', 'w-12']))
    expect(rows[1]!.find('[data-testid="rich-badge-library"]').exists()).toBe(true)
    expect(rows[1]!.find('[data-testid="rich-badge-ignored"]').exists()).toBe(true)
    expect(rows[1]!.find('img').exists()).toBe(false) // no img when preview missing

    // Buttons live inside the flex-1 right column (after meta line), aligned with title
    const rightCol = rows[2]!.find('.min-w-0.flex-1')
    expect(rightCol.find('[data-testid="version-download"]').exists()).toBe(true)

    // Title 13px + mono 11px meta
    expect(rows[0]!.find('.text-\\[13px\\]').exists()).toBe(true)
    expect(rows[0]!.find('p.font-mono.text-\\[11px\\]').exists()).toBe(true)
  })

  it('uses translated t() badge labels in the panel', async () => {
    setI18nMessagesForTests('zh-CN', {
      modals: {
        model: {
          versions: {
            badges: { inLibrary: '已在库中', ignored: '已忽略' },
            labels: { earlyAccess: '抢先体验' },
          },
        },
      },
    })
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 201, isInLibrary: true, isEarlyAccess: true, filePath: '/m/v.safetensors' }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 })
    expect(wrapper.get('[data-testid="rich-badge-library"]').text()).toContain('已在库中')
    expect(wrapper.get('[data-testid="rich-badge-library"]').classes().some((c) => c.includes('text-success'))).toBe(true)
  })

  it('multi-file remote row shows BOTH primary Download (text-accent-ink) and N files wizard button', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 102, isInLibrary: false, fileCount: 3 })],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 })
    const dl = wrapper.get('[data-testid="version-download"]')
    expect(dl.text()).toBe('Download')
    expect(dl.classes()).toContain('bg-accent')
    expect(dl.classes()).toContain('text-accent-ink')
    expect(dl.classes()).not.toContain('text-white')

    const filesBtn = wrapper.get('[data-testid="version-download-files"]')
    expect(filesBtn.text()).toBe('3 files')

    await filesBtn.trigger('click')
    expect(wrapper.emitted('open-version-wizard')).toEqual([[expect.objectContaining({ versionId: 102 }), 'files']])

    // Primary Download triggers direct inline download even for multi-file versions
    await dl.trigger('click')
    expect(inlineMock.start).toHaveBeenCalledWith(expect.objectContaining({ modelId: 42 }))
  })

  it('shows Buzz price for any paid version with priceBuzz > 0 and green Free now badge', async () => {
    const paid = {
      ...makeVersion({ versionId: 202, isEarlyAccess: false, isPaid: true, isInLibrary: false, fileCount: 1 }),
      priceBuzz: 150,
    } as UpdateVersionItem
    const free = makeVersion({ versionId: 203, name: 'Free again', isEarlyAccess: false, gateLapsedAt: '2026-12-01T00:00:00Z' })
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({ versions: [paid, free] }))
    const wrapper = await mountPanel({ currentVersionId: 999 })

    const buzz = wrapper.get('[data-testid="version-buzz-price"]')
    expect(buzz.text()).toContain('150 Buzz')
    expect(buzz.classes()).toContain('text-amber')
    expect(wrapper.get('[data-testid="rich-badge-paid"]').text()).toBe('Paid')
    const freeBadge = wrapper.get('[data-testid="rich-badge-free"]')
    expect(freeBadge.text()).toBe('Free now')
    expect(freeBadge.classes()).toContain('text-success')
    expect(freeBadge.classes()).not.toContain('bg-surface-2')
  })

  it('EA badge includes remaining countdown and meta has no English In Library string', async () => {
    const ea = makeVersion({
      versionId: 205, isInLibrary: false, isEarlyAccess: true,
      earlyAccessEndsAt: new Date(Date.now() + 12 * 86400000 + 3600000).toISOString(),
    })
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({ versions: [ea] }))
    const wrapper = await mountPanel({ currentVersionId: 999 })
    expect(wrapper.get('[data-testid="rich-badge-ea"]').text()).toBe('EA · 13d')
    expect(wrapper.find('p.font-mono').text()).not.toContain('In library')
  })

  it('On-site-only row renders disabled Download with reason + View on CivitAI and NO Ignore', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 201, isInLibrary: false, fileCount: 1, usageControl: 'DownloadOnSiteOnly' })],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 })
    const disabledDl = wrapper.get<HTMLButtonElement>('[data-testid="version-download-disabled"]')
    expect(disabledDl.element.disabled).toBe(true)
    expect(disabledDl.attributes('title')).toBeTruthy()
    expect(disabledDl.text()).toBe('Download')
    expect(wrapper.find('[data-testid="version-download"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="version-ignore"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="rich-badge-onsite"]').text()).toBe('On-site only')

    const link = wrapper.get('a[data-testid="version-open-civitai"]')
    expect(link.attributes('href')).toBe('https://civitai.com/models/42?modelVersionId=201')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toContain('noopener')
    expect(link.text()).toContain('View on CivitAI')
  })

  it('in-library single-file hides Download and shows Delete + Ignore version / Unignore', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, fileCount: 1, filePath: '/m/v1.safetensors' }),
        makeVersion({ versionId: 102, isInLibrary: true, fileCount: 3, filePath: '/m/v2.safetensors' }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 })
    expect(wrapper.findAll('[data-testid="version-download"]')).toHaveLength(0)
    expect(wrapper.findAll('[data-testid="version-delete-local"]')).toHaveLength(2)
    const ignore = wrapper.findAll('[data-testid="version-ignore"]')[0]!
    expect(ignore.classes()).toContain('border-line')
    expect(ignore.text()).toBe('Ignore version')

    const updated = makeRecord()
    updated.versions[0] = { ...updated.versions[0]!, shouldIgnore: true }
    api.setVersionUpdateIgnored.mockResolvedValue(updated)
    await ignore.trigger('click')
    await settle()
    expect(api.setVersionUpdateIgnored).toHaveBeenCalledWith(42, 101, true)
    expect(wrapper.findAll('[data-testid="version-ignore"]')[0]!.text()).toBe('Unignore')
  })

  it('multi-select replaces toolbar, hides row Delete/Ignore, disables non-remote rows and toggles Select all', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, fileCount: 1, filePath: '/m/v1.safetensors' }),
        makeVersion({ versionId: 102, isInLibrary: false, fileCount: 1 }),
        makeVersion({ versionId: 103, isInLibrary: false, fileCount: 3 }),
        makeVersion({ versionId: 104, isInLibrary: false, fileCount: 1, usageControl: 'DownloadOnSiteOnly' }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 }, { versionGrouping: 'any' })
    expect(wrapper.find('[data-testid="versions-multi-bar"]').exists()).toBe(false)

    const toggle = wrapper.get('[data-testid="versions-select-toggle"]')
    await toggle.trigger('click')
    await settle()

    expect(wrapper.find('[data-testid="versions-toolbar"]').exists()).toBe(false)
    const bar = wrapper.get('[data-testid="versions-multi-bar"]')
    expect(bar.text()).toContain('Selected 0')
    expect(wrapper.find('[data-testid="version-download"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="version-delete-local"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="version-ignore"]').exists()).toBe(false)

    const boxes = wrapper.findAll<HTMLInputElement>('[data-testid="version-select-checkbox"]')
    expect(boxes).toHaveLength(4)
    const byId = (id: string) => boxes.find((b) => b.attributes('data-version-id') === id)!
    expect(byId('101').element.disabled).toBe(true)
    expect(byId('101').element.parentElement?.getAttribute('title')).toBeTruthy()
    expect(byId('104').element.disabled).toBe(true)
    expect(byId('104').element.parentElement?.getAttribute('title')).toBeTruthy()
    expect(byId('102').element.disabled).toBe(false)
    expect(byId('103').element.disabled).toBe(false)

    const downloadBtn = wrapper.get<HTMLButtonElement>('[data-testid="versions-download-selected"]')
    expect(downloadBtn.classes()).toContain('bg-accent')
    expect(downloadBtn.classes()).toContain('text-accent-ink')
    expect(downloadBtn.element.disabled).toBe(true)

    const selectAll = wrapper.get('[data-testid="versions-select-all"]')
    expect(selectAll.text()).toContain('(2)')
    await selectAll.trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="versions-multi-bar"]').text()).toContain('Selected 2')
    expect(byId('102').element.checked).toBe(true)
    expect(byId('103').element.checked).toBe(true)
    expect(byId('101').element.checked).toBe(false)

    // Toggle clear when all eligible selected
    await selectAll.trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="versions-multi-bar"]').text()).toContain('Selected 0')

    await byId('102').setValue(true)
    await wrapper.get('[data-testid="versions-download-selected"]').trigger('click')
    await settle()
    expect(wrapper.emitted('download-versions-batch')).toEqual([[[102]]])
    expect(wrapper.find('[data-testid="versions-multi-bar"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="versions-toolbar"]').exists()).toBe(true)

    // Exit button also exits multi-select
    await wrapper.get('[data-testid="versions-select-toggle"]').trigger('click')
    await settle()
    await wrapper.get('[data-testid="versions-exit-select"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-testid="versions-multi-bar"]').exists()).toBe(false)
  })

  it('running inline download replaces action buttons with slim progress and Cancel works', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 101, isInLibrary: false, fileCount: 1 })],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 })
    await wrapper.get('[data-testid="version-download"]').trigger('click')
    await settle()

    expect(inlineMock.start).toHaveBeenCalledWith(expect.objectContaining({ modelId: 42 }))
    const prog = wrapper.get('[data-testid="version-download-progress"]')
    expect(prog.text()).toContain('40%')
    expect(prog.find('.h-1').exists()).toBe(true)
    expect(wrapper.find('[data-testid="version-download"]').exists()).toBe(false)

    const cancelSpy = vi.fn()
    useTaskStore().registerCancelHandler('inline-task-1', cancelSpy)
    await wrapper.get('[data-testid="version-download-cancel"]').trigger('click')
    await settle()
    expect(cancelSpy).toHaveBeenCalled()
  })

  it('completed inline state never masks action buttons permanently', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 101, isInLibrary: false, fileCount: 1 })],
    }))
    inlineVersionDownloads['101'] = {
      versionId: 101, modelId: 42, taskId: 't-done', status: 'completed', progress: 100,
      bytesLabel: '10 MB', detail: 'Downloaded', canCancel: false,
      earlyAccessUrl: 'https://civitai.com/models/42?modelVersionId=101',
    }
    const wrapper = await mountPanel({ currentVersionId: 999 })
    expect(wrapper.find('[data-testid="version-download-progress"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="version-download"]').exists()).toBe(true)

    // onSettled dismissing completed state after reload
    inlineMock.start.mockImplementationOnce(async (opts: {
      version: UpdateVersionItem
      onSettled?: (s: { succeeded: number; failed: number; cancelled: number }) => Promise<void>
    }) => {
      inlineVersionDownloads[String(opts.version.versionId)] = {
        versionId: opts.version.versionId, modelId: 42, taskId: 't-done-2', status: 'completed', progress: 100,
        bytesLabel: '', detail: '', canCancel: false, earlyAccessUrl: '',
      }
      await opts.onSettled?.({ succeeded: 1, failed: 0, cancelled: 0 })
    })
    await wrapper.get('[data-testid="version-download"]').trigger('click')
    await settle()
    expect(inlineVersionDownloads['101']).toBeUndefined()
    expect(wrapper.find('[data-testid="version-download"]').exists()).toBe(true)
  })

  it('inline error strip shows Unlock on CivitAI, Retry and dismiss without bulky nested box', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 101, isInLibrary: false, fileCount: 1 })],
    }))
    const errState = {
      versionId: 101, modelId: 42, taskId: 't-err', status: 'error' as const, progress: 10,
      bytesLabel: '', detail: '', canCancel: false, errorText: 'Early Access restriction',
      earlyAccess: true, earlyAccessUrl: 'https://civitai.com/models/42?modelVersionId=101',
    }
    inlineVersionDownloads['101'] = { ...errState }
    const wrapper = await mountPanel({ currentVersionId: 999 })
    const errBox = wrapper.get('[data-testid="version-download-error"]')
    expect(errBox.text()).toContain('Early Access restriction')
    expect(errBox.classes()).toEqual(expect.arrayContaining(['border-danger/35', 'bg-danger/10', 'text-danger']))
    expect(wrapper.get('[data-testid="version-download-ea-link"]').attributes('href')).toBe('https://civitai.com/models/42?modelVersionId=101')

    await wrapper.get('[data-testid="version-download-error-dismiss"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-testid="version-download-error"]').exists()).toBe(false)

    // Restore error and verify Retry triggers direct download again
    inlineVersionDownloads['101'] = { ...errState }
    await settle()
    await wrapper.get('[data-testid="version-download-error-retry"]').trigger('click')
    expect(inlineMock.start).toHaveBeenCalledTimes(1)
  })

  it('toggles model ignore via the Ignore updates switch (role=switch) with cobalt ON track', async () => {
    const updated = makeRecord({ shouldIgnore: true })
    api.setModelUpdateIgnored.mockResolvedValue(updated)
    const wrapper = await mountPanel()

    const sw = wrapper.get('[data-testid="versions-ignore-model"]')
    expect(sw.attributes('role')).toBe('switch')
    expect(sw.attributes('aria-checked')).toBe('false')
    expect(sw.text()).toBe('Ignore updates')

    await sw.trigger('click')
    await settle()
    expect(api.setModelUpdateIgnored).toHaveBeenCalledWith(42, true)
    expect(wrapper.get('[data-testid="versions-ignore-model"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[data-testid="versions-ignore-model"] span.relative').classes()).toContain('bg-accent')
  })

  it('Refresh icon button calls load(true) network refresh and VLM emits filterMode payload', async () => {
    const wrapper = await mountPanel()
    await wrapper.get('[data-testid="rich-versions-refresh"]').trigger('click')
    await settle()
    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenLastCalledWith(42, true)

    await wrapper.get('[data-testid="versions-view-local"]').trigger('click')
    expect(wrapper.emitted('view-local-versions')).toEqual([[{ filterMode: 'same-base' }]])
  })

  it('renders 3 skeleton rows matching row geometry while loading with no record', async () => {
    let resolveReq: ((r: UpdateVersionRecord) => void) | undefined
    api.fetchLoraUpdateVersionsRecord.mockReturnValue(new Promise<UpdateVersionRecord>((res) => { resolveReq = res }))
    const wrapper = await mountPanel()
    expect(wrapper.find('[data-testid="rich-version-row"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="rich-version-skeleton"]')).toHaveLength(3)
    resolveReq!(makeRecord())
    await settle()
    expect(wrapper.find('[data-testid="rich-versions-loading"]').exists()).toBe(false)
  })

  it('renders error state with Retry and friendly filter empty state with Show all versions', async () => {
    api.fetchLoraUpdateVersionsRecord.mockRejectedValueOnce(new Error('Network down'))
    const wrapper = await mountPanel()
    expect(q('rich-versions-error').textContent).toContain('Network down')

    await wrapper.get('[data-testid="rich-versions-retry"]').trigger('click')
    await settle()
    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenLastCalledWith(42, false)
    expect(document.body.querySelector('[data-testid="rich-versions-error"]')).toBeNull()

    // Only SDXL remote versions exist -> Same base against FLUX.1 D yields empty filter card
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 302, baseModel: 'SDXL', isInLibrary: false })],
    }))
    await wrapper.get('[data-testid="rich-versions-refresh"]').trigger('click')
    await settle()
    expect(wrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(0)
    const empty = wrapper.get('[data-testid="rich-versions-empty"]')
    expect(empty.classes()).toContain('border-dashed')
    await wrapper.get('[data-testid="versions-show-all"]').trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="versions-filter-all"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(1)
  })

  it('deletes a local file after confirm, offers Undo toast, and restores on undo', async () => {
    api.deleteModelByPath.mockResolvedValue({ success: true, batch_id: 'batch-1' })
    api.undoDeleteBatch.mockResolvedValue({ success: true })
    const wrapper = await mountPanel()

    await wrapper.get('[data-testid="version-delete-local"]').trigger('click')
    await settle()
    expect(document.body.querySelector('[data-testid="model-confirm-dialog"]')).not.toBeNull()

    const accept = document.body.querySelector<HTMLButtonElement>('[data-testid="model-confirm-accept"]')!
    accept.click()
    await settle()

    expect(api.deleteModelByPath).toHaveBeenCalledWith('/m/v1.safetensors')
    expect(document.body.querySelector('[data-testid="model-confirm-dialog"]')).toBeNull()
    expect(wrapper.emitted('deleted-local')).toEqual([['/m/v1.safetensors']])

    const toastStore = useToastStore()
    expect(toastStore.items).toHaveLength(1)
    expect(toastStore.items[0]!.actionLabel).toBe('Undo')

    await toastStore.items[0]!.onAction!()
    await settle()
    expect(api.undoDeleteBatch).toHaveBeenCalledWith('batch-1')
  })

  it('renders video version previews with a video element and falls back on load error', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(
      makeRecord({
        versions: [makeVersion({ versionId: 301, previewUrl: 'https://cdn.example.test/preview.mp4' })],
      }),
    )
    await mountPanel()
    expect(q<HTMLVideoElement>('version-thumb-video').tagName).toBe('VIDEO')
    q('version-thumb-video').dispatchEvent(new Event('error'))
    await settle()
    expect(q('version-thumb-placeholder')).toBeTruthy()
  })
})
