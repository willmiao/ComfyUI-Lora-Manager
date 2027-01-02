import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import ModelRootsDialog from '@/components/settings/ModelRootsDialog.vue'
import { fetchOtherRootsBySubtype } from '@/api/settingsExtras'
import { useUiStore } from '@/stores/ui'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

const saveAppSettingsMock = vi.fn()

vi.mock('@/api/lora', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/lora')>()),
  saveAppSettings: (...args: unknown[]) => saveAppSettingsMock(...args),
  fetchSettings: vi.fn().mockResolvedValue({ success: true, settings: {} }),
  fetchLoraRoots: vi.fn().mockResolvedValue({ roots: [] }),
  fetchBaseModels: vi.fn().mockResolvedValue([]),
  fetchLlmModels: vi.fn().mockResolvedValue({ success: true, models: [] }),
  fetchVersionInfo: vi.fn().mockResolvedValue({ success: true, version: '1.3.4' }),
  openSettingsLocation: vi.fn().mockResolvedValue({ success: true }),
}))

vi.mock('@/api/settingsExtras', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/settingsExtras')>()),
  fetchRootList: vi.fn().mockResolvedValue(['/models/loras', '/models/checkpoints', '/models/unet', '/models/embeddings']),
  fetchPriorityTagSuggestions: vi.fn().mockResolvedValue([]),
  fetchMetadataArchiveStatus: vi.fn().mockResolvedValue({ isAvailable: false, isEnabled: false }),
  fetchOtherRootsBySubtype: vi.fn().mockResolvedValue({
    vae: ['/models/vae'],
    upscaler: ['/models/upscaler'],
    clip_vision: ['/models/clip'],
  }),
}))

let wrapper: VueWrapper | null = null

