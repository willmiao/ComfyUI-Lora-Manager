import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import AppSettingsDialog from '@/components/AppSettingsDialog.vue'
import AppUpdateDialog from '@/components/settings/AppUpdateDialog.vue'
import ModelRootsDialog from '@/components/settings/ModelRootsDialog.vue'
import HelpDialog from '@/components/settings/HelpDialog.vue'
import DoctorPanelDialog from '@/components/settings/DoctorPanelDialog.vue'
import {
  fetchBaseModels,
  fetchLlmModels,
  fetchLoraRoots,
  fetchSettings,
  fetchVersionInfo,
  openSettingsLocation,
  saveAppSettings,
} from '@/api/lora'
import {
  exportDoctorBundleZip,
  fetchDoctorDiagnostics,
  fetchEnvironmentInfo,
  repairDoctorCache,
  resolveDoctorFilenameConflicts,
} from '@/api/doctor'
import { checkAppUpdates, fetchAppVersionInfo, performAppUpdate, switchAppChannel } from '@/api/updater'
import {
  fetchMetadataArchiveStatus,
  fetchPriorityTagSuggestions,
  fetchRootList,
  migrateSidecars,
  openSidecarLocation,
  removeMetadataArchive,
  startMetadataArchiveDownload,
  validateDirectoryPath,
} from '@/api/settingsExtras'
import { assignLocation } from '@/lib/navigation'
import { openComfyUISettingsNative } from '@/lib/comfySettingsNavigation'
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
  fetchBackupStatus: vi.fn().mockResolvedValue({ success: true, status: { snapshotCount: 0 } }),
  exportBackupZip: vi.fn(),
  importBackupZip: vi.fn(),
  openBackupLocation: vi.fn(),
}))
vi.mock('@/api/doctor', () => ({
  exportDoctorBundleZip: vi.fn(),
  fetchDoctorDiagnostics: vi.fn(),
  fetchEnvironmentInfo: vi.fn(),
  repairDoctorCache: vi.fn(),
  resolveDoctorFilenameConflicts: vi.fn(),
}))
vi.mock('@/api/updater', () => ({
  checkAppUpdates: vi.fn(),
  fetchAppVersionInfo: vi.fn(),
  performAppUpdate: vi.fn(),
  switchAppChannel: vi.fn(),
}))
vi.mock('@/api/settingsExtras', () => ({
  fetchRootList: vi.fn(),
  fetchPriorityTagSuggestions: vi.fn(),
  fetchMetadataArchiveStatus: vi.fn(),
  removeMetadataArchive: vi.fn(),
  startMetadataArchiveDownload: vi.fn(),
  migrateSidecars: vi.fn(),
  openSidecarLocation: vi.fn(),
  validateDirectoryPath: vi.fn(),
}))
vi.mock('@/lib/navigation', () => ({ assignLocation: vi.fn() }))
vi.mock('@/lib/comfySettingsNavigation', () => ({ openComfyUISettingsNative: vi.fn() }))
vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n')>()),
  loadI18n: vi.fn(),
}))

let wrapper: VueWrapper | null = null

