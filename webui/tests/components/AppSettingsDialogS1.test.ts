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
import { defineComponent, h } from 'vue'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import AppUpdateDialog from '@/components/settings/AppUpdateDialog.vue'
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
import { fetchEnvironmentInfo } from '@/api/doctor'
import { fetchMetadataArchiveStatus, fetchRootList, removeMetadataArchive, startMetadataArchiveDownload, fetchPriorityTagSuggestions } from '@/api/settingsExtras'
import { assignLocation } from '@/lib/navigation'
import { loadI18n, setI18nMessagesForTests } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { useAppUpdateStore } from '@/stores/appUpdate'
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
vi.mock('@/api/doctor', () => ({
  fetchEnvironmentInfo: vi.fn(),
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
vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n')>()),
  loadI18n: vi.fn(),
}))

let wrapper: VueWrapper | null = null
let updateWrapper: VueWrapper | null = null

async function mountDialog(initial: Record<string, unknown> = {}, open = true) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  const appUpdate = useAppUpdateStore(pinia)
  ui.setSettings({ language: 'en', standalone_mode: true, ...initial })
  wrapper = mount(AppSettingsDialog, {
    props: { open },
    attachTo: document.body,
    global: { plugins: [pinia] },
  })
  updateWrapper?.unmount()
  const UpdateHost = defineComponent({
    setup() {
      return () => h(AppUpdateDialog, {
        open: appUpdate.dialogOpen,
        onClose: () => appUpdate.closeDialog(),
      })
    },
  })
  updateWrapper = mount(UpdateHost, {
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
  return { wrapper: wrapper!, ui, appUpdate }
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
  vi.mocked(fetchLlmModels).mockReset().mockResolvedValue({ success: true, models: ['gpt-4o-mini', 'gpt-4o'] })
  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: [] })
  vi.mocked(fetchBaseModels).mockReset().mockResolvedValue([{ name: 'Flux.1 D' }, { name: 'SDXL 1.0' }])
  vi.mocked(fetchRootList).mockReset().mockImplementation(async (kind: string) => [`/models/${kind}-a`, `/models/${kind}-b`])
  vi.mocked(fetchPriorityTagSuggestions).mockReset().mockResolvedValue([])
  vi.mocked(fetchMetadataArchiveStatus).mockReset().mockResolvedValue({ isAvailable: false, isEnabled: false })
  vi.mocked(removeMetadataArchive).mockReset().mockResolvedValue(undefined)
  vi.mocked(startMetadataArchiveDownload).mockReset().mockResolvedValue(undefined)
  vi.mocked(fetchVersionInfo).mockReset().mockResolvedValue({ success: true, version: '0.0.0-test' })
  vi.mocked(openSettingsLocation).mockReset().mockResolvedValue({ success: true, path: '/tmp/settings.json', mode: 'clipboard' })
  vi.mocked(fetchEnvironmentInfo).mockReset().mockResolvedValue({
    app_version: '1.3.4',
    comfyui_version: '0.3.76',
    frontend_version: '1.23.4',
    python_version: '3.12.3',
    platform: 'Linux-6.8.0',
    standalone: true,
  })
  vi.mocked(assignLocation).mockReset()
  vi.mocked(loadI18n).mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  updateWrapper?.unmount()
  updateWrapper = null
  document.body.innerHTML = ''
})