async function mountDialog(initial: Record<string, unknown> = {}) {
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
  return { wrapper, ui }
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const found = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!found) throw new Error(`Missing ${testId}`)
  return found
}
function exists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}
async function inputValue(testId: string, value: string) {
  const input = q<HTMLInputElement>(testId)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
async function openAdvanced(section: 'general' | 'interface' | 'library' | 'organization') {
  const toggle = q(`settings-advanced-toggle-${section}`)
  if (toggle.getAttribute('aria-expanded') === 'false') toggle.click()
  await flushPromises()
}

beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  saveAppSettingsMock.mockReset().mockResolvedValue({ success: true })
  vi.mocked(fetchOtherRootsBySubtype).mockClear()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('Settings completion and Basic/Advanced grouping', () => {
  it('keeps advanced content collapsed per section and expands it from each section disclosure', async () => {
    await mountDialog({
      extra_folder_paths: { loras: ['/extra/a', '/extra/b'], checkpoints: ['/extra/c'], unet: [], embeddings: [] },
    })
    expect(q('settings-sidebar').textContent).not.toContain('Workspace')
    expect(q('settings-sidebar').textContent).not.toContain('Library & maintenance')
    expect(q('settings-sidebar').textContent).not.toContain('System')
    expect(exists('settings-mode-switch')).toBe(false)
    expect(exists('settings-toggle-advanced')).toBe(false)
    expect(exists('settings-nav-organization')).toBe(true)
    expect(exists('settings-nav-nodes')).toBe(true)
    expect(exists('settings-field-civitai_host')).toBe(false)
    expect(exists('settings-advanced-panel-general')).toBe(false)
    expect(q('settings-advanced-toggle-general').getAttribute('aria-expanded')).toBe('false')

    await openAdvanced('general')
    expect(exists('settings-advanced-panel-general')).toBe(true)
    expect(exists('settings-field-civitai_host')).toBe(true)
    expect(exists('settings-field-use_portable_settings')).toBe(true)
    expect(q('settings-advanced-toggle-general').getAttribute('aria-expanded')).toBe('true')

    q('settings-nav-interface').click()
    await flushPromises()
    expect(exists('settings-field-display_density')).toBe(true)
    expect(exists('settings-field-show_only_sfw')).toBe(false)
    expect(exists('settings-card-layout-extra')).toBe(false)
    expect(exists('settings-field-card_info_display')).toBe(false)
    expect(exists('settings-field-model_card_footer_action')).toBe(false)
    expect(exists('settings-field-show_version_on_card')).toBe(false)
    expect(q('settings-advanced-toggle-interface').getAttribute('aria-expanded')).toBe('false')
    await openAdvanced('interface')
    expect(exists('settings-field-show_only_sfw')).toBe(true)
    expect(exists('settings-card-layout-extra')).toBe(true)
    expect(exists('settings-field-card_blur_amount')).toBe(false)
    expect(q('settings-advanced-toggle-interface').getAttribute('aria-expanded')).toBe('true')
    const interval = q<HTMLSelectElement>('settings-field-card_preview_cycle_interval')
    expect(interval.disabled).toBe(false)
    q('settings-field-card_preview_cycle').click()
    await flushPromises()
    expect(q<HTMLSelectElement>('settings-field-card_preview_cycle_interval').disabled).toBe(true)
    q('settings-field-card_preview_cycle').click()
    await flushPromises()
    expect(q<HTMLSelectElement>('settings-field-card_preview_cycle_interval').disabled).toBe(false)

    q('settings-nav-library').click()
    await flushPromises()
    expect(exists('settings-extra-folders-card')).toBe(true)
    expect(q('settings-extra-folders-card').textContent).toContain('Extra model folders')
    expect(exists('settings-field-enable_other_models')).toBe(false)
    expect(q('settings-advanced-toggle-library').getAttribute('aria-expanded')).toBe('false')
    await openAdvanced('library')
    expect(exists('settings-field-enable_other_models')).toBe(true)
    expect(exists('settings-card-modules')).toBe(true)
    expect(exists('settings-field-price_tracking_enabled')).toBe(true)
    expect(q('settings-advanced-toggle-library').getAttribute('aria-expanded')).toBe('true')

    q('settings-advanced-toggle-library').click()
    await flushPromises()
    expect(exists('settings-advanced-panel-library')).toBe(false)
    expect(exists('settings-field-enable_other_models')).toBe(false)
  })

  it('resets expanded sections after closing and reopening settings', async () => {
    await mountDialog()
    await openAdvanced('general')
    expect(exists('settings-advanced-panel-general')).toBe(true)
    q('settings-nav-interface').click()
    await flushPromises()
    await openAdvanced('interface')
    expect(exists('settings-advanced-panel-interface')).toBe(true)

    await wrapper!.setProps({ open: false })
    await flushPromises()
    await wrapper!.setProps({ open: true })
    await flushPromises()

    q('settings-nav-interface').click()
    await flushPromises()
    expect(exists('settings-advanced-panel-interface')).toBe(false)
    expect(q('settings-advanced-toggle-interface').getAttribute('aria-expanded')).toBe('false')
    q('settings-nav-general').click()
    await flushPromises()
    expect(exists('settings-advanced-panel-general')).toBe(false)
    expect(q('settings-advanced-toggle-general').getAttribute('aria-expanded')).toBe('false')
  })

  it('Organization shows Download path templates by default and hides the rest behind Advanced with Filename templates last', async () => {
    await mountDialog()
    q('settings-nav-organization').click()
    await flushPromises()
    expect(exists('settings-card-path-templates')).toBe(true)
    expect(exists('settings-field-path_tpl_lora')).toBe(true)
    expect(exists('settings-card-filename-templates')).toBe(false)
    expect(exists('settings-card-mappings')).toBe(false)
    expect(exists('settings-org-simple-card')).toBe(false)
    expect(exists('settings-card-priority-tags')).toBe(false)
    expect(exists('settings-card-root-rules')).toBe(false)
    expect(q('settings-advanced-toggle-organization').getAttribute('aria-expanded')).toBe('false')

    await openAdvanced('organization')
    expect(exists('settings-advanced-panel-organization')).toBe(true)
    expect(exists('settings-card-path-templates')).toBe(true)
    expect(exists('settings-card-filename-templates')).toBe(true)
    expect(exists('settings-card-mappings')).toBe(true)
    expect(exists('settings-org-simple-card')).toBe(true)
    expect(exists('settings-card-priority-tags')).toBe(true)
    expect(exists('settings-card-root-rules')).toBe(true)
    expect(exists('settings-field-unsorted_fallback_enabled')).toBe(true)
    const panels = [...q('settings-advanced-panel-organization').children]
    expect(panels.at(-1)?.getAttribute('data-testid')).toBe('settings-card-filename-templates')
  })

  it('search opens the Organization advanced disclosure for an advanced-only field', async () => {
    await mountDialog()
    const search = q<HTMLInputElement>('settings-search')
    search.value = 'priority tags'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    const result = document.body.querySelector<HTMLElement>('[data-testid="settings-search-result-priority_tags"]')
    expect(result).not.toBeNull()
    result!.click()
    await flushPromises()
    expect(exists('settings-panel-organization')).toBe(true)
    expect(exists('settings-card-priority-tags')).toBe(true)
    expect(q('settings-advanced-toggle-organization').getAttribute('aria-expanded')).toBe('true')
  })

  it('shows extra-folder summary counts and opens the root manager without exposing internal keys', async () => {
    await mountDialog({
      extra_folder_paths: { loras: ['/lm/extra/a', '/lm/extra/b'], checkpoints: ['/lm/extra/c'], unet: [], embeddings: [] },
    })
    q('settings-nav-library').click()
    await flushPromises()
    expect(exists('settings-library-roots-list')).toBe(false)
    expect(document.body.textContent).not.toContain('LoRA folders')
    const card = q('settings-extra-folders-card')
    expect(card.textContent).toContain('LoRA Paths')
    expect(card.textContent).toContain('2')
    expect(card.textContent).toContain('1')
    q('settings-open-root-manager').click()
    await flushPromises()
    const dialog = document.body.querySelector('[data-testid="root-manager-dialog"]')
    expect(dialog).not.toBeNull()
    expect(document.body.textContent).not.toContain('extra_folder_paths')
    expect(document.body.textContent).toContain('/lm/extra/a')
    // ModelRootsDialog instance is mounted next to the settings dialog.
    expect(wrapper?.findComponent(ModelRootsDialog).exists()).toBe(true)
  })

  it('saves feature-module toggles, folders, subtype selections and default other roots', async () => {
    await mountDialog({
      enable_other_models: true,
      enabled_other_sub_types: ['vae', 'upscaler'],
      default_other_roots: { vae: '/models/vae' },
      enable_workflows: true,
      workflow_path: '/wf',
      enable_wildcards: false,
      wildcard_path: '',
      recipes_path: '',
    })
    q('settings-nav-library').click()
    await flushPromises()
    await openAdvanced('library')
    expect(vi.mocked(fetchOtherRootsBySubtype)).toHaveBeenCalled()

    expect(q<HTMLInputElement>('settings-field-workflow_path').value).toBe('/wf')
    expect(exists('settings-field-wildcard_path')).toBe(false)
    expect(exists('settings-field-default_other_root_vae')).toBe(true)

    await inputValue('settings-field-workflow_path', '/wf-next')
    await inputValue('settings-field-recipes_path', '/recipes-next')
    q('settings-field-enable_wildcards').click()
    await flushPromises()
    await inputValue('settings-field-wildcard_path', '/wc-next')
    q<HTMLInputElement>('settings-field-default_other_root_vae').value = '/models/vae'
    q('settings-other-subtype-clip_vision').click()
    await flushPromises()
    const clipRoot = q<HTMLSelectElement>('settings-field-default_other_root_clip_vision')
    clipRoot.value = '/models/clip'
    clipRoot.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()

    q('settings-nav-organization').click()
    await flushPromises()
    expect(exists('settings-field-path_tpl_workflow')).toBe(true)
    await inputValue('settings-field-path_tpl_workflow', '{base_model}/{author}')

    q('app-settings-apply').click()
    await flushPromises()
    expect(saveAppSettingsMock).toHaveBeenCalledWith(expect.objectContaining({
      enable_wildcards: true,
      workflow_path: '/wf-next',
      wildcard_path: '/wc-next',
      recipes_path: '/recipes-next',
      enabled_other_sub_types: ['vae', 'upscaler', 'clip_vision'],
      default_other_roots: { vae: '/models/vae', clip_vision: '/models/clip' },
      download_path_templates: expect.objectContaining({ workflow: '{base_model}/{author}' }),
    }))
  })

  it('saves portable storage option and exposes About tools in a compact grid', async () => {
    await mountDialog()
    await openAdvanced('general')
    q('settings-field-use_portable_settings').click()
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    expect(saveAppSettingsMock).toHaveBeenCalledWith({ use_portable_settings: true })
  })

  it('search jumps to an advanced field and reveals it automatically', async () => {
    await mountDialog()
    expect(exists('settings-field-civitai_host')).toBe(false)
    const label = String(((enCatalog as Record<string, any>).settings?.civitaiHost?.label) || 'Civitai Host')
    const search = q<HTMLInputElement>('settings-search')
    search.value = label
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('settings-search-result-civitai_host').click()
    await flushPromises()
    expect(exists('settings-field-civitai_host')).toBe(true)
    expect(q('settings-advanced-toggle-general').getAttribute('aria-expanded')).toBe('true')
  })

  it('shows ComfyUI Nodes in standalone mode', async () => {
    await mountDialog({ standalone_mode: true })
    expect(exists('settings-nav-nodes')).toBe(true)
    q('settings-nav-nodes').click()
    await flushPromises()
    expect(exists('settings-panel-nodes')).toBe(true)
    expect(exists('settings-field-s2w_node_classes')).toBe(true)
  })

  it('About uses a two-column tools grid and full-width wrapping environment rows', async () => {
    await mountDialog()
    q('settings-nav-about').click()
    await flushPromises()
    expect(exists('settings-about-tools')).toBe(true)
    expect(exists('settings-about-version')).toBe(true)
    expect(q('settings-open-help').className).toContain('hover:bg-hover')
    expect(q('settings-env-os').className).toContain('sm:col-span-2')
    expect(q('settings-env-os').querySelector('dd')?.className).not.toContain('truncate')
    expect(q('settings-copy-env').getAttribute('title')).toBe('Include this information when reporting an issue.')
    expect(document.body.textContent).not.toContain('Versions used by LoRA Manager and ComfyUI.')
  })
})