function q<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.body.querySelector<T>(`[data-testid="${id}"]`)
  if (!el) throw new Error('Missing testid ' + id)
  return el
}
function exists(id: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${id}"]`))
}
async function inputText(id: string, value: string) {
  const el = q<HTMLInputElement | HTMLTextAreaElement>(id)
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
async function selectVal(id: string, value: string) {
  const el = q<HTMLSelectElement>(id)
  el.value = value
  el.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

async function mountSettings(initial: Record<string, unknown> = {}) {
  if (wrapper) wrapper.unmount()
  document.body.innerHTML = ''
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  const appUpdate = useAppUpdateStore(pinia)
  ui.setSettings({ language: 'en', standalone_mode: true, update_channel: 'release', ...initial })
  const Host = defineComponent({
    setup() {
      return () => [
        h(AppSettingsDialog, { open: true }),
        h(HelpDialog, {
          open: ui.helpDialogOpen,
          onClose: () => ui.closeHelp(),
        }),
        h(AppUpdateDialog, {
          open: appUpdate.dialogOpen,
          onClose: () => appUpdate.closeDialog(),
        }),
        h(DoctorPanelDialog, {
          open: ui.doctorDialogOpen,
          onClose: () => ui.closeDoctor(),
          onOpenSettings: (section: string, fieldId?: string) => {
            ui.closeDoctor()
            ui.openSettings(section, fieldId || '')
          },
        }),
      ]
    },
  })
  wrapper = mount(Host, { attachTo: document.body, global: { plugins: [pinia] } })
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
  return { wrapper: wrapper, ui, appUpdate }
}

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  vi.mocked(saveAppSettings).mockReset().mockResolvedValue({ success: true })
  vi.mocked(fetchSettings).mockReset().mockResolvedValue({ success: true, settings: {} as never })
  vi.mocked(fetchLlmModels).mockReset().mockResolvedValue({ success: true, models: [] })
  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: [] })
  vi.mocked(fetchBaseModels).mockReset().mockResolvedValue([{ name: 'Flux.1 D' }])
  vi.mocked(fetchVersionInfo).mockReset().mockResolvedValue({ success: true, version: '1.3.4' })
  vi.mocked(openSettingsLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(openComfyUISettingsNative).mockReset().mockResolvedValue('existing')
  vi.mocked(loadI18n).mockReset().mockResolvedValue(undefined)
  vi.mocked(assignLocation).mockReset()

  vi.mocked(fetchRootList).mockReset().mockImplementation(async (kind: string) => [`/r/${kind}`])
  vi.mocked(fetchPriorityTagSuggestions).mockReset().mockResolvedValue([])
  vi.mocked(fetchMetadataArchiveStatus).mockReset().mockResolvedValue({ isAvailable: false, isEnabled: false })
  vi.mocked(removeMetadataArchive).mockReset().mockResolvedValue(undefined)
  vi.mocked(startMetadataArchiveDownload).mockReset().mockResolvedValue(undefined)
  vi.mocked(migrateSidecars).mockReset().mockResolvedValue({ success: true, models_processed: 5, moved: 4, skipped: 1, errors: 0 })
  vi.mocked(openSidecarLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(validateDirectoryPath).mockReset().mockResolvedValue({ success: true, exists: true, is_directory: true })

  vi.mocked(fetchDoctorDiagnostics).mockReset().mockResolvedValue({
    success: true,
    app_version: '1.3.4',
    summary: { status: 'warning', issue_count: 4, warning_count: 4, error_count: 0 },
    diagnostics: [
      { id: 'civitai_api_key', title: 'Civitai API Key', status: 'warning', summary: 'Civitai API key is not configured.', details: [], actions: [{ id: 'open-settings', label: 'Open Settings' }] },
      { id: 'cache_health', title: 'Model Cache Health', status: 'warning', summary: 'Stale entries found', details: [{ model_type: 'lora', label: 'LoRA', message: '2 invalid entries', corruption_rate: '2.0%' }], actions: [{ id: 'repair-cache', label: 'Rebuild Cache' }] },
      { id: 'filename_conflicts', title: 'Duplicate Filename Conflicts', status: 'warning', summary: '2 duplicate filename groups found', details: [{ conflict_groups: 2, total_conflict_files: 5 }], actions: [{ id: 'resolve-filename-conflicts', label: 'Resolve Conflicts' }, { id: 'open-settings-syntax-format', label: 'Switch to Full Path Syntax' }] },
      { id: 'sidecar_mirror_orphans', title: 'Centralized Sidecars', status: 'ok', summary: 'Sidecar metadata is stored alongside the models.', details: [], actions: [{ id: 'open-settings', label: 'Open Settings' }] },
      { id: 'ui_version', title: 'UI Version', status: 'warning', summary: 'Browser is running an older UI bundle.', details: [{ client_version: '1.3.3-old', server_version: '1.3.4-new' }], actions: [{ id: 'reload-page', label: 'Reload UI' }] },
    ],
  })
  vi.mocked(fetchEnvironmentInfo).mockReset().mockResolvedValue({ app_version: '1.3.4', python_version: '3.11.9', platform: 'Linux', standalone: true })
  vi.mocked(repairDoctorCache).mockReset().mockResolvedValue({ success: true, repaired: [{ model_type: 'lora' }] })
  vi.mocked(resolveDoctorFilenameConflicts).mockReset().mockResolvedValue({ success: true, count: 2, renamed: [] })
  vi.mocked(exportDoctorBundleZip).mockReset().mockResolvedValue('doctor.zip')

  vi.mocked(checkAppUpdates).mockReset().mockImplementation(async (nightly: boolean) => ({
    success: true,
    current_version: '1.3.4',
    latest_version: '1.4.0',
    update_available: true,
    nightly,
    changelog: '## v1.4.0\n- New feature',
  }))
  vi.mocked(fetchAppVersionInfo).mockReset().mockResolvedValue({ success: true, version: '1.3.4' })
  vi.mocked(performAppUpdate).mockReset().mockResolvedValue({ success: true, message: 'Successfully updated to 1.4.0', new_version: '1.4.0' })
  vi.mocked(switchAppChannel).mockReset().mockResolvedValue({ success: true, new_version: '1.4.0' })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('Batch 3 native panels and zero-bridge Settings', () => {
  it('About Help button opens native Help dialog with verified shortcuts and public doc links only', async () => {
    await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    expect(exists('settings-open-full')).toBe(false)
    q('settings-open-help').click()
    await flushPromises()

    expect(exists('help-dialog')).toBe(true)
    expect(exists('help-shortcut-shortcutSearch')).toBe(true)
    expect(exists('help-shortcut-shortcutBulk')).toBe(true)
    expect(exists('help-shortcut-shortcutRefresh')).toBe(true)
    const selectAll = document.querySelector<HTMLElement>('[data-testid="help-shortcut-shortcutSelectAll"]')!
    expect(selectAll.textContent).toContain('Select all matching models')
    expect(selectAll.textContent).not.toContain('loaded models')
    const prevNextModel = document.querySelector<HTMLElement>('[data-testid="help-shortcut-shortcutPrevNextModel"]')!
    expect(prevNextModel.textContent).toContain('Previous / next model (in detail)')
    expect(prevNextModel.textContent).toContain('←')
    expect(prevNextModel.textContent).toContain('→')
    const prevNextMedia = document.querySelector<HTMLElement>('[data-testid="help-shortcut-shortcutPrevNextMedia"]')!
    expect(prevNextMedia.textContent).toContain('Previous / next example or preview (in detail)')
    expect(prevNextMedia.textContent).toContain('[')
    expect(prevNextMedia.textContent).toContain(']')
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-testid^="help-link-"]'))
    expect(links.length).toBe(4)
    for (const a of links) {
      expect(a.href.startsWith('https://github.com/willmiao/ComfyUI-Lora-Manager')).toBe(true)
      expect(a.href).not.toContain('ui=legacy')
      expect(a.getAttribute('rel')).toContain('noopener')
    }
    q('help-close').click()
    await flushPromises()
    expect(exists('help-dialog')).toBe(false)
  })

  it('HelpDialog closes on Escape bubbling from focused inner button without touching Settings', async () => {
    await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-help').click()
    await flushPromises()
    q('help-close').focus()
    q('help-close').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(exists('help-dialog')).toBe(false)
    expect(exists('app-settings-dialog')).toBe(true) // parent Settings stayed open
  })

  it('Doctor dialog renders live diagnostics and Cancel on cache/conflict confirm makes zero POST calls', async () => {
    await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-doctor').click()
    await flushPromises()

    expect(exists('doctor-dialog')).toBe(true)
    expect(exists('doctor-item-cache_health')).toBe(true)
    expect(q('doctor-item-cache_health').textContent).toContain('Stale entries found')
    expect(q('doctor-environment').textContent).toContain('3.11.9')
    // Object-shaped backend details (ui_version, cache_health, conflicts) render safely.
    expect(q('doctor-item-ui_version').textContent).toContain('1.3.3-old')
    expect(q('doctor-item-filename_conflicts').textContent).toContain('Affected files: 5')
    // Footer keeps at most two actions; per-check repairs live on their cards.
    expect(q('doctor-footer').querySelectorAll('button')).toHaveLength(2)
    expect(exists('doctor-done')).toBe(false)

    // Cancel rebuild cache -> zero repair calls
    q('doctor-rebuild-cache').click()
    await flushPromises()
    expect(exists('doctor-confirm-cache')).toBe(true)
    // Cancel DOM order before Confirm
    const cancel = q('doctor-confirm-cancel')
    const confirm = q('doctor-confirm-accept')
    expect(cancel.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    cancel.click()
    await flushPromises()
    expect(repairDoctorCache).not.toHaveBeenCalled()

    // Confirm cache rebuild -> calls once and refreshes diagnostics
    const beforeDiagCalls = vi.mocked(fetchDoctorDiagnostics).mock.calls.length
    q('doctor-rebuild-cache').click()
    await flushPromises()
    q('doctor-confirm-accept').click()
    await flushPromises()
    expect(repairDoctorCache).toHaveBeenCalledTimes(1)
    expect(vi.mocked(fetchDoctorDiagnostics).mock.calls.length).toBeGreaterThan(beforeDiagCalls)
    expect(q('doctor-status').textContent).toContain('Cache rebuild completed')

    // Cancel filename conflicts -> zero calls
    q('doctor-fix-conflicts').click()
    await flushPromises()
    q('doctor-confirm-cancel').click()
    await flushPromises()
    expect(resolveDoctorFilenameConflicts).not.toHaveBeenCalled()

    // Confirm filename conflicts -> calls once and shows count
    q('doctor-fix-conflicts').click()
    await flushPromises()
    q('doctor-confirm-accept').click()
    await flushPromises()
    expect(resolveDoctorFilenameConflicts).toHaveBeenCalledTimes(1)
    expect(q('doctor-status').textContent).toContain('2 files renamed')

    // Export bundle works
    q('doctor-export-bundle').click()
    await flushPromises()
    expect(exportDoctorBundleZip).toHaveBeenCalledTimes(1)
  })

  it('Doctor root dialog opens from store and keeps Settings open on Escape', async () => {
    const { ui } = await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-doctor').click()
    await flushPromises()

    expect(ui.doctorDialogOpen).toBe(true)
    expect(exists('doctor-dialog')).toBe(true)
    q('doctor-close').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()

    expect(ui.doctorDialogOpen).toBe(false)
    expect(exists('doctor-dialog')).toBe(false)
    expect(exists('app-settings-dialog')).toBe(true)
  })

  it('Doctor per-item actions jump to exact native Settings fields and reload bundle', async () => {
    const { ui } = await mountSettings()
    ui.openDoctor()
    await flushPromises()

    q('doctor-open-settings-civitai_api_key').click()
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    expect(ui.doctorDialogOpen).toBe(false)
    expect(ui.settingsNavRequest.section).toBe('general')
    expect(document.activeElement?.getAttribute('id')).toBe('settings-field-civitai_api_key')

    ui.openDoctor()
    await flushPromises()
    q('doctor-open-syntax-filename_conflicts').click()
    await flushPromises()
    await new Promise((r) => setTimeout(r, 20))
    await flushPromises()
    expect(ui.settingsNavRequest.section).toBe('interface')
    expect(document.activeElement?.getAttribute('id')).toBe('settings-field-lora_syntax_format')

    ui.openDoctor()
    await flushPromises()
    q('doctor-reload-ui_version').click()
    expect(assignLocation).toHaveBeenCalledTimes(1)
    expect(String(vi.mocked(assignLocation).mock.calls[0][0])).toContain('_lm_reload=')
  })

  it('AppUpdate dialog runs read-only check on open and confirms channel switches before POST', async () => {
    const { ui } = await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-update').click()
    await flushPromises()

    expect(exists('app-update-dialog')).toBe(true)
    expect(q('app-update-title').textContent).toBe('Updates')
    expect(vi.mocked(checkAppUpdates).mock.calls[0][0]).toBe(false)
    expect(q('app-update-current-version').textContent).toBe('1.3.4')
    expect(q('app-update-latest-version').textContent).toBe('1.4.0')
    expect(exists('app-update-available-badge')).toBe(true)

    // Switch radio to nightly -> only read-only check runs, NO switchAppChannel POST
    q('app-update-channel-nightly').click()
    await flushPromises()
    expect(vi.mocked(checkAppUpdates).mock.calls.at(-1)?.[0]).toBe(true)
    expect(switchAppChannel).not.toHaveBeenCalled()
    expect(exists('app-update-channel-notice')).toBe(true)

    // Cancel channel switch confirm -> still zero POST
    q('app-update-switch-channel').click()
    await flushPromises()
    q('app-update-cancel').click()
    await flushPromises()
    expect(switchAppChannel).not.toHaveBeenCalled()
    expect(exists('app-update-channel-confirm-accept')).toBe(false)
    expect(exists('app-update-dialog')).toBe(true)

    // Confirm channel switch -> POST once and local channel updated
    q('app-update-switch-channel').click()
    await flushPromises()
    q('app-update-channel-confirm-accept').click()
    await flushPromises()
    expect(switchAppChannel).toHaveBeenCalledTimes(1)
    expect(switchAppChannel).toHaveBeenCalledWith('nightly')
    expect(saveAppSettings).toHaveBeenCalledWith({ update_channel: 'nightly' })
    expect(ui.settings.update_channel).toBe('nightly')
    expect(exists('app-update-reload')).toBe(true)

    // Reopen on release -> Update now runs directly without a second confirm
    ui.setSettings({ ...ui.settings, update_channel: 'release' })
    q('app-update-close').click() // close after success so reload state resets on reopen
    await flushPromises()
    q('settings-open-update').click()
    await flushPromises()

    expect(performAppUpdate).not.toHaveBeenCalled()
    q('app-update-now').click()
    await flushPromises()
    expect(performAppUpdate).toHaveBeenCalledTimes(1)
    expect(performAppUpdate).toHaveBeenCalledWith(false)
    expect(q('app-update-status').textContent).toContain('Successfully updated to 1.4.0')
  })

  it('ModelRootsDialog in standalone saves folder_paths with validated paths and restart notice', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const ui = useUiStore(pinia)
    ui.setSettings({ folder_paths: { loras: ['/models/loraA'], checkpoints: [], unet: [], embeddings: [] } })
    wrapper = mount(ModelRootsDialog, { props: { open: true, standalone: true }, attachTo: document.body, global: { plugins: [pinia] } })
    await flushPromises()

    expect(q('root-manager-item-0').textContent).toBe('/models/loraA')
    q('root-manager-remove-0').click()
    await flushPromises()
    await inputText('root-manager-add-input', '/tmp/new-loras')
    q('root-manager-validate-add').click()
    await flushPromises()
    expect(vi.mocked(validateDirectoryPath).mock.calls[0][0]).toBe('/tmp/new-loras')
    expect(q('root-manager-item-0').textContent).toBe('/tmp/new-loras')

    q('root-manager-save').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      folder_paths: { loras: ['/tmp/new-loras'], checkpoints: [], unet: [], embeddings: [] },
    })
    expect(exists('root-manager-restart-notice')).toBe(true)
  })

  it('ModelRootsDialog in plugin mode saves extra_folder_paths (never conflating host folder_paths)', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const ui = useUiStore(pinia)
    ui.setSettings({ folder_paths: { loras: ['/host/loras'] } as never, extra_folder_paths: { loras: ['/lm/extra'] } })
    wrapper = mount(ModelRootsDialog, { props: { open: true, standalone: false }, attachTo: document.body, global: { plugins: [pinia] } })
    await flushPromises()

    expect(q('root-manager-item-0').textContent).toBe('/lm/extra')
    q('root-manager-remove-0').click()
    await flushPromises()
    q('root-manager-save').click()
    await flushPromises()
    const payload = vi.mocked(saveAppSettings).mock.calls[0][0]
    expect('extra_folder_paths' in payload).toBe(true)
    expect('folder_paths' in payload).toBe(false)
  })

  it('ModelRootsDialog rejects non-directory validation response and blocks checkpoint/unet overlap', async () => {
    vi.mocked(validateDirectoryPath).mockResolvedValueOnce({ success: false, exists: false, is_directory: false, error: 'Path does not exist' })
    const pinia = createPinia()
    setActivePinia(pinia)
    const ui = useUiStore(pinia)
    ui.setSettings({ folder_paths: { loras: [], checkpoints: ['/shared/root'], unet: [], embeddings: [] } })
    wrapper = mount(ModelRootsDialog, { props: { open: true, standalone: true }, attachTo: document.body, global: { plugins: [pinia] } })
    await flushPromises()

    await inputText('root-manager-add-input', '/missing/folder')
    q('root-manager-validate-add').click()
    await flushPromises()
    expect(exists('root-manager-error')).toBe(true)
    expect(saveAppSettings).not.toHaveBeenCalled()

    // Switch to unet tab and check overlap error appears when same root is present in draft
    q('root-manager-tab-checkpoints').click()
    await flushPromises()
    // Trigger overlap via input on unet by adding validated root — simulate programmatic draft via DOM not possible without valid validation, so mock success and switch tab
    vi.mocked(validateDirectoryPath).mockResolvedValue({ success: true, exists: true, is_directory: true })
    q('root-manager-tab-unet').click()
    await flushPromises()
    await inputText('root-manager-add-input', '/shared/root')
    q('root-manager-validate-add').click()
    await flushPromises()
    expect(exists('root-manager-overlap-error')).toBe(true)
    expect(q<HTMLButtonElement>('root-manager-save').disabled).toBe(true)
  })

  it('Library Sidecar card natively saves mode and path and migration dialog Cancel/Confirm behave safely', async () => {
    await mountSettings({ sidecar_storage_mode: 'alongside', sidecar_storage_path: '' })
    q('settings-nav-library').click()
    await flushPromises()

    await selectVal('settings-field-sidecar_storage_mode', 'centralized')
    expect(exists('settings-field-sidecar_storage_path')).toBe(true)
    await inputText('settings-field-sidecar_storage_path', '/tmp/lm-centralized-sidecars')
    q('app-settings-apply').click()
    await flushPromises()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      sidecar_storage_mode: 'centralized',
      sidecar_storage_path: '/tmp/lm-centralized-sidecars',
    })

    // Reopen and test sidecar migration confirm Cancel (zero migrate POSTs)
    await mountSettings({ sidecar_storage_mode: 'alongside' })
    q('settings-nav-library').click()
    await flushPromises()
    q('settings-sidecar-migrate-btn').click()
    await flushPromises()
    expect(exists('sidecar-migrate-dialog')).toBe(true)
    expect(q<HTMLSelectElement>('sidecar-migrate-direction').value).toBe('to_centralized')
    q('sidecar-migrate-cancel').click()
    await flushPromises()
    expect(migrateSidecars).not.toHaveBeenCalled()
    expect(exists('sidecar-migrate-dialog')).toBe(false)

    // Reopen and Confirm -> migrateSidecars called once with force:true
    q('settings-sidecar-migrate-btn').click()
    await flushPromises()
    q('sidecar-migrate-confirm').click()
    await flushPromises()
    expect(migrateSidecars).toHaveBeenCalledTimes(1)
    expect(migrateSidecars).toHaveBeenCalledWith({ direction: 'to_centralized', force: true })
    expect(q('sidecar-migrate-result').textContent).toContain('moved 4')
    q('sidecar-migrate-cancel').click()
    await flushPromises()
  })

  it('HelpDialog standalone Escape emits close once', async () => {
    wrapper = mount(HelpDialog, { props: { open: true }, attachTo: document.body })
    await flushPromises()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})

