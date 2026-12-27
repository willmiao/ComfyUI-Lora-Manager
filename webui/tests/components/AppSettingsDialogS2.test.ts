import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi } from 'vitest'
import { flushPromises,
  mount,
  type VueWrapper } from '@vue/test-utils'
import { createPinia,
  setActivePinia } from 'pinia'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import {
  fetchLlmModels,
  fetchLoraRoots,
  fetchSettings,
  fetchVersionInfo,
  openSettingsLocation,
  saveAppSettings,
  fetchBaseModels,
} from '@/api/lora'
import { exportBackupZip, fetchBackupStatus, importBackupZip, openBackupLocation } from '@/api/maintenance'
import { fetchMetadataArchiveStatus, fetchRootList, removeMetadataArchive, startMetadataArchiveDownload, fetchPriorityTagSuggestions } from '@/api/settingsExtras'
import { assignLocation } from '@/lib/navigation'
import { openComfyUISettingsNative } from '@/lib/comfySettingsNavigation'
import { loadI18n, setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import enCatalog from '../../../locales/en.json'

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  saveAppSettings: vi.fn(),
  fetchSettings: vi.fn(),
  fetchLlmModels: vi.fn(),
  fetchLoraRoots: vi.fn(),
  fetchBaseModels: vi.fn(),
  fetchVersionInfo: vi.fn(),
  openSettingsLocation: vi.fn(),
}))
vi.mock('@/api/maintenance', () => ({
  fetchBackupStatus: vi.fn(),
  exportBackupZip: vi.fn(),
  importBackupZip: vi.fn(),
  openBackupLocation: vi.fn(),
}))
vi.mock('@/api/settingsExtras', () => ({
  fetchRootList: vi.fn(),
  migrateSidecars: vi.fn(),
  openSidecarLocation: vi.fn(),
  fetchPriorityTagSuggestions: vi.fn(),
  fetchMetadataArchiveStatus: vi.fn(),
  removeMetadataArchive: vi.fn(),
  startMetadataArchiveDownload: vi.fn(),
}))
vi.mock('@/lib/navigation', () => ({ assignLocation: vi.fn() }))
vi.mock('@/lib/comfySettingsNavigation', () => ({ openComfyUISettingsNative: vi.fn() }))
vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n')>()),
  loadI18n: vi.fn(),
}))

let wrapper: VueWrapper | null = null