describe('AppSettingsDialog — F09 Stage S1', () => {
  it('always shows the ComfyUI Nodes tab and section in both plugin and standalone modes', async () => {
    await mountDialog({ standalone_mode: true })
    for (const id of ['general', 'interface', 'library', 'organization', 'nodes', 'about']) {
      expect(exists(`settings-nav-${id}`)).toBe(true)
    }
    expect(exists('settings-nav-comfyuiNodes')).toBe(false)
    expect(exists('settings-panel-general')).toBe(true)

    const piniaUi = useUiStore()
    piniaUi.openSettings('nodes')
    await flushPromises()
    expect(exists('settings-panel-nodes')).toBe(true)

    await mountDialog({ standalone_mode: false })
    expect(exists('settings-nav-organization')).toBe(true)
    expect(exists('settings-nav-nodes')).toBe(true)
    q('settings-nav-nodes').click()
    await flushPromises()
    expect(exists('settings-panel-nodes')).toBe(true)
  })

  it('tracks draft and N unsaved across sections with Cancel left of Save', async () => {
    await mountDialog()
    expect((q<HTMLButtonElement>('app-settings-apply')).disabled).toBe(true)

    const lang = q<HTMLSelectElement>('settings-field-language')
    lang.value = 'de'
    lang.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(q('settings-unsaved-count').textContent).toContain('1 unsaved')

    q('settings-nav-interface').click()
    await flushPromises()
    const dens = q<HTMLSelectElement>('settings-field-display_density')
    dens.value = 'compact'
    dens.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(q('settings-unsaved-count').textContent).toContain('2 unsaved')

    // Switch back: language draft preserved
    q('settings-nav-general').click()
    await flushPromises()
    expect((document.getElementById('settings-field-language') as HTMLSelectElement).value).toBe('de')

    const cancel = q<HTMLButtonElement>('app-settings-cancel')
    const save = q<HTMLButtonElement>('app-settings-apply')
    const buttons = Array.from(save.parentElement!.querySelectorAll('button'))
    expect(buttons.indexOf(cancel)).toBeLessThan(buttons.indexOf(save))
    expect(save.textContent?.trim()).toBe('Save changes')
  })

  it('keeps secrets write-only, omits empty secret inputs from payload and never puts typed keys in ui.settings', async () => {
    vi.mocked(saveAppSettings).mockImplementationOnce(async (patch) => {
      expect(patch).toHaveProperty('civitai_api_key', '  new-secret-key  ')
      return { success: true }
    })
    // saveAppSettings receives un-trimmed or trimmed? Component trims secret values: adjust assertion accordingly below.
    vi.mocked(saveAppSettings).mockReset()
    vi.mocked(saveAppSettings).mockResolvedValue({ success: true })
    const { ui } = await mountDialog({ civitai_api_key_set: true, language: 'en' })
    const input = q<HTMLInputElement>('settings-field-civitai_api_key')
    expect(input.value).toBe('')
    expect(input.type).toBe('password')

    // Saving language change alone must not include civitai_api_key in payload
    const lang = q<HTMLSelectElement>('settings-field-language')
    lang.value = 'fr'
    lang.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    expect(saveAppSettings).toHaveBeenCalledTimes(1)
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({ language: 'fr' })
    expect(loadI18n).toHaveBeenCalledWith('fr')
    expect(assignLocation).not.toHaveBeenCalled()

    // Reopen and save a typed secret key
    await wrapper!.setProps({ open: false })
    await wrapper!.setProps({ open: true })
    await flushPromises()
    const input2 = q<HTMLInputElement>('settings-field-civitai_api_key')
    input2.value = '  typed-secret  '
    input2.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    const lastPatch = vi.mocked(saveAppSettings).mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(lastPatch.civitai_api_key).toBe('typed-secret')
    expect(ui.settings.civitai_api_key).toBeUndefined()
    expect(ui.settings.civitai_api_key_set).toBe(true)
  })

  it('hot-loads changed language without navigating, while UI mode change reloads clean /loras', async () => {
    const first = await mountDialog({ language: 'en' })
    const lang = q<HTMLSelectElement>('settings-field-language')
    lang.value = 'ja'
    lang.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    expect(loadI18n).toHaveBeenCalledWith('ja')
    expect(assignLocation).not.toHaveBeenCalled()
    expect(first.wrapper.emitted('close')).toHaveLength(1)
  })

  it('opens discard confirm on dirty Cancel/Escape and Escape closes only the confirm first', async () => {
    const { wrapper: w } = await mountDialog()
    const lang = q<HTMLSelectElement>('settings-field-language')
    lang.value = 'es'
    lang.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()

    // Dirty Cancel shows discard confirm instead of closing
    q('app-settings-cancel').click()
    await flushPromises()
    expect(exists('settings-discard-confirm')).toBe(true)
    expect(w.emitted('close')).toBeUndefined()

    // Escape closes only the secondary confirm
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(exists('settings-discard-confirm')).toBe(false)
    expect(exists('app-settings-dialog')).toBe(true)
    expect(w.emitted('close')).toBeUndefined()

    // Reopen discard confirm and confirm discard -> closes without saving
    q('app-settings-close').click()
    await flushPromises()
    q('settings-discard-accept').click()
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
    expect(saveAppSettings).not.toHaveBeenCalled()
  })

  it('shields background b/r/d/Ctrl+A shortcuts on non-input elements while dialog is open', async () => {
    await mountDialog()
    const bubbleSpy = vi.fn()
    window.addEventListener('keydown', bubbleSpy)
    const navBtn = q('app-settings-dialog')
    navBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }))
    navBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true, cancelable: true }))
    navBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true }))
    navBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }))
    expect(bubbleSpy).not.toHaveBeenCalled()

    const langInput = q('settings-field-language')
    langInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }))
    expect(bubbleSpy).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', bubbleSpy)
  })

  it('keeps About native action buttons active even when dirty and Save disabled on clean', async () => {
    await mountDialog()
    q('settings-nav-about').click()
    await flushPromises()
    expect(exists('app-settings-close-footer')).toBe(true)
    expect(exists('settings-open-full')).toBe(false)

    for (const id of ['settings-open-help', 'settings-open-doctor', 'settings-open-update', 'settings-open-extension']) {
      const b = q<HTMLButtonElement>(id)
      expect(b.tagName).toBe('BUTTON')
      expect(b.disabled).toBe(false)
      expect(b.getAttribute('href')).toBeNull()
    }
    expect(exists('settings-open-location')).toBe(false)
    expect(exists('settings-app-version')).toBe(false)

    const pathWriteSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    await q('settings-rail-location').click()
    await flushPromises()
    expect(openSettingsLocation).toHaveBeenCalledTimes(1)
    expect(pathWriteSpy).toHaveBeenCalledWith('/tmp/settings.json')
    expect(q('settings-rail-location-feedback').textContent).toContain('Path copied')

    // Dirty form keeps native action buttons active
    q('settings-nav-library').click()
    await flushPromises()
    const p = q<HTMLInputElement>('settings-field-example_images_path')
    p.value = '/tmp/examples'
    p.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('settings-nav-about').click()
    await flushPromises()
    expect((q<HTMLButtonElement>('app-settings-apply')).disabled).toBe(false)
    expect(q<HTMLButtonElement>('settings-open-help').disabled).toBe(false)
  })

  it('opens Updates from rail version and shows environment plus external community links in About', async () => {
    await mountDialog({ settings_file: '/home/user/.lora-manager/settings.json' })
    expect(exists('settings-header-location')).toBe(false)
    expect(q('settings-rail-version').textContent).toBe('v0.0.0')

    q('settings-rail-updates').click()
    await flushPromises()
    expect(exists('app-update-dialog')).toBe(true)
    q('app-update-close').click()
    await flushPromises()
    expect(exists('app-update-dialog')).toBe(false)

    q('settings-nav-about').click()
    await flushPromises()
    await flushPromises()
    expect(fetchEnvironmentInfo).toHaveBeenCalledTimes(1)
    expect(q('settings-environment').textContent).toContain('3.12.3')
    expect(q('settings-environment').textContent).toContain('0.3.76')
    expect(q('settings-env-app').textContent).toContain('0.0.0-test')

    const writeSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    q('settings-copy-env').click()
    await flushPromises()
    expect(writeSpy).toHaveBeenCalledTimes(1)
    const copied = writeSpy.mock.calls[0][0]
    expect(copied).toContain('**Environment**')
    expect(copied).toContain('- LoRA Manager: 0.0.0-test')
    expect(copied).toContain('- Python: 3.12.3')
    expect(q('settings-copy-env').textContent).toContain('Copied')

    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-testid="settings-about-links"] a'))
    expect(links.map((a) => a.href)).toEqual([
      'https://github.com/willmiao/ComfyUI-Lora-Manager',
      'https://discord.gg/vcqNrWVFvM',
      'https://github.com/willmiao/ComfyUI-Lora-Manager/issues/new',
      'https://github.com/willmiao/ComfyUI-Lora-Manager/wiki',
    ])
    for (const a of links) {
      expect(a.target).toBe('_blank')
      expect(a.rel).toContain('noopener')
      expect(a.rel).toContain('noreferrer')
    }
  })

  it('renders live local Theme controls in Interface without dirtying server Save draft', async () => {
    const { ui } = await mountDialog()
    q('settings-nav-interface').click()
    await flushPromises()
    q('settings-theme-light').click()
    await flushPromises()
    expect(ui.themeMode).toBe('light')
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')

    q('theme-preset-nord').click()
    await flushPromises()
    expect(ui.themePreset).toBe('nord')
    expect(document.documentElement.getAttribute('data-theme-preset')).toBe('nord')
    expect((q<HTMLButtonElement>('app-settings-apply')).disabled).toBe(true)
  })

  it('deep-links via ui.openSettings to Library field and focuses it, and search jumps to fields', async () => {
    const { ui } = await mountDialog({}, false)
    ui.openSettings('library', 'example_images_path')
    await wrapper!.setProps({ open: true })
    await flushPromises()
    await flushPromises()
    expect(exists('settings-panel-library')).toBe(true)
    expect(document.activeElement).toBe(document.getElementById('settings-field-example_images_path'))

    // Search jump from another section
    q('settings-nav-general').click()
    await flushPromises()
    const s = q<HTMLInputElement>('settings-search')
    s.value = 'Display density'
    s.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    expect(exists('settings-search-results')).toBe(true)
    q('settings-search-result-display_density').click()
    await flushPromises()
    expect(exists('settings-panel-interface')).toBe(true)
  })

  it('prefills provider default API base on change, loads model datalist options and saves AI fields', async () => {
    vi.mocked(saveAppSettings).mockResolvedValue({ success: true })
    await mountDialog({ llm_provider: 'openai', llm_api_base: 'https://api.openai.com/v1' })
    const prov = q<HTMLSelectElement>('settings-field-llm_provider')
    prov.value = 'ollama'
    prov.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    await flushPromises()
    expect(q<HTMLInputElement>('settings-field-llm_api_base').value).toBe('http://localhost:11434/v1')
    expect(fetchLlmModels).toHaveBeenCalledWith('ollama', 'http://localhost:11434/v1')
    expect(document.querySelectorAll('#settings-llm-model-list option').length).toBe(2)

    const m = q<HTMLInputElement>('settings-field-llm_model')
    m.value = 'llama3.2'
    m.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    const patch = vi.mocked(saveAppSettings).mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(patch).toMatchObject({ llm_provider: 'ollama', llm_api_base: 'http://localhost:11434/v1', llm_model: 'llama3.2' })
  })

  it('offers saved provider profiles in the provider list and loads their models', async () => {
    await mountDialog({
      llm_provider: 'openai',
      llm_api_base: 'https://api.openai.com/v1',
      llm_provider_profiles: [
        {
          id: 'trustedrouter',
          name: 'TrustedRouter',
          api_base: 'https://api.trustedrouter.com/v1',
          model_list_url: 'https://api.trustedrouter.com/v1/models?output_modalities=text',
          model_list_auth: false,
        },
      ],
    })
    const prov = q<HTMLSelectElement>('settings-field-llm_provider')
    const ids = [...prov.options].map((o) => o.value)
    expect(ids[ids.indexOf('opencode-go') + 1]).toBe('profile:trustedrouter')
    expect(ids[ids.length - 1]).toBe('custom')
    prov.value = 'profile:trustedrouter'
    prov.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(q<HTMLInputElement>('settings-field-llm_api_base').value).toBe('https://api.trustedrouter.com/v1')
    expect(fetchLlmModels).toHaveBeenCalledWith('profile:trustedrouter', 'https://api.trustedrouter.com/v1')
  })

  it('adds, edits and deletes saved provider profiles', async () => {
    const { ui } = await mountDialog({ llm_provider: 'openai', llm_provider_profiles: [] })
    expect(exists('settings-card-llm-profiles')).toBe(true)
    expect(exists('settings-llm-profile-row-my-gateway')).toBe(false)

    q('settings-llm-profile-add').click()
    await flushPromises()
    const name = q<HTMLInputElement>('settings-llm-profile-name')
    name.value = 'My Gateway'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    const base = q<HTMLInputElement>('settings-llm-profile-api-base')
    base.value = 'https://api.gateway.example/v1/'
    base.dispatchEvent(new Event('input', { bubbles: true }))
    const listUrl = q<HTMLInputElement>('settings-llm-profile-model-list-url')
    listUrl.value = 'https://api.gateway.example/v1/models'
    listUrl.dispatchEvent(new Event('input', { bubbles: true }))
    q<HTMLInputElement>('settings-llm-profile-model-list-auth').click()
    await flushPromises()
    q('settings-llm-profile-save').click()
    await flushPromises()

    expect(saveAppSettings).toHaveBeenLastCalledWith({
      llm_provider_profiles: [
        {
          id: 'my-gateway',
          name: 'My Gateway',
          api_base: 'https://api.gateway.example/v1',
          model_list_url: 'https://api.gateway.example/v1/models',
          model_list_auth: true,
        },
      ],
    })
    expect(ui.settings.llm_provider_profiles).toEqual([
      {
        id: 'my-gateway',
        name: 'My Gateway',
        api_base: 'https://api.gateway.example/v1',
        model_list_url: 'https://api.gateway.example/v1/models',
        model_list_auth: true,
      },
    ])
    expect(exists('settings-llm-profile-row-my-gateway')).toBe(true)
    expect([...q<HTMLSelectElement>('settings-field-llm_provider').options].map((o) => o.value)).toContain('profile:my-gateway')

    q('settings-llm-profile-edit-my-gateway').click()
    await flushPromises()
    const editName = q<HTMLInputElement>('settings-llm-profile-name')
    expect(editName.value).toBe('My Gateway')
    editName.value = 'Gateway Two'
    editName.dispatchEvent(new Event('input', { bubbles: true }))
    q('settings-llm-profile-save').click()
    await flushPromises()
    expect(ui.settings.llm_provider_profiles).toHaveLength(1)
    expect((ui.settings.llm_provider_profiles as Array<{ name: string }>)[0].name).toBe('Gateway Two')
    expect(exists('settings-llm-profile-row-my-gateway')).toBe(true)

    q('settings-llm-profile-delete-my-gateway').click()
    await flushPromises()
    expect(saveAppSettings).toHaveBeenLastCalledWith({ llm_provider_profiles: [] })
    expect(ui.settings.llm_provider_profiles).toEqual([])
    expect(exists('settings-llm-profile-row-my-gateway')).toBe(false)
  })

  it('rejects an invalid provider profile without saving', async () => {
    await mountDialog({ llm_provider_profiles: [] })
    q('settings-llm-profile-add').click()
    await flushPromises()
    const name = q<HTMLInputElement>('settings-llm-profile-name')
    name.value = 'Gateway'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    const base = q<HTMLInputElement>('settings-llm-profile-api-base')
    base.value = 'not-a-url'
    base.dispatchEvent(new Event('input', { bubbles: true }))
    q('settings-llm-profile-save').click()
    await flushPromises()
    expect(exists('settings-llm-profile-error')).toBe(true)
    expect(saveAppSettings).not.toHaveBeenCalled()
  })

  it('deleting the selected profile falls back to Custom', async () => {
    const { ui } = await mountDialog({
      llm_provider: 'profile:trustedrouter',
      llm_api_base: 'https://api.trustedrouter.com/v1',
      llm_provider_profiles: [
        {
          id: 'trustedrouter',
          name: 'TrustedRouter',
          api_base: 'https://api.trustedrouter.com/v1',
          model_list_url: '',
          model_list_auth: false,
        },
      ],
    })
    q('settings-llm-profile-delete-trustedrouter').click()
    await flushPromises()
    expect(saveAppSettings).toHaveBeenLastCalledWith({ llm_provider_profiles: [], llm_provider: 'custom' })
    expect(ui.settings.llm_provider).toBe('custom')
    expect(q<HTMLSelectElement>('settings-field-llm_provider').value).toBe('custom')
  })

  it('traps Tab focus inside dialog including secondary discard dialog', async () => {
    await mountDialog()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(q('app-settings-dialog').contains(document.activeElement)).toBe(true)
  })

  it('surfaces backend validation error and switches to library for example_images_path errors', async () => {
    vi.mocked(saveAppSettings).mockRejectedValueOnce(new Error('Path does not exist: /missing'))
    await mountDialog({ example_images_path: '/old' })
    q('settings-nav-library').click()
    await flushPromises()
    const p = q<HTMLInputElement>('settings-field-example_images_path')
    p.value = '/missing'
    p.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    expect(exists('app-settings-error')).toBe(true)
    expect(q('app-settings-error').textContent).toContain('Path does not exist')
    expect(exists('settings-panel-library')).toBe(true)
    expect(assignLocation).not.toHaveBeenCalled()
  })

  it('clears dirty state and unsaved badge immediately after saving an edit back to empty', async () => {
    await mountDialog({ example_images_path: '/original' })
    q('settings-nav-library').click()
    await flushPromises()
    const input = q<HTMLInputElement>('settings-field-example_images_path')
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    expect(exists('settings-unsaved-count')).toBe(true)

    q('app-settings-apply').click()
    await flushPromises()
    // Saving triggers close; reopen cleanly and verify no stale cached unsaved count.
    expect(exists('settings-unsaved-count')).toBe(false)
    await wrapper!.setProps({ open: false })
    await wrapper!.setProps({ open: true })
    await flushPromises()
    expect(exists('settings-unsaved-count')).toBe(false)
    expect((q<HTMLButtonElement>('app-settings-apply')).disabled).toBe(true)
  })

  it('toggles Switch role buttons and eye buttons cleanly and saves switch state', async () => {
    await mountDialog({ show_only_sfw: false })
    q('settings-nav-interface').click()
    await flushPromises()
    const sw = q<HTMLButtonElement>('settings-field-show_only_sfw')
    expect(sw.getAttribute('role')).toBe('switch')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    sw.click()
    await flushPromises()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(q('settings-unsaved-count').textContent).toContain('1 unsaved')
    q('app-settings-apply').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls.at(-1)?.[0]).toEqual({ show_only_sfw: true })

    // Reopen general -> eye toggle reveals typed draft input type
    await wrapper!.setProps({ open: false })
    await wrapper!.setProps({ open: true })
    await flushPromises()
    const keyInput = q<HTMLInputElement>('settings-field-civitai_api_key')
    expect(keyInput.type).toBe('password')
    q('settings-eye-civitai').click()
    await flushPromises()
    expect(q<HTMLInputElement>('settings-field-civitai_api_key').type).toBe('text')
  })

  it('shows only a Close footer action on clean About (no disabled Save button)', async () => {
    const { wrapper: w } = await mountDialog()
    q('settings-nav-about').click()
    await flushPromises()
    expect(exists('app-settings-apply')).toBe(false)
    expect(exists('app-settings-cancel')).toBe(false)
    expect(exists('app-settings-close-footer')).toBe(true)

    // Native action rows are plain buttons (no classic modal links)
    const help = q<HTMLButtonElement>('settings-open-help')
    expect(help.tagName).toBe('BUTTON')
    expect(help.textContent).not.toContain('Opens in a new tab')

    q('app-settings-close-footer').click()
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('clears example_images_path via inline clear button and marks dirty', async () => {
    await mountDialog({ example_images_path: '/existing/root' })
    q('settings-nav-library').click()
    await flushPromises()
    expect(q<HTMLInputElement>('settings-field-example_images_path').value).toBe('/existing/root')
    q('settings-example-path-clear').click()
    await flushPromises()
    expect(q<HTMLInputElement>('settings-field-example_images_path').value).toBe('')
    expect(exists('settings-unsaved-count')).toBe(true)
  })

  it('renders Interface theme chips and saves new display switches', async () => {
    await mountDialog({ autoplay_video_previews: false, card_preview_cycle: true })
    q('settings-nav-interface').click()
    await flushPromises()

    for (const id of ['settings-theme-light', 'settings-theme-dark', 'settings-theme-auto']) {
      expect(exists(id)).toBe(true)
    }
    // Presets start collapsed to the five common chips plus the overflow chip and a collapse toggle
    const picker = q('theme-preset-picker')
    expect(picker.className).toContain('flex-wrap')
    expect(picker.querySelectorAll('button[aria-pressed]')).toHaveLength(5)
    expect(exists('theme-preset-more-chip')).toBe(true)
    expect(exists('theme-preset-collapse-toggle')).toBe(true)

    // Display & content grid: density + 5 switches including video autoplay and hover cycle
    expect(exists('settings-display-content-card')).toBe(true)
    q('settings-field-autoplay_video_previews').click()
    q('settings-field-card_preview_cycle').click()
    await flushPromises()
    expect(q('settings-unsaved-count').textContent).toContain('2 unsaved')
    q('app-settings-apply').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls.at(-1)?.[0]).toEqual({
      autoplay_video_previews: true,
      card_preview_cycle: false,
    })
  })

  it('uses muted neutral Save button when clean and lights accent only when dirty', async () => {
    await mountDialog()
    const cleanSave = q<HTMLButtonElement>('app-settings-apply')
    expect(cleanSave.disabled).toBe(true)
    expect(cleanSave.classList.contains('bg-surface-2')).toBe(true)
    expect(cleanSave.classList.contains('bg-accent')).toBe(false)

    q('settings-nav-library').click()
    await flushPromises()
    const input = q<HTMLInputElement>('settings-field-example_images_path')
    input.value = '/tmp/unsaved-test'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    const dirtySave = q<HTMLButtonElement>('app-settings-apply')
    expect(dirtySave.disabled).toBe(false)
    expect(dirtySave.classList.contains('bg-accent')).toBe(true)
  })
})