describe('Batch 4 follow-up updater self-update guard UI', () => {
  it('shows git branch install type and maps a late 403 block into a localized warning without a duplicate error', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: '1.3.4',
      latest_version: '1.4.0',
      update_available: true,
      nightly: false,
      has_git: true,
      git_info: { branch: 'feature/webui-rewrite', short_hash: 'd86ac11' },
    })
    await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-update').click()
    await flushPromises()

    expect(exists('app-update-install-type')).toBe(true)
    expect(q('app-update-install-type').textContent).toContain('Git')
    expect(exists('app-update-commit')).toBe(true)
    expect(q('app-update-commit').textContent).toContain('d86ac11')

    vi.mocked(performAppUpdate).mockRejectedValueOnce(
      Object.assign(new Error("Self-update is disabled on development git branch 'feature/webui-rewrite'."), {
        selfUpdateBlock: { code: 'branch', branch: 'feature/webui-rewrite' },
      }),
    )
    q('app-update-now').click()
    await flushPromises()

    expect(performAppUpdate).toHaveBeenCalledTimes(1)
    expect(q('app-update-self-update-block').textContent).toContain('feature/webui-rewrite')
    expect(exists('app-update-error')).toBe(false)
    expect(q<HTMLButtonElement>('app-update-now').disabled).toBe(true)
  })

  it('shows ZIP package install type for non-git installations', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: '1.3.4',
      latest_version: '1.3.4',
      update_available: false,
      has_git: false,
    })
    await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-update').click()
    await flushPromises()
    expect(q('app-update-install-type').textContent).toContain('ZIP package')
  })
})


