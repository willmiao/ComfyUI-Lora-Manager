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
  options: { versionGrouping?: string; settings?: Record<string, unknown>; queryClient?: QueryClient } = {},
) {
  pinia = createPinia()
  setActivePinia(pinia)
  if (options.versionGrouping !== undefined || options.settings !== undefined) {
    useUiStore().settings = {
      ...(options.settings || {}),
      ...(options.versionGrouping !== undefined ? { version_grouping: options.versionGrouping } : {}),
    }
  }
  const queryClient = options.queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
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
      'This model is missing a Civitai model id.',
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
    const byVersionId = (id: string) => rows.find((r) => r.attributes('data-version-id') === id)!
    expect(byVersionId('101').attributes('data-current')).toBe('true')
    expect(rows.map((r) => r.attributes('data-version-id'))).toEqual(['103', '102', '101'])

    const currentBadge = byVersionId('101').get('[data-testid="rich-badge-current"]')
    expect(currentBadge.text()).toBe('Current')
    expect(currentBadge.classes()).toContain('bg-accent')
    expect(currentBadge.classes()).toContain('text-accent-ink')
    // No redundant In library or Early Access badges on the Current local row
    expect(byVersionId('101').find('[data-testid="rich-badge-library"]').exists()).toBe(false)
    expect(byVersionId('101').find('[data-testid="rich-badge-ea"]').exists()).toBe(false)

    expect(byVersionId('103').find('[data-testid="version-thumb-placeholder"]').classes()).toEqual(expect.arrayContaining(['h-[60px]', 'w-12']))
    expect(byVersionId('103').find('[data-testid="rich-badge-library"]').exists()).toBe(true)
    expect(byVersionId('103').find('[data-testid="rich-badge-ignored"]').exists()).toBe(true)
    expect(byVersionId('103').find('img').exists()).toBe(false) // no img when preview missing

    // Buttons live inside the flex-1 right column (after meta line), aligned with title
    const rightCol = byVersionId('102').find('.min-w-0.flex-1')
    expect(rightCol.find('[data-testid="version-download"]').exists()).toBe(true)

    // Title and meta use shared body/label type tokens
    expect(byVersionId('101').find('span.lm-t-base.font-semibold').exists()).toBe(true)
    expect(byVersionId('101').find('p.tabular-nums.lm-t-label').exists()).toBe(true)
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
    expect(dl.classes()).toContain('bg-surface-2')
    expect(dl.classes()).toContain('text-ink')
    expect(dl.classes()).toContain('border-line-strong')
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
    const localPaid = {
      ...makeVersion({ versionId: 204, isEarlyAccess: false, isPaid: true, isInLibrary: true, fileCount: 1, filePath: '/m/paid.safetensors' }),
      priceBuzz: 300,
    } as UpdateVersionItem
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({ versions: [paid, free, localPaid] }))
    const wrapper = await mountPanel({ currentVersionId: 999 })

    const buzz = wrapper.get('[data-testid="version-buzz-price"]')
    expect(buzz.text()).toContain('150 Buzz')
    expect(buzz.classes()).toContain('text-amber')
    expect(buzz.attributes('title')).toBeTruthy()
    expect(wrapper.findAll('[data-testid="version-buzz-price"]')).toHaveLength(1)
    expect(wrapper.get('[data-testid="rich-badge-paid"]').text()).toBe('Paid')
    const freeBadge = wrapper.get('[data-testid="rich-badge-free"]')
    expect(freeBadge.text()).toBe('Free Now')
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
    expect(wrapper.find('p.tabular-nums').text()).not.toContain('In library')
  })

  it('On-site-only row renders disabled Download + ⋯ Ignore/Unignore menu, no lone View text link, and icon link on every row', async () => {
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
    expect(wrapper.get('[data-testid="version-more"]').attributes('aria-haspopup')).toBe('menu')
    expect(wrapper.get('[data-testid="rich-badge-onsite"]').text()).toBe('On-Site Only')

    expect(wrapper.find('[data-testid="version-open-civitai"]').exists()).toBe(false)
    const link = wrapper.get('a[data-testid="version-civitai-link"]')
    expect(link.attributes('href')).toBe('https://civitai.com/models/42?modelVersionId=201')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toBe('noopener noreferrer')

    const updated = makeRecord({
      versions: [makeVersion({ versionId: 201, isInLibrary: false, fileCount: 1, usageControl: 'DownloadOnSiteOnly', shouldIgnore: true })],
    })
    api.setVersionUpdateIgnored.mockResolvedValue(updated)
    await wrapper.get('[data-testid="version-more"]').trigger('click')
    expect(wrapper.get('[data-testid="version-ignore"]').text()).toBe('Ignore')
    await wrapper.get('[data-testid="version-ignore"]').trigger('click')
    await settle()
    expect(api.setVersionUpdateIgnored).toHaveBeenCalledWith(42, 201, true)
    // Menu closes after action; ignored row dims and offers Unignore via ⋯ without a persistent Ignore button.
    expect(wrapper.find('[data-testid="version-ignore"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="rich-badge-ignored"]').text()).toBe('Ignored')
    expect(wrapper.get('[data-testid="rich-version-row"]').classes()).toContain('rich-version-row--ignored')
    expect(wrapper.get('[data-testid="rich-badge-ignored"]').classes()).not.toContain('bg-surface-2')
    await wrapper.get('[data-testid="version-more"]').trigger('click')
    expect(wrapper.get('[data-testid="version-ignore"]').text()).toBe('Unignore')
  })

  it('uses one shared row button spec and icons across Download, Delete and N files buttons', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, fileCount: 3, filePath: '/m/v1.safetensors' }),
        makeVersion({ versionId: 102, isInLibrary: false, fileCount: 2, filePath: '' }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 })
    const del = wrapper.get('[data-testid="version-delete-local"]')
    const files = wrapper.get('[data-testid="version-download-files"]')
    const dl = wrapper.get('[data-testid="version-download"]')
    expect(del.text()).toBe('Delete')
    expect(del.find('svg').exists()).toBe(true)
    expect(dl.find('svg').exists()).toBe(true)
    for (const cls of ['h-7', 'rounded-md', 'border', 'px-2.5', 'gap-1.5']) {
      expect(del.classes()).toContain(cls)
      expect(files.classes()).toContain(cls)
      expect(dl.classes()).toContain(cls)
    }
    for (const el of [del, files, dl]) {
      expect(el.classes()).toContain('bg-surface-2')
      expect(el.classes()).not.toContain('bg-accent')
    }
  })

  it('derives one shared min-width CSS variable from the widest natural button width', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, fileCount: 1, filePath: '/m/v1.safetensors' }),
        makeVersion({ versionId: 102, isInLibrary: false, fileCount: 1, filePath: '' }),
      ],
    }))
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const tag = this.tagName.toLowerCase()
      const w = tag === 'svg' ? 13 : tag === 'span' ? (this.textContent === 'Delete' ? 40 : 65) : 0
      return { width: w, height: 20, top: 0, left: 0, right: w, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    })
    try {
      const wrapper = await mountPanel({ currentVersionId: 999 })
      await settle()
      const list = wrapper.get('[data-testid="rich-versions-list"]').element as HTMLElement
      const dl = wrapper.get('[data-testid="version-download"]').element
      const cs = getComputedStyle(dl)
      const gap = parseFloat(cs.gap || '') || 6
      const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
      const border = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0)
      const expectedMax = Math.ceil(13 + gap + 65 + pad + border)
      expect(list.style.getPropertyValue('--lm-version-action-min-w')).toBe(`${expectedMax}px`)
      for (const btn of wrapper.findAll('.lm-version-action-btn')) {
        expect(btn.classes()).toContain('whitespace-nowrap')
      }
    } finally {
      rectSpy.mockRestore()
    }
  })

  it('in-library single-file hides files/Download, multi-file shows N files wizard, plus Delete + ⋯ Ignore menu', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, fileCount: 1, filePath: '/m/v1.safetensors' }),
        makeVersion({ versionId: 102, isInLibrary: true, fileCount: 3, filePath: '/m/v2.safetensors' }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 })
    expect(wrapper.findAll('[data-testid="version-download"]')).toHaveLength(0)
    expect(wrapper.findAll('[data-testid="version-delete-local"]')).toHaveLength(2)
    const filesButtons = wrapper.findAll('[data-testid="version-download-files"]')
    expect(filesButtons).toHaveLength(1)
    expect(filesButtons[0]!.text()).toBe('3 files')
    await filesButtons[0]!.trigger('click')
    expect(wrapper.emitted('open-version-wizard')).toEqual([[expect.objectContaining({ versionId: 102 }), 'files']])

    await wrapper.get('[data-testid="version-more"][data-version-id="101"]').trigger('click')
    const ignore = wrapper.get('[data-testid="version-ignore"][data-version-id="101"]')
    expect(ignore.attributes('role')).toBe('menuitem')
    expect(ignore.text()).toBe('Ignore')

    const updated = makeRecord()
    updated.versions[0] = { ...updated.versions[0]!, shouldIgnore: true }
    api.setVersionUpdateIgnored.mockResolvedValue(updated)
    await ignore.trigger('click')
    await settle()
    expect(api.setVersionUpdateIgnored).toHaveBeenCalledWith(42, 101, true)
    await wrapper.get('[data-testid="version-more"][data-version-id="101"]').trigger('click')
    expect(wrapper.get('[data-testid="version-ignore"][data-version-id="101"]').text()).toBe('Unignore')
  })

  it('closes version ⋯ menu on Escape and outside pointerdown', async () => {
    const wrapper = await mountPanel()
    await wrapper.get('[data-testid="version-more"][data-version-id="101"]').trigger('click')
    expect(wrapper.find('[data-testid="version-more-menu"]').exists()).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    expect(wrapper.find('[data-testid="version-more-menu"]').exists()).toBe(false)

    await wrapper.get('[data-testid="version-more"][data-version-id="101"]').trigger('click')
    expect(wrapper.find('[data-testid="version-more-menu"]').exists()).toBe(true)
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await settle()
    expect(wrapper.find('[data-testid="version-more-menu"]').exists()).toBe(false)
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
    expect(wrapper.find('[data-testid="version-more"]').exists()).toBe(false)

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

  it('inline error strip shows Unlock on Civitai, Retry and dismiss without bulky nested box', async () => {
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

    const viewLocal = wrapper.get('[data-testid="versions-view-local"]')
    expect(viewLocal.classes()).toContain('text-muted')
    expect(viewLocal.classes()).not.toContain('border-accent-border')
    expect(viewLocal.classes()).not.toContain('bg-accent-soft')
    await viewLocal.trigger('click')
    expect(wrapper.emitted('view-local-versions')).toEqual([[{ filterMode: 'same-base', baseModel: 'FLUX.1 D' }]])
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
    expect(empty.text()).toContain('No versions match the current base model filter.')
    await wrapper.get('[data-testid="versions-show-all"]').trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="versions-filter-all"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(1)
  })

  it('shows no-version-history copy (not filter copy) when the model has no versions at all', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({ versions: [] }))
    const wrapper = await mountPanel()
    const empty = wrapper.get('[data-testid="rich-versions-empty"]')
    expect(empty.text()).toContain('No version history available for this model yet.')
    expect(empty.text()).not.toContain('No versions match')
    expect(document.body.querySelector('[data-testid="versions-show-all"]')).toBeNull()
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
    expect(q('version-thumb-video').getAttribute('src')).toBe(
      'https://cdn.example.test/preview.mp4#t=0.001',
    )
    q('version-thumb-video').dispatchEvent(new Event('error'))
    await settle()
    expect(q('version-thumb-placeholder')).toBeTruthy()
  })

  it('renders host-aware Civitai icon link on every row and year + formatFileSize meta', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({
          versionId: 101,
          isInLibrary: true,
          filePath: '/m/a.safetensors',
          sizeBytes: 2 * 1024 * 1024 * 1024,
          releasedAt: '2025-03-04T12:00:00Z',
        }),
        makeVersion({ versionId: 205, isInLibrary: false, sizeBytes: 1536 }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 }, { settings: { civitai_host: 'civitai.green' } })
    const links = wrapper.findAll('a[data-testid="version-civitai-link"]')
    expect(links).toHaveLength(2)
    expect(links[0]!.attributes('href')).toBe('https://civitai.green/models/42?modelVersionId=205')
    expect(links[0]!.attributes('target')).toBe('_blank')
    expect(links[0]!.attributes('rel')).toBe('noopener noreferrer')

    const meta = wrapper.get('[data-version-id="101"] p.tabular-nums').text()
    expect(meta).toContain('2025')
    expect(meta).toContain('Mar')
    expect(meta).toContain('2.0 GB')
    expect(wrapper.get('[data-version-id="205"] p.tabular-nums').text()).toContain('1.5 KB')
  })

  it('uses record current version baseModel for Same base filter and view-local payload', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, baseModel: 'SDXL 1.0', isInLibrary: true, filePath: '/m/cur.safetensors' }),
        makeVersion({ versionId: 102, baseModel: 'sdxl 1.0', isInLibrary: false }),
        makeVersion({ versionId: 103, baseModel: 'FLUX.1 D', isInLibrary: false }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 101, baseModel: 'FLUX.1 D' })
    const ids = wrapper.findAll('[data-testid="rich-version-row"]').map((r) => r.attributes('data-version-id'))
    expect(ids).toEqual(['102', '101'])

    await wrapper.get('[data-testid="versions-view-local"]').trigger('click')
    expect(wrapper.emitted('view-local-versions')).toEqual([[{ filterMode: 'same-base', baseModel: 'SDXL 1.0' }]])
  })

  it('shows local divider only with local above and remote below the first remote row', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 10, isInLibrary: true, filePath: '/m/old.safetensors' }),
        makeVersion({ versionId: 30, isInLibrary: false }),
        makeVersion({ versionId: 20, isInLibrary: true, filePath: '/m/new.safetensors' }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 }, { versionGrouping: 'any' })
    // Desc sort: [30 remote, 20 local, 10 local] -> first remote is at index 0, no divider
    expect(wrapper.find('[data-testid="versions-local-divider"]').exists()).toBe(false)

    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 10, isInLibrary: false }),
        makeVersion({ versionId: 30, isInLibrary: true, filePath: '/m/new.safetensors' }),
        makeVersion({ versionId: 20, isInLibrary: true, filePath: '/m/old.safetensors' }),
      ],
    }))
    await wrapper.get('[data-testid="rich-versions-refresh"]').trigger('click')
    await settle()
    // Desc sort: [30 local, 20 local, 10 remote] -> one divider between local and remote
    expect(wrapper.findAll('[data-testid="versions-local-divider"]')).toHaveLength(1)
    const children = Array.from(wrapper.get('[data-testid="rich-versions-list"]').element.children)
    const sepIdx = children.findIndex((el) => el.getAttribute('data-testid') === 'versions-local-divider')
    expect(sepIdx).toBe(2)
    expect(children[sepIdx + 1]?.getAttribute('data-version-id')).toBe('10')
  })

  it('renders Downloaded and same-base Newer Version badges with expected conditions', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 100, isInLibrary: true, filePath: '/m/local.safetensors' }),
        makeVersion({ versionId: 120, isInLibrary: false, hasBeenDownloaded: true }),
        makeVersion({ versionId: 110, isInLibrary: false, shouldIgnore: true }),
        makeVersion({ versionId: 115, baseModel: 'SDXL', isInLibrary: false }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 999 }, { versionGrouping: 'any' })
    expect(wrapper.get('[data-version-id="120"] [data-testid="rich-badge-downloaded"]').text()).toBe('Downloaded')
    const newerBadge = wrapper.get('[data-version-id="120"] [data-testid="rich-badge-newer"]')
    expect(newerBadge.text()).toBe('Newer Version')
    expect(newerBadge.classes()).toContain('text-amber')
    expect(newerBadge.classes()).not.toContain('bg-surface-2')
    expect(newerBadge.classes()).not.toContain('border')
    // Ignored remote does not get Newer Version
    expect(wrapper.find('[data-version-id="110"] [data-testid="rich-badge-newer"]').exists()).toBe(false)
    // SDXL base has no local version -> not Newer Version
    expect(wrapper.find('[data-version-id="115"] [data-testid="rich-badge-newer"]').exists()).toBe(false)
    // In-library row never gets Downloaded
    expect(wrapper.find('[data-version-id="100"] [data-testid="rich-badge-downloaded"]').exists()).toBe(false)
  })

  it('computes direct download destination in current model directory and falls back cross-base with template', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 202, baseModel: 'flux.1 d', isInLibrary: false, fileCount: 1 }),
        makeVersion({ versionId: 201, baseModel: 'SDXL', isInLibrary: false, fileCount: 1 }),
      ],
    }))
    const wrapper = await mountPanel(
      {
        currentVersionId: 999,
        currentModelFilePath: '/models/loras/flux/sub/current.safetensors',
        currentModelBaseModel: 'FLUX.1 D',
      },
      {
        versionGrouping: 'any',
        settings: {
          civitai_host: 'civitai.red',
          folder_paths: { loras: ['/models/loras', '/other/root'] },
        },
      },
    )
    await wrapper.get('[data-testid="version-download"][data-version-id="202"]').trigger('click')
    expect(inlineMock.start).toHaveBeenLastCalledWith(expect.objectContaining({
      host: 'civitai.red',
      destination: { useDefaultPath: false, rootPath: '/models/loras', subfolder: 'flux/sub' },
    }))

    // Cross-base without templates still uses current directory
    await wrapper.get('[data-testid="version-download"][data-version-id="201"]').trigger('click')
    expect(inlineMock.start).toHaveBeenLastCalledWith(expect.objectContaining({
      destination: { useDefaultPath: false, rootPath: '/models/loras', subfolder: 'flux/sub' },
    }))

    delete inlineVersionDownloads['201']
    delete inlineVersionDownloads['202']
    // With download_path_templates non-empty, cross-base falls back to default path
    const templateWrapper = await mountPanel(
      {
        currentVersionId: 999,
        currentModelFilePath: '/models/loras/flux/sub/current.safetensors',
        currentModelBaseModel: 'FLUX.1 D',
      },
      {
        versionGrouping: 'any',
        settings: {
          folder_paths: { loras: ['/models/loras'] },
          download_path_templates: { lora: '{base_model}' },
        },
      },
    )
    await templateWrapper.get('[data-testid="version-download"][data-version-id="201"]').trigger('click')
    expect(inlineMock.start).toHaveBeenLastCalledWith(expect.objectContaining({
      destination: { useDefaultPath: true, rootPath: '', subfolder: '' },
    }))
    await templateWrapper.get('[data-testid="version-download"][data-version-id="202"]').trigger('click')
    expect(inlineMock.start).toHaveBeenLastCalledWith(expect.objectContaining({
      destination: { useDefaultPath: false, rootPath: '/models/loras', subfolder: 'flux/sub' },
    }))
  })

  it('falls back to containing directory as rootPath when file path is outside known roots', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 202, isInLibrary: false, fileCount: 1 })],
    }))
    const wrapper = await mountPanel(
      { currentVersionId: 999, currentModelFilePath: 'D:\\models\\custom\\sub\\current.safetensors' },
      { settings: { folder_paths: { loras: ['/models/loras'] } } },
    )
    await wrapper.get('[data-testid="version-download"]').trigger('click')
    expect(inlineMock.start).toHaveBeenLastCalledWith(expect.objectContaining({
      destination: { useDefaultPath: false, rootPath: 'D:/models/custom/sub', subfolder: '' },
    }))
  })

  it('emits update-availability on load, refresh, and ignore updates', async () => {
    const wrapper = await mountPanel()
    expect(wrapper.emitted('update-availability')?.[0]).toEqual([true])

    api.fetchLoraUpdateVersionsRecord.mockResolvedValueOnce(makeRecord({ hasUpdate: false }))
    await wrapper.get('[data-testid="rich-versions-refresh"]').trigger('click')
    await settle()
    const events = wrapper.emitted('update-availability')!
    expect(events[events.length - 1]).toEqual([false])

    api.setModelUpdateIgnored.mockResolvedValueOnce(makeRecord({ hasUpdate: true, shouldIgnore: true }))
    await wrapper.get('[data-testid="versions-ignore-model"]').trigger('click')
    await settle()
    const afterIgnore = wrapper.emitted('update-availability')!
    expect(afterIgnore[afterIgnore.length - 1]).toEqual([true])
  })

  it('invalidates list and updates-count caches on ignore even when model-level hasUpdate is unchanged', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined)
    // Keep model-level hasUpdate true (e.g. another base still has updates).
    api.setModelUpdateIgnored.mockResolvedValueOnce(makeRecord({ hasUpdate: true, shouldIgnore: true }))
    api.setVersionUpdateIgnored.mockResolvedValueOnce(makeRecord({ hasUpdate: true }))

    const wrapper = await mountPanel(
      { apiPrefix: 'checkpoints' },
      { versionGrouping: 'any', queryClient },
    )
    invalidateSpy.mockClear()

    await wrapper.get('[data-testid="versions-ignore-model"]').trigger('click')
    await settle()
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['checkpoints', 'list'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['checkpoints', 'updates-count'] })

    invalidateSpy.mockClear()
    await wrapper.get('[data-testid="version-more"][data-version-id="102"]').trigger('click')
    await wrapper.get('[data-testid="version-ignore"][data-version-id="102"]').trigger('click')
    await settle()
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['checkpoints', 'list'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['checkpoints', 'updates-count'] })
  })

  it('emits replacement local file path (preferring same baseModel) on deleted-local', async () => {
    api.deleteModelByPath.mockResolvedValue({ success: true, batch_id: 'batch-rep' })
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 105, baseModel: 'FLUX.1 D', isInLibrary: true, filePath: '/m/del.safetensors' }),
        makeVersion({ versionId: 104, baseModel: 'FLUX.1 D', isInLibrary: true, filePath: '/m/same-base.safetensors' }),
        makeVersion({ versionId: 106, baseModel: 'SDXL', isInLibrary: true, filePath: '/m/other-base.safetensors' }),
      ],
    }))
    const wrapper = await mountPanel({ currentVersionId: 105 }, { versionGrouping: 'any' })
    await wrapper.get('[data-testid="version-delete-local"][data-version-id="105"]').trigger('click')
    await settle()
    document.body.querySelector<HTMLButtonElement>('[data-testid="model-confirm-accept"]')!.click()
    await settle()
    expect(wrapper.emitted('deleted-local')).toEqual([['/m/del.safetensors', '/m/same-base.safetensors']])
  })
})
