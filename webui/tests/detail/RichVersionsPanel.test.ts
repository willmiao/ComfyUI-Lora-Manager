import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import type { UpdateVersionItem, UpdateVersionRecord } from '@/api/lora'
import RichVersionsPanel from '@/features/detail/components/RichVersionsPanel.vue'
import { useToastStore } from '@/stores/toasts'
import { useTaskStore } from '@/stores/tasks'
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
        isEarlyAccess: true,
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

async function mountPanel(props: Partial<InstanceType<typeof RichVersionsPanel>['$props']> = {}) {
  pinia = createPinia()
  setActivePinia(pinia)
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

describe('RichVersionsPanel', () => {
  it('renders the no-model info box and skips API when modelId is null', async () => {
    const wrapper = await mountPanel({ modelId: null })
    expect(q('rich-versions-no-model').textContent).toContain(
      'This model has no CivitAI model ID for version tracking.',
    )
    expect(api.fetchLoraUpdateVersionsRecord).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="rich-version-row"]').exists()).toBe(false)
  })

  it('loads record and renders rows, badges, multi-file label and current marker', async () => {
    const wrapper = await mountPanel()
    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenCalledWith(42, false)
    const rows = wrapper.findAll('[data-testid="rich-version-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.attributes('data-current')).toBe('true')
    expect(rows[1]!.attributes('data-current')).toBe('false')
    expect(wrapper.find('[data-testid="rich-badge-library"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="rich-badge-ea"]').exists()).toBe(true)
    const downloads = wrapper.findAll('[data-testid="version-download"]')
    expect(downloads[0]!.text()).toBe('2 files')
    expect(downloads[1]!.text()).toBe('Download')
    expect(wrapper.findAll('[data-testid="version-delete-local"]')).toHaveLength(1)
  })

  it('filters Same base then restores All', async () => {
    const wrapper = await mountPanel()
    await wrapper.get('[data-testid="versions-filter-same-base"]').trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="versions-filter-same-base"]').attributes('aria-pressed')).toBe('true')
    const narrowed = wrapper.findAll('[data-testid="rich-version-row"]')
    expect(narrowed).toHaveLength(1)
    expect(narrowed[0]!.attributes('data-version-id')).toBe('101')

    await wrapper.get('[data-testid="versions-filter-all"]').trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="versions-filter-all"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(2)
  })

  it('multi-file N files opens wizard File step and To folder… opens wizard Destination step', async () => {
    const rec = makeRecord()
    rec.versions[1] = { ...rec.versions[1]!, isInLibrary: false, fileCount: 1 }
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(rec)
    const wrapper = await mountPanel()
    const firstDownload = wrapper.findAll('[data-testid="version-download"]')[0]!
    expect(firstDownload.text()).toContain('2 files')
    await firstDownload.trigger('click')
    await settle()
    expect(wrapper.emitted('open-version-wizard')).toEqual([[rec.versions[0], 'files']])

    await wrapper.findAll('[data-testid="version-download-to-folder"]')[0]!.trigger('click')
    expect(wrapper.emitted('open-version-wizard')![1]).toEqual([rec.versions[1], 'destination'])

    await wrapper.get('[data-testid="versions-view-local"]').trigger('click')
    expect(wrapper.emitted('view-local-versions')).toHaveLength(1)
  })

  it('hides Download on in-library single-file versions and shows In library + Delete', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, fileCount: 1, filePath: '/m/v1.safetensors' }),
        makeVersion({ versionId: 102, name: 'Multi v', isInLibrary: true, fileCount: 3 }),
      ],
    }))
    const wrapper = await mountPanel()
    const rows = wrapper.findAll('[data-testid="rich-version-row"]')
    expect(rows[0]!.find('[data-testid="version-download"]').exists()).toBe(false)
    expect(rows[0]!.find('[data-testid="rich-badge-library"]').exists()).toBe(true)
    expect(rows[0]!.find('[data-testid="version-delete-local"]').exists()).toBe(true)
    expect(rows[1]!.find('[data-testid="version-download"]').text()).toContain('3 files')
  })

  it('single not-in-library Download runs inline download, shows row progress bar and Cancel wired to task store', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 101, isInLibrary: false, fileCount: 1 })],
    }))
    const wrapper = await mountPanel()
    await wrapper.get('[data-testid="version-download"]').trigger('click')
    await settle()
    expect(inlineMock.start).toHaveBeenCalledWith(expect.objectContaining({ modelId: 42 }))
    const prog = wrapper.get('[data-testid="version-download-progress"]')
    expect(prog.text()).toContain('40%')

    const cancelSpy = vi.fn()
    useTaskStore().registerCancelHandler('inline-task-1', cancelSpy)
    await wrapper.get('[data-testid="version-download-cancel"]').trigger('click')
    await settle()
    expect(cancelSpy).toHaveBeenCalled()
  })

  it('renders inline download error with EA unlock link, keeps Download for retry and supports dismiss', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 101, isInLibrary: false, fileCount: 1 })],
    }))
    inlineVersionDownloads['101'] = {
      versionId: 101, modelId: 42, taskId: 't-err', status: 'error', progress: 10,
      bytesLabel: '', detail: '', canCancel: false, errorText: 'Early Access restriction',
      earlyAccess: true, earlyAccessUrl: 'https://civitai.com/models/42?modelVersionId=101',
    }
    const wrapper = await mountPanel()
    const errBox = wrapper.get('[data-testid="version-download-error"]')
    expect(errBox.text()).toContain('Early Access restriction')
    expect(wrapper.get('[data-testid="version-download-ea-link"]').attributes('href')).toBe('https://civitai.com/models/42?modelVersionId=101')
    expect(wrapper.find('[data-testid="version-download"]').exists()).toBe(true)
    await wrapper.get('[data-testid="version-download-error-dismiss"]').trigger('click')
    await settle()
    expect(wrapper.find('[data-testid="version-download-error"]').exists()).toBe(false)
  })

  it('toggles version ignore via setVersionUpdateIgnored and updates row', async () => {
    const updated = makeRecord()
    updated.versions[0] = { ...updated.versions[0]!, shouldIgnore: true }
    api.setVersionUpdateIgnored.mockResolvedValue(updated)
    const wrapper = await mountPanel()

    const btn = wrapper.findAll('[data-testid="version-ignore"]')[0]!
    expect(btn.attributes('data-ignored')).toBe('false')
    await btn.trigger('click')
    await settle()

    expect(api.setVersionUpdateIgnored).toHaveBeenCalledWith(42, 101, true)
    expect(wrapper.findAll('[data-testid="version-ignore"]')[0]!.attributes('data-ignored')).toBe('true')
    expect(wrapper.findAll('[data-testid="version-ignore"]')[0]!.text()).toBe('Unignore version')
  })

  it('toggles model ignore via setModelUpdateIgnored', async () => {
    const updated = makeRecord({ shouldIgnore: true })
    api.setModelUpdateIgnored.mockResolvedValue(updated)
    const wrapper = await mountPanel()

    await wrapper.get('[data-testid="versions-ignore-model"]').trigger('click')
    await settle()

    expect(api.setModelUpdateIgnored).toHaveBeenCalledWith(42, true)
    expect(wrapper.get('[data-testid="versions-ignore-model"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-testid="versions-ignore-model"]').text()).toBe('Ignored model')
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
    expect(toastStore.items[0]!.onAction).toBeTypeOf('function')

    await toastStore.items[0]!.onAction!()
    await settle()

    expect(api.undoDeleteBatch).toHaveBeenCalledWith('batch-1')
    expect(wrapper.emitted('deleted-local')).toEqual([['/m/v1.safetensors'], ['/m/v1.safetensors']])
  })

  it('shows error state and retries loading', async () => {
    api.fetchLoraUpdateVersionsRecord.mockRejectedValueOnce(new Error('Network down'))
    const wrapper = await mountPanel()
    expect(q('rich-versions-error').textContent).toContain('Network down')

    await wrapper.get('[data-testid="rich-versions-retry"]').trigger('click')
    await settle()

    expect(api.fetchLoraUpdateVersionsRecord).toHaveBeenLastCalledWith(42, false)
    expect(document.body.querySelector('[data-testid="rich-versions-error"]')).toBeNull()
    expect(wrapper.findAll('[data-testid="rich-version-row"]')).toHaveLength(2)
  })

  it('uses shared lm-badge classes with Check icon on library badge, inline badges and green stripe on in-library rows', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, fileCount: 1, filePath: '/m/v1.safetensors' }),
        makeVersion({ versionId: 103, name: 'Older local', isInLibrary: true, fileCount: 1, filePath: '/m/v0.safetensors' }),
        makeVersion({ versionId: 102, name: 'Remote', isInLibrary: false, fileCount: 1 }),
      ],
    }))
    const wrapper = await mountPanel()
    const rows = wrapper.findAll('[data-testid="rich-version-row"]')
    expect(rows[0]!.classes()).not.toContain('lm-row-in-library')
    expect(rows[1]!.classes()).not.toContain('lm-row-in-library')
    expect(rows[0]!.find('[data-testid="rich-badge-library"]').exists()).toBe(true)
    expect(rows[1]!.find('[data-testid="rich-badge-library"]').exists()).toBe(true)
    expect(rows[2]!.find('[data-testid="rich-badge-library"]').exists()).toBe(false)

    const libBadge = rows[0]!.get('[data-testid="rich-badge-library"]')
    expect(libBadge.classes()).toContain('lm-badge')
    expect(libBadge.classes()).toContain('lm-badge-library')
    expect(libBadge.classes()).not.toContain('bg-accent-soft')
    expect(libBadge.find('svg').exists()).toBe(true)
    expect(libBadge.text()).toBe('In library')

    const currentChip = rows[0]!.findAll('span').find((s) => s.text() === 'Current')
    expect(currentChip).toBeDefined()
    expect(currentChip!.classes()).toContain('lm-badge-current')
    expect(currentChip!.classes()).toContain('lm-badge')
    // Badge block is inline in the title row (no separate mt-2 badge block below the meta line)
    expect(libBadge.element.parentElement?.textContent).toContain('v1.0')
  })

  it('multi-select mode toggles selection, disables hidden-mode rows, selects all selectable and emits batch download', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 101, isInLibrary: true, fileCount: 1, filePath: '/m/v1.safetensors' }),
        makeVersion({ versionId: 102, isInLibrary: false, fileCount: 1 }),
        makeVersion({ versionId: 103, isInLibrary: false, fileCount: 3 }),
        makeVersion({ versionId: 104, isInLibrary: false, fileCount: 1, usageControl: 'DownloadOnSiteOnly' }),
      ],
    }))
    const wrapper = await mountPanel()
    expect(wrapper.find('[data-testid="versions-multi-bar"]').exists()).toBe(false)

    const toggle = wrapper.get('[data-testid="versions-select-toggle"]')
    expect(toggle.attributes('aria-pressed')).toBe('false')
    await toggle.trigger('click')
    await settle()
    expect(toggle.attributes('aria-pressed')).toBe('true')
    expect(toggle.text()).toBe('Exit selection')
    expect(wrapper.get('[data-testid="versions-multi-bar"]').text()).toContain('0 selected')

    // Row-level download buttons are hidden in selection mode
    expect(wrapper.find('[data-testid="version-download"]').exists()).toBe(false)

    const boxes = wrapper.findAll<HTMLInputElement>('[data-testid="version-select-checkbox"]')
    expect(boxes).toHaveLength(4)
    const byId = (id: string) => boxes.find((b) => b.attributes('data-version-id') === id)!
    expect(byId('101').element.disabled).toBe(true)
    expect(byId('104').element.disabled).toBe(true)
    expect(byId('102').element.disabled).toBe(false)
    expect(byId('103').element.disabled).toBe(false)

    const downloadSelected = wrapper.get<HTMLButtonElement>('[data-testid="versions-download-selected"]')
    expect(downloadSelected.element.disabled).toBe(true)
    await downloadSelected.trigger('click')
    expect(wrapper.emitted('download-versions-batch')).toBeUndefined()

    // Individual toggle then uncheck
    await byId('102').setValue(true)
    await settle()
    expect(wrapper.get('[data-testid="versions-multi-bar"]').text()).toContain('1 selected')
    await byId('102').setValue(false)
    await settle()
    expect(wrapper.get('[data-testid="versions-multi-bar"]').text()).toContain('0 selected')

    // Select all only selects selectable rows
    await wrapper.get('[data-testid="versions-select-all"]').trigger('click')
    await settle()
    expect(wrapper.get('[data-testid="versions-multi-bar"]').text()).toContain('2 selected')
    expect(byId('101').element.checked).toBe(false)
    expect(byId('102').element.checked).toBe(true)
    expect(byId('103').element.checked).toBe(true)

    await wrapper.get('[data-testid="versions-download-selected"]').trigger('click')
    await settle()
    expect(wrapper.emitted('download-versions-batch')).toEqual([[[102, 103]]])
    expect(wrapper.find('[data-testid="versions-multi-bar"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="versions-select-toggle"]').attributes('aria-pressed')).toBe('false')
  })

  it('On-site Only row renders Open on CivitAI link instead of a dead end', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [
        makeVersion({ versionId: 201, isInLibrary: false, fileCount: 1, usageControl: 'DownloadOnSiteOnly' }),
      ],
    }))
    const wrapper = await mountPanel()
    expect(wrapper.find('[data-testid="version-download"]').exists()).toBe(false)
    const link = wrapper.get('[data-testid="version-open-civitai"]')
    expect(link.attributes('href')).toBe('https://civitai.com/models/42?modelVersionId=201')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toContain('noopener')
    expect(link.text()).toBe('Open on CivitAI')
  })

  it('Early Access row with priceBuzz shows Buzz price and Unlock link and To folder emits destination', async () => {
    const eaVersion = {
      ...makeVersion({ versionId: 202, isEarlyAccess: true, isInLibrary: false, fileCount: 1 }),
      priceBuzz: 1500,
    } as UpdateVersionItem
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({ versions: [eaVersion] }))
    const wrapper = await mountPanel()

    expect(wrapper.get('[data-testid="version-buzz-price"]').text()).toContain('1500')
    expect(wrapper.get('[data-testid="version-buzz-price"]').text()).toContain('Buzz')
    const unlock = wrapper.get('[data-testid="version-ea-unlock-link"]')
    expect(unlock.attributes('href')).toBe('https://civitai.com/models/42?modelVersionId=202')
    expect(unlock.attributes('target')).toBe('_blank')

    // Primary Download stays clickable for users who already own EA
    expect(wrapper.get('[data-testid="version-download"]').text()).toBe('Download')

    await wrapper.get('[data-testid="version-download-to-folder"]').trigger('click')
    expect(wrapper.emitted('open-version-wizard')).toEqual([[eaVersion, 'destination']])
  })

  it('disables Ignore version while an inline download is running on the row', async () => {
    api.fetchLoraUpdateVersionsRecord.mockResolvedValue(makeRecord({
      versions: [makeVersion({ versionId: 101, isInLibrary: false, fileCount: 1 })],
    }))
    inlineVersionDownloads['101'] = {
      versionId: 101, modelId: 42, taskId: 't-run', status: 'running', progress: 35,
      bytesLabel: '3.5 MB / 10.0 MB', detail: 'Downloading…', canCancel: true,
      earlyAccessUrl: 'https://civitai.com/models/42?modelVersionId=101',
    }
    const wrapper = await mountPanel()
    const ignoreBtn = wrapper.get<HTMLButtonElement>('[data-testid="version-ignore"]')
    expect(ignoreBtn.element.disabled).toBe(true)
  })
})