describe('Updater nightly display regressions', () => {
  const nightlyBase = {
    success: true,
    current_version: 'v1.3.4',
    update_available: false,
    nightly: true,
    behind_by: 0,
    commit_date: '2026-07-28',
    has_git: true,
    git_info: { branch: 'main', short_hash: '8888888', commit_date: '2026-07-27' },
    changelog: ['latest commit'],
    releases: [
      {
        version: 'v3.0.0',
        is_latest: true,
        published_at: '2026-07-20T00:00:00Z',
        changelog: ['Feature A'],
      },
    ],
  }

  async function openUpdateDialog(initial: Record<string, unknown> = {}) {
    await mountSettings(initial)
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-update').click()
    await flushPromises()
  }

  it('shows nightly status against main and hides changelog when up to date', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      ...nightlyBase,
      latest_version: 'main-8888888',
    } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>)
    await openUpdateDialog({ update_channel: 'nightly' })

    expect(q('app-update-latest-label').textContent).toBe('Latest main')
    expect(q('app-update-latest-version').textContent).toBe('8888888 · 2026-07-28')
    expect(q('app-update-install-type').textContent).toContain('Git')
    expect(q('app-update-commit').textContent).toContain('8888888')
    expect(q('app-update-commit').textContent).toContain('2026-07-27')
    expect(exists('app-update-uptodate-badge')).toBe(true)
    expect(exists('app-update-now')).toBe(false)
    expect(exists('app-update-footer')).toBe(false)
    // Never repeat the tip commit (often a bundle rebuild) as release notes.
    expect(exists('app-update-changelog')).toBe(false)
    expect(exists('app-update-github-link')).toBe(false)
  })

  it('shows recent main commits when nightly is up to date', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      ...nightlyBase,
      latest_version: 'main-8888888',
      recent_commits: [
        { hash: '8888888', subject: 'fix: newest change', date: '2026-07-28' },
        { hash: '7777777', subject: 'feat: earlier change', date: '2026-07-27' },
      ],
    } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>)
    await openUpdateDialog({ update_channel: 'nightly' })

    expect(q('app-update-changelog-heading').textContent).toBe('Recent changes on main')
    expect(exists('app-update-recent-commits')).toBe(true)
    const list = q('app-update-recent-commits')
    expect(list.textContent).toContain('fix: newest change')
    expect(list.textContent).toContain('8888888')
    expect(list.textContent).toContain('2026-07-27')
    expect(list.querySelectorAll('li').length).toBe(2)
    expect(exists('app-update-uptodate-badge')).toBe(true)
    expect(q<HTMLAnchorElement>('app-update-github-link').href).toBe('https://github.com/willmiao/ComfyUI-Lora-Manager/commits/main')
    expect(q('app-update-changelog').textContent).not.toContain('Feature A')
  })

  it('treats a local-ahead nightly checkout as up to date without a changelog', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      ...nightlyBase,
      latest_version: 'main-ee03f66',
      update_available: false,
      behind_by: 0,
      commit_date: '2026-12-28',
      changelog: [],
      git_info: { branch: 'main', short_hash: '79f7eec', commit_date: '2026-12-28' },
    } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>)
    await openUpdateDialog({ update_channel: 'nightly' })

    expect(q('app-update-latest-version').textContent).toBe('ee03f66 · 2026-12-28')
    expect(exists('app-update-uptodate-badge')).toBe(true)
    expect(exists('app-update-available-badge')).toBe(false)
    expect(exists('app-update-now')).toBe(false)
    expect(exists('app-update-changelog')).toBe(false)
    expect(q('app-update-commit').textContent).toContain('79f7eec')
  })

  it('reports commits behind main with compare link and enables Update now', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      ...nightlyBase,
      latest_version: 'main-9999999',
      update_available: true,
      behind_by: 3,
      commit_date: '2026-07-29',
      changelog: ['commit one'],
    } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>)
    await openUpdateDialog({ update_channel: 'nightly' })

    expect(q('app-update-latest-version').textContent).toBe('9999999 · 2026-07-29')
    expect(exists('app-update-available-badge')).toBe(true)
    expect(q('app-update-available-badge').textContent).toBe('3 commits behind main')
    expect(q<HTMLButtonElement>('app-update-now').disabled).toBe(false)
    expect(q('app-update-changelog').textContent).toContain('commit one')
    expect(q('app-update-changelog').textContent).not.toContain('Feature A')
    const link = q<HTMLAnchorElement>('app-update-github-link')
    expect(link.href).toBe('https://github.com/willmiao/ComfyUI-Lora-Manager/compare/8888888...9999999')
  })

  it('hides the changelog when every pending nightly commit is an artifact rebuild', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      ...nightlyBase,
      latest_version: 'main-9999999',
      update_available: true,
      behind_by: 1,
      commit_date: '2026-07-29',
      changelog: [],
    } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>)
    await openUpdateDialog({ update_channel: 'nightly' })

    expect(exists('app-update-available-badge')).toBe(true)
    expect(exists('app-update-changelog')).toBe(false)
  })

  it('hides stable release notes when nightly commit delta is unavailable', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      ...nightlyBase,
      latest_version: 'main-9999999',
      update_available: true,
      behind_by: 0,
      has_git: false,
      changelog: [],
    } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>)
    await openUpdateDialog({ update_channel: 'nightly' })

    expect(exists('app-update-changelog')).toBe(false)
    expect(q('app-update-latest-version').textContent).not.toContain('Up to date')
    expect(exists('app-update-available-badge')).toBe(true)
    expect(exists('app-update-uptodate-badge')).toBe(false)
    expect(q<HTMLButtonElement>('app-update-now').disabled).toBe(false)
    expect(exists('app-update-github-link')).toBe(false)
  })

  it('omits the redundant update footer when up to date', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.3.4',
      update_available: false,
      nightly: false,
      has_git: false,
    })
    await openUpdateDialog()

    expect(q('app-update-latest-version').textContent).toBe('v1.3.4')
    expect(exists('app-update-uptodate-badge')).toBe(true)
    expect(exists('app-update-now')).toBe(false)
    expect(exists('app-update-footer')).toBe(false)
  })

  it('toggles update notifications from the version summary and persists the preference', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.3.4',
      update_available: false,
      nightly: false,
      has_git: false,
    })
    await openUpdateDialog()
    const toggle = q('app-update-notifications')
    expect(toggle.getAttribute('role')).toBe('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('true')

    toggle.click()
    await flushPromises()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(localStorage.getItem('lora_manager_show_update_notifications')).toBe('false')

    toggle.click()
    await flushPromises()
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(localStorage.getItem('lora_manager_show_update_notifications')).toBe('true')
  })

  it('runs release updates directly from Update now and pins progress and restart guidance above the scroller', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.3.5',
      update_available: true,
      nightly: false,
      has_git: true,
      git_info: { branch: 'main', short_hash: 'abc1234' },
    })
    let finishUpdate: ((value: { success: boolean; message: string; new_version: string }) => void) | null = null
    vi.mocked(performAppUpdate).mockImplementationOnce(() => new Promise((resolve) => {
      finishUpdate = resolve
    }))
    await openUpdateDialog()

    q('app-update-now').click()
    await flushPromises()

    expect(performAppUpdate).toHaveBeenCalledTimes(1)
    expect(exists('app-update-confirm-update')).toBe(false)
    expect(q('app-update-progress').textContent).toContain('Updating')
    expect(exists('app-update-available-badge')).toBe(false)
    expect(exists('app-update-uptodate-badge')).toBe(false)
    expect(exists('app-update-now')).toBe(false)
    expect(q<HTMLButtonElement>('app-update-close').disabled).toBe(true)
    expect(q<HTMLButtonElement>('app-update-notifications').disabled).toBe(true)
    expect(q<HTMLButtonElement>('app-update-channel-release').disabled).toBe(true)
    expect(q<HTMLButtonElement>('app-update-cancel').disabled).toBe(true)

    finishUpdate!({ success: true, message: 'Successfully updated to v1.3.5', new_version: 'v1.3.5' })
    await flushPromises()

    expect(q('app-update-current-version').textContent).toBe('v1.3.5')
    expect(exists('app-update-updated-badge')).toBe(true)
    expect(exists('app-update-available-badge')).toBe(false)
    const status = q('app-update-status')
    expect(status.textContent).toContain('Successfully updated to v1.3.5')
    expect(status.textContent).toContain('restart ComfyUI or LoRA Manager')
    expect(status.textContent).toContain('reload your browser')
    const scroller = document.querySelector('[data-testid="app-update-dialog"] .overflow-y-auto')!
    expect(scroller.contains(status)).toBe(false)
    expect(exists('app-update-reload')).toBe(true)
  })

  it('shows backend git failure details in a fixed alert above the scroller and keeps Update now retryable', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.3.5',
      update_available: true,
      nightly: false,
      has_git: true,
    })
    vi.mocked(performAppUpdate).mockRejectedValueOnce(new Error('git fetch failed: network timeout'))
    await openUpdateDialog()

    q('app-update-now').click()
    await flushPromises()

    const error = q('app-update-error')
    expect(error.textContent).toBe('git fetch failed: network timeout')
    expect(document.querySelector('[data-testid="app-update-dialog"] .overflow-y-auto')!.contains(error)).toBe(false)
    expect(q<HTMLButtonElement>('app-update-now').disabled).toBe(false)
    expect(exists('app-update-available-badge')).toBe(false)
  })

  it('surfaces self-update block reasons from check-updates upfront and disables Update now', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.3.5',
      update_available: true,
      nightly: false,
      has_git: true,
      self_update_block: { code: 'branch', branch: 'feature/demo' },
    } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>)
    await openUpdateDialog()

    expect(q('app-update-self-update-block').textContent).toContain('feature/demo')
    expect(q<HTMLButtonElement>('app-update-now').disabled).toBe(true)
    q('app-update-now').click()
    await flushPromises()
    expect(performAppUpdate).not.toHaveBeenCalled()
  })

  it('keeps local install facts visible when a channel check fails', async () => {
    vi.mocked(checkAppUpdates).mockImplementation(async (nightly: boolean) => {
      if (nightly) {
        return {
          success: false,
          error: 'GitHub compare API rate limit exceeded',
          current_version: 'v1.3.4',
          has_git: true,
          git_info: { branch: 'main', short_hash: 'abc1234', commit_date: '2026-01-01' },
          self_update_block: null,
        } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>
      }
      return {
        success: true,
        current_version: 'v1.3.4',
        latest_version: 'v1.3.4',
        update_available: false,
        nightly: false,
        has_git: true,
        git_info: { branch: 'main', short_hash: 'abc1234', commit_date: '2026-01-01' },
      } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>
    })
    await openUpdateDialog()

    q('app-update-channel-nightly').click()
    await flushPromises()

    expect(q('app-update-current-version').textContent).toBe('v1.3.4')
    expect(q('app-update-latest-version').textContent).toBe('—')
    expect(q('app-update-commit').textContent).toContain('abc1234')
    expect(q('app-update-error').textContent).toContain('rate limit')
    expect(q<HTMLButtonElement>('app-update-switch-channel').disabled).toBe(false)
  })
})

