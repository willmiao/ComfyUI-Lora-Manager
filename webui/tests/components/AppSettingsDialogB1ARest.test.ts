import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import {
  fetchBaseModels,
  fetchLlmModels,
  fetchLoraRoots,
  fetchSettings,
  fetchVersionInfo,
  openSettingsLocation,
  saveAppSettings,
} from '@/api/lora'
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
  fetchBackupStatus: vi.fn().mockResolvedValue({ success: true, status: { snapshotCount: 0 } }),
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

async function mountDialog(initial: Record<string, unknown> = {}, standalone = true) {
  if (wrapper) wrapper.unmount()
  document.body.innerHTML = ''
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  ui.setSettings({ language: 'en', standalone_mode: standalone, ...initial })
  wrapper = mount(AppSettingsDialog, { props: { open: true }, attachTo: document.body, global: { plugins: [pinia] } })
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

function q<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${id}"]`)
  if (!el) throw new Error('Missing testid ' + id)
  return el
}
function exists(id: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${id}"]`))
}
async function setSelect(id: string, value: string) {
  const sel = q<HTMLSelectElement>(id)
  sel.value = value
  sel.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}
async function setInput(id: string, value: string) {
  const el = q<HTMLInputElement | HTMLTextAreaElement>(id)
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
async function save() {
  q('app-settings-apply').click()
  await flushPromises()
}

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-theme-preset')
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  vi.mocked(saveAppSettings).mockReset().mockResolvedValue({ success: true })
  vi.mocked(fetchSettings).mockReset().mockResolvedValue({ success: true, settings: {} as never })
  vi.mocked(fetchLlmModels).mockReset().mockResolvedValue({ success: true, models: [] })
  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: [] })
  vi.mocked(fetchBaseModels).mockReset().mockResolvedValue([{ name: 'Flux.1 D' }, { name: 'SDXL 1.0' }, { name: 'Illustrious' }])
  vi.mocked(fetchVersionInfo).mockReset().mockResolvedValue({ success: true, version: '1.3.4' })
  vi.mocked(openSettingsLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(openComfyUISettingsNative).mockReset().mockResolvedValue('existing')
  vi.mocked(loadI18n).mockReset().mockResolvedValue(undefined)
  vi.mocked(assignLocation).mockReset()
  vi.mocked(fetchRootList).mockReset().mockImplementation(async (kind: string) => [`/roots/${kind}-1`, `/roots/${kind}-2`])
  vi.mocked(fetchPriorityTagSuggestions).mockReset().mockResolvedValue([])
  vi.mocked(fetchMetadataArchiveStatus).mockReset().mockResolvedValue({ isAvailable: false, isEnabled: false })
  vi.mocked(removeMetadataArchive).mockReset().mockResolvedValue(undefined)
  vi.mocked(startMetadataArchiveDownload).mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('Batch 1A remaining native settings', () => {
  it('Interface layout and content fields save typed numbers and booleans under real keys', async () => {
    await mountDialog()
    q('settings-nav-interface').click()
    await flushPromises()
    await setSelect('settings-field-model_name_display', 'file_name')
    await setSelect('settings-field-card_preview_cycle_interval', '1.5')
    await setInput('settings-field-card_blur_amount', '12')
    q('settings-field-include_trigger_words').click()
    await flushPromises()
    await save()

    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      model_name_display: 'file_name',
      card_preview_cycle_interval: 1.5,
      card_blur_amount: 12,
      include_trigger_words: true,
    })
  })

  it('mature_blur_level, lora_syntax_format and tag_sort_order save natively and defaults show as clean', async () => {
    await mountDialog({ mature_blur_level: 'R', lora_syntax_format: 'legacy' })
    q('settings-nav-interface').click()
    await flushPromises()
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
    await setSelect('settings-field-mature_blur_level', 'PG13')
    await setSelect('settings-field-lora_syntax_format', 'full')
    await setInput('settings-field-tag_sort_order', 'anime, realistic')
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      mature_blur_level: 'PG13',
      lora_syntax_format: 'full',
      tag_sort_order: 'anime, realistic',
    })
  })

  it('Library four default root dropdowns use real roots, show orphan value and remove Library bridge', async () => {
    vi.mocked(fetchRootList).mockImplementation(async (kind: string) => kind === 'loras' ? ['/L1', '/L2'] : [`/${kind}-root`])
    await mountDialog({ default_lora_root: '/orphan-root', standalone_mode: false }, false)
    q('settings-nav-library').click()
    await flushPromises()

    expect(exists('settings-library-model-paths-bridge')).toBe(false)
    const loraSel = q<HTMLSelectElement>('settings-field-default_lora_root')
    const vals = Array.from(loraSel.options).map((o) => o.value)
    expect(vals).toEqual(['', '/L1', '/L2', '/orphan-root'])
    expect(loraSel.value).toBe('/orphan-root')

    await setSelect('settings-field-default_lora_root', '/L2')
    await setSelect('settings-field-default_embedding_root', '/embeddings-root')
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      default_lora_root: '/L2',
      default_embedding_root: '/embeddings-root',
    })
  })

  it('Library version_grouping, price tracking and conditional TTL save with integer TTL', async () => {
    await mountDialog({ price_tracking_enabled: false })
    expect(exists('settings-field-price_check_ttl_hours')).toBe(false)
    // TTL excluded from search while disabled
    await setInput('settings-search', 'refresh interval')
    await flushPromises()
    expect(exists('settings-search-result-price_check_ttl_hours')).toBe(false)

    q('settings-nav-library').click()
    await flushPromises()
    await setSelect('settings-field-version_grouping', 'any')
    q('settings-field-price_tracking_enabled').click()
    await flushPromises()
    expect(exists('settings-field-price_check_ttl_hours')).toBe(true)
    await setInput('settings-field-price_check_ttl_hours', '48')
    q('settings-field-hide_early_access_updates').click()
    await flushPromises()
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      version_grouping: 'any',
      price_tracking_enabled: true,
      price_check_ttl_hours: 48,
      hide_early_access_updates: true,
    })
  })

  it('metadata provider switches default true, strict order select and skip paths save as string array', async () => {
    await mountDialog({ enable_civarchive_api: undefined, enable_openmodeldb_api: undefined })
    q('settings-nav-library').click()
    await flushPromises()
    // defaults should be true (clean Save) even when store values undefined
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)

    q('settings-field-enable_civarchive_api').click()
    await setSelect('settings-field-metadata_provider_order', 'civitai_sqlite_archive')
    await setInput('settings-field-metadata_refresh_skip_paths', 'temp, archived/old\ntest_models')
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      enable_civarchive_api: false,
      metadata_provider_order: 'civitai_sqlite_archive',
      metadata_refresh_skip_paths: ['temp', 'archived/old', 'test_models'],
    })
  })

  it('Metadata Archive card uses mocked download with progress and remove (no network DB download in tests)', async () => {
    vi.mocked(fetchMetadataArchiveStatus)
      .mockResolvedValueOnce({ isAvailable: false, isEnabled: false })
      .mockResolvedValue({ isAvailable: true, isEnabled: true, databaseSize: 512 * 1024 * 1024 })
    vi.mocked(startMetadataArchiveDownload).mockImplementation(async (onProgress) => {
      onProgress?.('Extracting database…')
    })
    await mountDialog()
    vi.mocked(fetchMetadataArchiveStatus)
      .mockReset()
      .mockResolvedValueOnce({ isAvailable: false, isEnabled: false })
      .mockResolvedValue({ isAvailable: true, isEnabled: true, databaseSize: 512 * 1024 * 1024 })
    q('settings-nav-library').click()
    await flushPromises()
    expect(q('settings-archive-remove').getAttribute('disabled')).not.toBeNull()

    q('settings-archive-download').click()
    await flushPromises()
    expect(startMetadataArchiveDownload).toHaveBeenCalledTimes(1)
    expect(q('settings-archive-status').textContent).toContain('Available')
    expect(q('settings-archive-status').textContent).toContain('512.0 MB')
    expect(q('settings-archive-feedback').textContent).toContain('downloaded successfully')

    vi.mocked(fetchMetadataArchiveStatus).mockResolvedValue({ isAvailable: false, isEnabled: false })
    q('settings-archive-remove').click()
    await flushPromises()
    expect(removeMetadataArchive).toHaveBeenCalledTimes(1)
    expect(q('settings-archive-feedback').textContent).toContain('removed successfully')
  })

  it('Organization skip-previously switch and auto_organize_exclusions save natively and remove two bridges', async () => {
    await mountDialog({ auto_organize_exclusions: ['temp/*'] })
    q('settings-nav-organization').click()
    await flushPromises()
    expect(exists('settings-bridge-auto-organize-exclusions')).toBe(false)
    expect(exists('settings-bridge-download-rules')).toBe(false)
    expect(exists('settings-bridge-priority-tags')).toBe(false) // replaced by native priority tags editor

    q('settings-field-skip_previously_downloaded_model_versions').click()
    await setInput('settings-field-auto_organize_exclusions', 'temp/*, scratch/*\nbackup/*.safetensors')
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      skip_previously_downloaded_model_versions: true,
      auto_organize_exclusions: ['temp/*', 'scratch/*', 'backup/*.safetensors'],
    })
  })

  it('download_skip_base_models multi-select chips add and remove then save list under real key', async () => {
    await mountDialog({ download_skip_base_models: ['Flux.1 D'] })
    q('settings-nav-organization').click()
    await flushPromises()
    expect(q('settings-skip-base-chips').textContent).toContain('Flux.1 D')

    await setSelect('settings-field-download_skip_base_models', 'SDXL 1.0')
    expect(q('settings-skip-base-chips').textContent).toContain('SDXL 1.0')
    expect(q('settings-skip-base-chips').textContent).toContain('Flux.1 D')

    q('settings-skip-base-remove-Flux.1 D').click()
    await flushPromises()
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({ download_skip_base_models: ['SDXL 1.0'] })
  })

  it('search finds metadata_provider_order in Library and focuses native select', async () => {
    await mountDialog()
    await setInput('settings-search', 'fallback order')
    q('settings-search-result-metadata_provider_order').click()
    await flushPromises()
    await flushPromises()
    expect(document.activeElement?.id).toBe('settings-field-metadata_provider_order')
  })
})
