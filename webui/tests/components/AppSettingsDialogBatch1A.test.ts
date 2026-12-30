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

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!el) throw new Error(`Missing ${testId}`)
  return el
}
function exists(id: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${id}"]`))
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
  vi.mocked(fetchBaseModels).mockReset().mockResolvedValue([{ name: 'Flux.1 D' }, { name: 'SDXL 1.0' }])
  vi.mocked(fetchRootList).mockReset().mockImplementation(async (kind: string) => [`/models/${kind}-a`, `/models/${kind}-b`])
  vi.mocked(fetchPriorityTagSuggestions).mockReset().mockResolvedValue([])
  vi.mocked(fetchMetadataArchiveStatus).mockReset().mockResolvedValue({ isAvailable: false, isEnabled: false })
  vi.mocked(removeMetadataArchive).mockReset().mockResolvedValue(undefined)
  vi.mocked(startMetadataArchiveDownload).mockReset().mockResolvedValue(undefined)
  vi.mocked(fetchVersionInfo).mockReset().mockResolvedValue({ success: true, version: '1.3.4' })
  vi.mocked(openSettingsLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(fetchBackupStatus).mockReset().mockResolvedValue({ success: true, status: { snapshotCount: 3 } })
  vi.mocked(exportBackupZip).mockReset().mockResolvedValue('lora-manager-backup.zip')
  vi.mocked(importBackupZip).mockReset().mockResolvedValue({ success: true })
  vi.mocked(openBackupLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(openComfyUISettingsNative).mockReset().mockResolvedValue('existing')
  vi.mocked(loadI18n).mockReset().mockResolvedValue(undefined)
  vi.mocked(assignLocation).mockReset()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('Batch 0 + Batch 1A native Settings fields', () => {
  it('path template native inputs prefill backend Python default for all three types', async () => {
    await mountDialog({ download_path_templates: {} })
    q('settings-nav-organization').click()
    await flushPromises()
    for (const id of ['lora', 'checkpoint', 'embedding']) {
      expect(q<HTMLInputElement>(`settings-field-path_tpl_${id}`).value).toBe('{base_model}/{first_tag}')
    }
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
  })

  it('edits Civitai host and aria2 download backend fields and saves only real keys', async () => {
    await mountDialog({ civitai_host: 'civitai.com', download_backend: 'python' })
    expect(exists('settings-field-aria2c_path')).toBe(false)

    const host = q<HTMLSelectElement>('settings-field-civitai_host')
    host.value = 'civitai.red'
    host.dispatchEvent(new Event('change', { bubbles: true }))

    const dl = q<HTMLSelectElement>('settings-field-download_backend')
    dl.value = 'aria2'
    dl.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    expect(exists('settings-field-aria2c_path')).toBe(true)

    const ap = q<HTMLInputElement>('settings-field-aria2c_path')
    ap.value = '/usr/bin/aria2c'
    ap.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    expect(q('settings-unsaved-count').textContent).toContain('3 unsaved')
    q('app-settings-apply').click()
    await flushPromises()

    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      civitai_host: 'civitai.red',
      download_backend: 'aria2',
      aria2c_path: '/usr/bin/aria2c',
    })
  })

  it('proxy fields expand only when enabled, password is write-only and Clear sends __DELETE__ sentinel', async () => {
    await mountDialog({ proxy_enabled: false, proxy_password_set: true })
    expect(exists('settings-field-proxy_host')).toBe(false)
    expect(exists('settings-field-proxy_password')).toBe(false)

    q('settings-field-proxy_enabled').click()
    await flushPromises()
    expect(exists('settings-field-proxy_host')).toBe(true)
    const pwd = q<HTMLInputElement>('settings-field-proxy_password')
    expect(pwd.type).toBe('password')
    q('settings-eye-proxy').click()
    await flushPromises()
    expect(q<HTMLInputElement>('settings-field-proxy_password').type).toBe('text')

    const h = q<HTMLInputElement>('settings-field-proxy_host')
    h.value = '127.0.0.1'
    h.dispatchEvent(new Event('input', { bubbles: true }))
    const pr = q<HTMLInputElement>('settings-field-proxy_port')
    pr.value = '7890'
    pr.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls.at(-1)?.[0]).toEqual({
      proxy_enabled: true,
      proxy_host: '127.0.0.1',
      proxy_port: '7890',
    })

    // Reopen with proxy_password_set=true and click Clear saved -> __DELETE__ on save
    await wrapper!.setProps({ open: false })
    useUiStore().setSettings({ ...useUiStore().settings, proxy_password_set: true, proxy_enabled: true })
    await wrapper!.setProps({ open: true })
    await flushPromises()
    q('settings-advanced-toggle-general').click()
    await flushPromises()
    q('settings-proxy-password-clear').click()
    await flushPromises()
    expect(q('settings-unsaved-count').textContent).toContain('1 unsaved')
    q('app-settings-apply').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls.at(-1)?.[0]).toEqual({ proxy_password: '__DELETE__' })
    expect(useUiStore().settings.proxy_password_set).toBe(false)
  })

  it('backup retention clamps to integer >=1 on save and sends boolean switch', async () => {
    await mountDialog({ backup_auto_enabled: true, backup_retention_count: 5 })
    q('settings-field-backup_auto_enabled').click()
    const r = q<HTMLInputElement>('settings-field-backup_retention_count')
    r.value = '0'
    r.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({ backup_auto_enabled: false, backup_retention_count: 1 })
  })

  it('backup folder edits save through backup_path', async () => {
    await mountDialog({ backup_path: '/old/backups' })
    const input = q<HTMLInputElement>('settings-field-backup_path')
    expect(input.value).toBe('/old/backups')
    input.value = '/new/backups'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({ backup_path: '/new/backups' })
  })

  it('clearing backup folder restores the default location', async () => {
    await mountDialog({ backup_path: '/custom/backups' })
    const input = q<HTMLInputElement>('settings-field-backup_path')
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('app-settings-apply').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({ backup_path: '' })
  })

  it('backup export and open folder call APIs and surface feedback', async () => {
    await mountDialog()
    await flushPromises()
    q('settings-backup-export').click()
    await flushPromises()
    expect(exportBackupZip).toHaveBeenCalledTimes(1)
    expect(q('settings-backup-feedback').textContent).toContain('Backup exported successfully.')

    q('settings-backup-open-location').click()
    await flushPromises()
    expect(openBackupLocation).toHaveBeenCalledTimes(1)
  })

  it('backup import asks confirmation with Cancel left of Confirm and warns restart after restore', async () => {
    await mountDialog()
    const input = q<HTMLInputElement>('settings-backup-file-input')
    const file = new File(['zip-bytes'], 'backup.zip', { type: 'application/zip' })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()

    expect(exists('settings-backup-import-confirm')).toBe(true)
    const cancel = q('settings-backup-import-cancel')
    const accept = q('settings-backup-import-accept')
    expect(cancel.compareDocumentPosition(accept) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(q('settings-backup-import-confirm').textContent).toContain('restart the LoRA Manager server')

    q('settings-backup-import-cancel').click()
    await flushPromises()
    expect(importBackupZip).not.toHaveBeenCalled()

    // second pick and confirm
    const input2 = q<HTMLInputElement>('settings-backup-file-input')
    Object.defineProperty(input2, 'files', { value: [file], configurable: true })
    input2.dispatchEvent(new Event('change', { bubbles: true }))
    await flushPromises()
    q('settings-backup-import-accept').click()
    await flushPromises()
    expect(importBackupZip).toHaveBeenCalledWith(file)
    expect(q('settings-backup-feedback').textContent).toContain('Restart server and reload page')
  })

  it('S2W exclusions save as one combined backend dict without pseudo keys and Nodes has zero bridges', async () => {
    await mountDialog({ send_to_workflow_exclusions: { node_classes: ['OldNode'], title_patterns: ['KeepPattern'] } }, false)
    q('settings-nav-nodes').click()
    await flushPromises()

    expect(exists('settings-bridge-s2w-classes')).toBe(false)
    expect(exists('settings-bridge-s2w-titles')).toBe(false)
    expect(exists('app-settings-close-footer')).toBe(false)

    const c = q<HTMLTextAreaElement>('settings-field-s2w_node_classes')
    expect(c.value).toBe('OldNode')
    c.value = 'KSampler, CheckpointLoaderSimple'
    c.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    expect(q('settings-unsaved-count').textContent).toContain('1 unsaved')
    q('app-settings-apply').click()
    await flushPromises()

    const payload = vi.mocked(saveAppSettings).mock.calls[0][0]
    expect(Object.keys(payload)).toEqual(['send_to_workflow_exclusions'])
    expect(payload.send_to_workflow_exclusions).toEqual({
      node_classes: ['KSampler', 'CheckpointLoaderSimple'],
      title_patterns: ['KeepPattern'],
    })
  })

  it('search finds proxy_host only when proxy enabled and focuses it', async () => {
    await mountDialog({ proxy_enabled: true })
    const s = q<HTMLInputElement>('settings-search')
    s.value = 'Proxy host'
    s.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    q('settings-search-result-proxy_host').click()
    await flushPromises()
    await flushPromises()
    expect(document.activeElement?.id).toBe('settings-field-proxy_host')
  })
})