describe('Update recap persisted after updating', () => {
  async function openUpdateDialog(initial: Record<string, unknown> = {}) {
    await mountSettings(initial)
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-update').click()
    await flushPromises()
  }

  it('stores only newer releases for a release update', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.4',
      latest_version: 'v1.3.5',
      update_available: true,
      nightly: false,
      has_git: true,
      git_info: { branch: 'detached', short_hash: 'abc1234' },
      changelog: ['**New** feature'],
      releases: [
        { version: 'v1.3.5', is_latest: true, published_at: '2026-12-20T10:00:00Z', changelog: ['**New** feature'] },
        { version: 'v1.3.4', is_latest: false, published_at: '2026-12-10T10:00:00Z', changelog: ['Previous feature'] },
        { version: 'v1.3.3', is_latest: false, published_at: '2026-12-01T10:00:00Z', changelog: ['Older feature'] },
      ],
    })
    vi.mocked(performAppUpdate).mockResolvedValueOnce({
      success: true,
      message: 'Successfully updated to v1.3.5',
      new_version: 'v1.3.5',
      previous_version: 'v1.3.4',
    })
    await openUpdateDialog()

    q('app-update-now').click()
    await flushPromises()

    const raw = localStorage.getItem('lora_manager_pending_update_recap')
    expect(raw).toBeTruthy()
    const recap = JSON.parse(raw!)
    expect(recap.channel).toBe('release')
    expect(recap.fromVersion).toBe('v1.3.4')
    expect(recap.toVersion).toBe('v1.3.5')
    expect(recap.groups).toHaveLength(1)
    expect(recap.groups[0].version).toBe('v1.3.5')
    expect(recap.groups[0].items).toEqual(['**New** feature'])
    expect(recap.githubUrl).toBe('https://github.com/willmiao/ComfyUI-Lora-Manager/releases/tag/v1.3.5')
    expect(exists('app-update-reload')).toBe(true)
  })

  it('stores the pending nightly commits shown before a channel switch', async () => {
    vi.mocked(checkAppUpdates).mockImplementation(async (nightly: boolean) => {
      if (nightly) {
        return {
          success: true,
          current_version: 'v1.3.4',
          latest_version: 'main-9999999',
          update_available: true,
          nightly: true,
          behind_by: 2,
          commit_date: '2026-07-29',
          changelog: ['feat: pending change'],
          has_git: true,
          git_info: { branch: 'detached', short_hash: 'abc1234' },
        } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>
      }
      return {
        success: true,
        current_version: 'v1.3.4',
        latest_version: 'v1.3.4',
        update_available: false,
        nightly: false,
        has_git: true,
      }
    })
    vi.mocked(switchAppChannel).mockResolvedValueOnce({
      success: true,
      new_version: 'main-9999999',
      previous_version: 'v1.3.4',
    })
    await openUpdateDialog()

    q('app-update-channel-nightly').click()
    await flushPromises()
    q('app-update-switch-channel').click()
    await flushPromises()

    const confirmButton = q<HTMLButtonElement>('app-update-channel-confirm-accept')
    expect(confirmButton.textContent).toBe('Confirm switch')
    expect(exists('app-update-switch-channel')).toBe(false)
    expect(exists('app-update-confirm-channel')).toBe(false)
    const cancelButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="app-update-dialog"] button'))
      .filter((el) => el.textContent?.trim() === 'Cancel')
    expect(cancelButtons).toHaveLength(1)
    expect(cancelButtons[0].getAttribute('data-testid')).toBe('app-update-cancel')

    cancelButtons[0].click()
    await flushPromises()
    expect(exists('app-update-channel-confirm-accept')).toBe(false)
    expect(exists('app-update-switch-channel')).toBe(true)

    q('app-update-switch-channel').click()
    await flushPromises()
    q('app-update-channel-confirm-accept').click()
    await flushPromises()

    const raw = localStorage.getItem('lora_manager_pending_update_recap')
    expect(raw).toBeTruthy()
    const recap = JSON.parse(raw!)
    expect(recap.channel).toBe('nightly')
    expect(recap.fromVersion).toBe('v1.3.4')
    expect(recap.toVersion).toBe('main-9999999')
    expect(recap.groups).toHaveLength(1)
    expect(recap.groups[0].version).toBe('9999999')
    expect(recap.groups[0].nightly).toBe(true)
    expect(recap.groups[0].items).toEqual(['feat: pending change'])
    expect(recap.githubUrl).toBe('https://github.com/willmiao/ComfyUI-Lora-Manager/compare/abc1234...9999999')
  })
})