async function mountDialog(initial: Record<string, unknown> = {}) {
  if (wrapper) {
    wrapper.unmount()
    wrapper = null
  }
  document.body.innerHTML = ''
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  ui.setSettings({ language: 'en', standalone_mode: false, ...initial })
  wrapper = mount(AppSettingsDialog, {
    props: { open: true },
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  await flushPromises()
  if (document.body.querySelector('[data-testid="settings-nav-general"]')) {
    for (const section of ['general', 'interface', 'library', 'organization'] as const) {
      document.body.querySelector<HTMLElement>(`[data-testid="settings-nav-${section}"]`)?.click()
      await flushPromises()
      const toggle = document.body.querySelector<HTMLElement>(`[data-testid="settings-advanced-toggle-${section}"]`)
      if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click()
      await flushPromises()
    }
    document.body.querySelector<HTMLElement>('[data-testid="settings-nav-general"]')?.click()
    await flushPromises()
  }
  return { wrapper: wrapper!, ui }
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const found = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!found) throw new Error(`Missing ${testId}`)
  return found
}
function exists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-theme-preset')
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  vi.mocked(fetchBackupStatus).mockReset().mockResolvedValue({ success: true, status: { snapshotCount: 2 } })
  vi.mocked(exportBackupZip).mockReset().mockResolvedValue('lora-manager-backup.zip')
  vi.mocked(importBackupZip).mockReset().mockResolvedValue({ success: true })
  vi.mocked(openBackupLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(saveAppSettings).mockReset().mockResolvedValue({ success: true })
  vi.mocked(fetchSettings).mockReset().mockResolvedValue({ success: true, settings: {} as never })
  vi.mocked(fetchLlmModels).mockReset().mockResolvedValue({ success: true, models: [] })
  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: ['/m/loras-a', '/m/loras-b'] })
  vi.mocked(fetchBaseModels).mockReset().mockResolvedValue([{ name: 'Flux.1 D' }, { name: 'SDXL 1.0' }])
  vi.mocked(fetchRootList).mockReset().mockImplementation(async (kind: string) => [`/models/${kind}-a`, `/models/${kind}-b`])
  vi.mocked(fetchPriorityTagSuggestions).mockReset().mockResolvedValue([])
  vi.mocked(fetchMetadataArchiveStatus).mockReset().mockResolvedValue({ isAvailable: false, isEnabled: false })
  vi.mocked(removeMetadataArchive).mockReset().mockResolvedValue(undefined)
  vi.mocked(startMetadataArchiveDownload).mockReset().mockResolvedValue(undefined)
  vi.mocked(fetchVersionInfo).mockReset().mockResolvedValue({ success: true, version: '1.3.4' })
  vi.mocked(openSettingsLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(openComfyUISettingsNative).mockReset().mockResolvedValue('existing')
  vi.mocked(assignLocation).mockReset()
  vi.mocked(loadI18n).mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('AppSettingsDialog — F09 Stage S2', () => {
  it('renders the six-item nav in both plugin and standalone modes', async () => {
    await mountDialog({ standalone_mode: false })
    for (const id of ['general', 'interface', 'library', 'organization', 'nodes', 'about']) {
      expect(exists(`settings-nav-${id}`)).toBe(true)
    }
    await mountDialog({ standalone_mode: true })
    for (const id of ['general', 'interface', 'library', 'organization', 'nodes', 'about']) {
      expect(exists(`settings-nav-${id}`)).toBe(true)
    }
    expect(exists('settings-nav-comfyuiNodes')).toBe(false)
  })

  it('edits and saves Library example switches and mode-dependent local root / URI template fields', async () => {
    await mountDialog({ auto_download_example_images: false, optimize_example_images: true, example_images_open_mode: 'system' })
    q('settings-nav-library').click()
    await flushPromises()

    const autoSw = q<HTMLButtonElement>('settings-field-auto_download_example_images')
    expect(autoSw.getAttribute('aria-checked')).toBe('false')
    autoSw.click()
    const optSw = q<HTMLButtonElement>('settings-field-optimize_example_images')
    expect(optSw.getAttribute('aria-checked')).toBe('true')
    optSw.click()
    await flushPromises()
    expect(exists('settings-field-example_images_local_root')).toBe(false)

    const modeSel = q<HTMLSelectElement>('settings-field-example_images_open_mode')
    modeSel.value = 'uri_template'
    modeSel.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(exists('settings-field-example_images_local_root')).toBe(true)
    expect(exists('settings-field-example_images_open_uri_template')).toBe(true)

    const lr = q<HTMLInputElement>('settings-field-example_images_local_root')
    lr.value = 'C:/shared/examples'
    lr.dispatchEvent(new Event('input', { bubbles: true }))
    const uri = q<HTMLInputElement>('settings-field-example_images_open_uri_template')
    uri.value = 'shortcuts://open?path={path}'
    uri.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()

    expect(q('settings-unsaved-count').textContent).toContain('5 unsaved')
    q('app-settings-apply').click()
    await flushPromises()

    expect(saveAppSettings).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      auto_download_example_images: true,
      optimize_example_images: false,
      example_images_open_mode: 'uri_template',
      example_images_local_root: 'C:/shared/examples',
      example_images_open_uri_template: 'shortcuts://open?path={path}',
    })
    expect(assignLocation).not.toHaveBeenCalled()
  })

  it('renders native default-root dropdowns from real roots and removes the model paths bridge link', async () => {
    vi.mocked(fetchRootList).mockImplementation(async (kind) => kind === 'loras' ? ['/data/loras', '/data/loras-2'] : [])
    const { wrapper: w } = await mountDialog({ standalone_mode: false, default_lora_root: '' })
    await w.setProps({ open: false })
    await w.setProps({ open: true })
    await flushPromises()
    q('settings-nav-library').click()
    await flushPromises()

    expect(exists('settings-library-model-paths-bridge')).toBe(false)
    const sel = q<HTMLSelectElement>('settings-field-default_lora_root')
    const values = Array.from(sel.options).map((o) => o.value)
    expect(values).toEqual(['', '/data/loras', '/data/loras-2'])
    expect(exists('settings-field-default_checkpoint_root')).toBe(true)
    expect(exists('settings-field-default_unet_root')).toBe(true)
    expect(exists('settings-field-default_embedding_root')).toBe(true)
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
  })

  it('shows filename and path template summaries with per-type classic edit deep links', async () => {
    await mountDialog({
      download_filename_templates: { lora: '{model_name}-{hash_short}', checkpoint: '' },
      download_path_templates: { lora: '{base_model}/{author}' },
    })
    q('settings-nav-organization').click()
    await flushPromises()

    expect(q<HTMLInputElement>('settings-field-filename_tpl_lora').value).toBe('{model_name}-{hash_short}')
    expect(q<HTMLInputElement>('settings-field-filename_tpl_checkpoint').value).toBe('')
    expect(q<HTMLInputElement>('settings-field-path_tpl_lora').value).toBe('{base_model}/{author}')
    expect(q('settings-run-filename-organizer').textContent?.trim()).toBe('Filename template · Preview')
    // Batch 2: all classic template edit deep links replaced by native inputs
    expect(exists('settings-edit-filename-lora')).toBe(false)
    expect(exists('settings-edit-pathtemplate-checkpoint')).toBe(false)
  })

  it('gates unsorted fallback folder input behind native switch and saves both', async () => {
    await mountDialog({ unsorted_fallback_enabled: false, unsorted_fallback_folder: 'unsorted' })
    q('settings-nav-organization').click()
    await flushPromises()

    const folderInput = q<HTMLInputElement>('settings-field-unsorted_fallback_folder')
    expect(folderInput.disabled).toBe(true)
    q('settings-field-unsorted_fallback_enabled').click()
    await flushPromises()
    expect(q<HTMLInputElement>('settings-field-unsorted_fallback_folder').disabled).toBe(false)

    const fi = q<HTMLInputElement>('settings-field-unsorted_fallback_folder')
    fi.value = 'misc'
    fi.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()

    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      unsorted_fallback_enabled: true,
      unsorted_fallback_folder: 'misc',
    })
  })

  it('Organization section now has zero classic bridge links and native priority tags editor', async () => {
    await mountDialog()
    q('settings-nav-organization').click()
    await flushPromises()
    expect(exists('settings-bridge-auto-organize-exclusions')).toBe(false)
    expect(exists('settings-bridge-download-rules')).toBe(false)
    expect(exists('settings-bridge-priority-tags')).toBe(false)
    expect(q('settings-field-priority_tags').tagName).toBe('TEXTAREA')
    expect(document.querySelectorAll('[data-testid="settings-panel-organization"] a[href*="ui=legacy"]').length).toBe(0)
  })

  it('opens native FilenameTemplateDialog cleanly when clean, and asks before discarding dirty draft', async () => {
    // Clean path
    const clean = await mountDialog()
    q('settings-nav-organization').click()
    await flushPromises()
    q('settings-run-filename-organizer').click()
    await flushPromises()
    expect(clean.ui.filenameOrganizerOpen).toBe(true)
    expect(clean.wrapper.emitted('close')).toHaveLength(1)

    // Dirty path: confirm discard first, never silently drops draft
    const dirty = await mountDialog({ unsorted_fallback_enabled: true, unsorted_fallback_folder: 'unsorted' })
    q('settings-nav-organization').click()
    await flushPromises()
    const fi = q<HTMLInputElement>('settings-field-unsorted_fallback_folder')
    fi.value = 'changed-but-unsaved'
    fi.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('settings-run-filename-organizer').click()
    await flushPromises()
    expect(exists('settings-discard-confirm')).toBe(true)
    expect(dirty.ui.filenameOrganizerOpen).toBe(false)

    q('settings-discard-accept').click()
    await flushPromises()
    expect(saveAppSettings).not.toHaveBeenCalled()
    expect(dirty.ui.filenameOrganizerOpen).toBe(true)
    expect(dirty.wrapper.emitted('close')).toHaveLength(1)
  })

  it('ComfyUI Nodes section triggers native open protocol with feedback and Bridge rows for S2W exclusions', async () => {
    await mountDialog({ standalone_mode: false })
    q('settings-nav-nodes').click()
    await flushPromises()
    expect(exists('settings-panel-nodes')).toBe(true)

    q('settings-open-comfyui-settings-btn').click()
    await flushPromises()
    expect(openComfyUISettingsNative).toHaveBeenCalledTimes(1)
    expect(q('settings-comfyui-feedback').textContent).toContain('ComfyUI Settings opened.')

    vi.mocked(openComfyUISettingsNative).mockResolvedValueOnce(null)
    q('settings-open-comfyui-settings-btn').click()
    await flushPromises()
    expect(q('settings-comfyui-feedback').textContent).toContain('Could not open ComfyUI Settings.')

    // Batch 1A: S2W exclusions are now native textareas with zero classic bridges
    expect(exists('settings-bridge-s2w-classes')).toBe(false)
    expect(exists('settings-bridge-s2w-titles')).toBe(false)
    expect(exists('app-settings-close-footer')).toBe(false)
    expect(exists('app-settings-apply')).toBe(true)
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
    expect(q('settings-field-s2w_node_classes').tagName).toBe('TEXTAREA')
    expect(q('settings-field-s2w_title_patterns').tagName).toBe('TEXTAREA')
  })

  it('search jumps to S2 native fields and focuses them', async () => {
    await mountDialog()
    const s = q<HTMLInputElement>('settings-search')
    s.value = 'Optimize downloaded'
    s.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('settings-search-result-optimize_example_images').click()
    await flushPromises()
    await flushPromises()
    expect(exists('settings-panel-library')).toBe(true)
    expect(document.activeElement?.id).toBe('settings-field-optimize_example_images')
  })
})