describe('Updater changelog array rendering regression', () => {
  it('renders changelog safely when backend returns changelog as a string array', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: '1.3.4',
      latest_version: '1.4.0',
      update_available: true,
      has_git: true,
      git_info: { branch: 'main', short_hash: 'abc1234' },
      changelog: ['Feature one', 'Bugfix two'],
    })
    await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-update').click()
    await flushPromises()
    expect(exists('app-update-dialog')).toBe(true)
    expect(q('app-update-changelog').textContent).toContain('Feature one')
    expect(q('app-update-changelog').textContent).toContain('Bugfix two')
    expect(q('app-update-changelog').querySelectorAll('li').length).toBe(2)
    expect(q('app-update-commit').textContent).toContain('abc1234')
  })

  it('renders multi-release markdown changelog with bold strong tags, Latest badge and XSS sanitization', async () => {
    vi.mocked(checkAppUpdates).mockResolvedValue({
      success: true,
      current_version: 'v1.3.3',
      latest_version: 'v1.3.4',
      update_available: true,
      has_git: false,
      changelog: ['**New** first'],
      releases: [
        {
          version: 'v1.3.4',
          is_latest: true,
          published_at: '2026-12-20T10:00:00Z',
          changelog: ['**Trigger-word meanings** -- Toggle meanings', 'Use `<lora:x>` syntax <script>window.__pwned=1</script>'],
        },
        {
          version: 'v1.3.3',
          is_latest: false,
          published_at: '2026-12-10T10:00:00Z',
          changelog: ['Stage schedules'],
        },
      ],
    } as unknown as Awaited<ReturnType<typeof checkAppUpdates>>)
    await mountSettings()
    q('settings-nav-about').click()
    await flushPromises()
    q('settings-open-update').click()
    await flushPromises()

    const box = q('app-update-changelog')
    expect(box.querySelectorAll('section').length).toBe(2)
    expect(exists('app-update-release-0')).toBe(true)
    expect(exists('app-update-release-1')).toBe(true)
    expect(box.textContent).toContain('Latest')
    expect(box.textContent).toContain('v1.3.4')
    // **bold** rendered as real <strong> tags, no literal ** asterisks remain for that item
    const firstStrong = box.querySelector('li strong')
    expect(firstStrong).not.toBeNull()
    expect(firstStrong!.textContent).toBe('Trigger-word meanings')
    // <script> stripped, angle brackets in <lora:x> kept as literal text not element
    expect(box.querySelector('script')).toBeNull()
    expect(box.textContent).toContain('<lora:x>')
    expect((window as unknown as Record<string, unknown>).__pwned).toBeUndefined()
  })
})
