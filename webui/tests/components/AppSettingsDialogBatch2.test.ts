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
import { fetchMetadataArchiveStatus, fetchPriorityTagSuggestions, fetchRootList, removeMetadataArchive, startMetadataArchiveDownload } from '@/api/settingsExtras'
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

async function mountOrg(initial: Record<string, unknown> = {}) {
  if (wrapper) wrapper.unmount()
  document.body.innerHTML = ''
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore(pinia)
  ui.setSettings({ language: 'en', standalone_mode: true, ...initial })
  wrapper = mount(AppSettingsDialog, { props: { open: true }, attachTo: document.body, global: { plugins: [pinia] } })
  await flushPromises()
  q('settings-nav-organization').click()
  await flushPromises()
  const orgToggle = q('settings-advanced-toggle-organization')
  if (orgToggle.getAttribute('aria-expanded') === 'false') orgToggle.click()
  await flushPromises()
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
async function save() {
  q('app-settings-apply').click()
  await flushPromises()
}

beforeEach(() => {
  localStorage.clear()
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  vi.mocked(saveAppSettings).mockReset().mockResolvedValue({ success: true })
  vi.mocked(fetchSettings).mockReset().mockResolvedValue({ success: true, settings: {} as never })
  vi.mocked(fetchLlmModels).mockReset().mockResolvedValue({ success: true, models: [] })
  vi.mocked(fetchLoraRoots).mockReset().mockResolvedValue({ roots: [] })
  vi.mocked(fetchBaseModels).mockReset().mockResolvedValue([{ name: 'Flux.1 D' }, { name: 'SDXL 1.0' }])
  vi.mocked(fetchVersionInfo).mockReset().mockResolvedValue({ success: true, version: '1.3.4' })
  vi.mocked(openSettingsLocation).mockReset().mockResolvedValue({ success: true })
  vi.mocked(openComfyUISettingsNative).mockReset().mockResolvedValue('existing')
  vi.mocked(loadI18n).mockReset().mockResolvedValue(undefined)
  vi.mocked(assignLocation).mockReset()
  vi.mocked(fetchRootList).mockReset().mockImplementation(async (kind: string) => [`/roots/${kind}-1`, `/roots/${kind}-2`])
  vi.mocked(fetchPriorityTagSuggestions).mockReset().mockResolvedValue(['character', 'concept', 'style'])
  vi.mocked(fetchMetadataArchiveStatus).mockReset().mockResolvedValue({ isAvailable: false, isEnabled: false })
  vi.mocked(removeMetadataArchive).mockReset().mockResolvedValue(undefined)
  vi.mocked(startMetadataArchiveDownload).mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('Batch 2 native Organization editors', () => {
  it('edits filename templates natively preserving other type keys and removing all 6 icon bridges', async () => {
    await mountOrg({ download_filename_templates: { lora: '', workflow: '{model_name}' } })
    expect(exists('settings-edit-filename-lora')).toBe(false)
    expect(exists('settings-edit-filename-checkpoint')).toBe(false)
    expect(exists('settings-edit-filename-embedding')).toBe(false)
    expect(exists('settings-edit-pathtemplate-lora')).toBe(false)
    expect(exists('settings-edit-pathtemplate-checkpoint')).toBe(false)
    expect(exists('settings-edit-pathtemplate-embedding')).toBe(false)
    expect(document.querySelectorAll('[data-testid="settings-panel-organization"] a[href*="ui=legacy"]').length).toBe(0)

    await inputText('settings-field-filename_tpl_lora', '{base_model}-{model_name}')
    await inputText('settings-field-filename_tpl_checkpoint', '{hash_short}_{model_name}')
    expect(q('settings-unsaved-count').textContent).toContain('2 unsaved')
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      download_filename_templates: {
        workflow: '{model_name}',
        lora: '{base_model}-{model_name}',
        checkpoint: '{hash_short}_{model_name}',
        embedding: '',
      },
    })
  })

  it('placeholder chips insert into focused template row with cursor position awareness', async () => {
    await mountOrg({ download_filename_templates: { lora: '{author}-' } })
    q('settings-field-filename_tpl_lora').focus()
    await inputText('settings-field-filename_tpl_lora', 'prefix-suffix')
    // place cursor right after 'prefix'
    const el = q<HTMLInputElement>('settings-field-filename_tpl_lora')
    el.focus()
    el.setSelectionRange(6, 6)
    q('settings-filename-ph-0').click() // {model_name}
    await flushPromises()
    expect(q<HTMLInputElement>('settings-field-filename_tpl_lora').value).toBe('prefix{model_name}-suffix')
  })

  it('rejects invalid filename characters client-side and disables Save', async () => {
    await mountOrg()
    await inputText('settings-field-filename_tpl_lora', 'bad/name')
    expect(exists('settings-filename-tpl-error')).toBe(true)
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
    await save()
    expect(saveAppSettings).not.toHaveBeenCalled()
  })

  it('path preset dropdown and custom path template save merged dict and block traversal client-side', async () => {
    await mountOrg({ download_path_templates: { other: '{base_model}' } })
    await selectVal('settings-path-preset-lora', '{author}/{first_tag}')
    expect(q<HTMLInputElement>('settings-field-path_tpl_lora').value).toBe('{author}/{first_tag}')
    await inputText('settings-field-path_tpl_checkpoint', '{base_model}/custom')
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      download_path_templates: {
        other: '{base_model}',
        lora: '{author}/{first_tag}',
        checkpoint: '{base_model}/custom',
        embedding: '{base_model}/{first_tag}',
      },
    })

    await mountOrg()
    await inputText('settings-field-path_tpl_embedding', 'base/../escape')
    expect(exists('settings-path-tpl-error')).toBe(true)
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)
  })

  it('priority tags tabs, suggestion chips and validation work then save strings per model type', async () => {
    await mountOrg({ priority_tags: { lora: 'character' } })
    expect(q<HTMLTextAreaElement>('settings-field-priority_tags').value).toBe('character')
    q('settings-pt-sug-character').click() // duplicate canonical suggestion -> error!
    await flushPromises()
    // appendPrioritySuggestion appends to current text -> now 'character, character' -> duplicate error
    expect(exists('settings-pt-error')).toBe(true)
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)

    await inputText('settings-field-priority_tags', 'character(char), style')
    q('settings-pt-tab-checkpoint').click()
    await flushPromises()
    await inputText('settings-field-priority_tags', 'realistic')
    q('settings-pt-tab-lora').click()
    await flushPromises()
    expect(exists('settings-pt-error')).toBe(false)
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      priority_tags: { lora: 'character(char), style', checkpoint: 'realistic', embedding: '' },
    })
  })

  it('priority tag suggestion chips list suggestions from API when no duplicates', async () => {
    await mountOrg({ priority_tags: { lora: 'concept' } })
    expect(exists('settings-pt-sug-concept')).toBe(true)
    q('settings-pt-sug-character').click()
    await flushPromises()
    expect(q<HTMLTextAreaElement>('settings-field-priority_tags').value).toBe('concept, character')
    expect(exists('settings-pt-error')).toBe(false)
  })

  it('base model path mappings add/remove rows, validate folder names and save dict', async () => {
    await mountOrg({ base_model_path_mappings: { 'Flux.1 D': 'flux' } })
    expect(q<HTMLInputElement>('settings-mapping-from-0').value).toBe('Flux.1 D')
    q('settings-mapping-add').click()
    await flushPromises()
    await inputText('settings-mapping-from-1', 'SDXL 1.0')
    await inputText('settings-mapping-to-1', 'sdxl')
    await save()
    expect(vi.mocked(saveAppSettings).mock.calls[0][0]).toEqual({
      base_model_path_mappings: { 'Flux.1 D': 'flux', 'SDXL 1.0': 'sdxl' },
    })

    await mountOrg({ base_model_path_mappings: { Flux: 'bad/nested' } })
    expect(exists('settings-mapping-error')).toBe(true)
    expect(q<HTMLButtonElement>('app-settings-apply').disabled).toBe(true)

    await mountOrg({ base_model_path_mappings: { Flux: 'flux' } })
    q('settings-mapping-add').click()
    await flushPromises()
    await inputText('settings-mapping-from-1', 'Flux')
    await inputText('settings-mapping-to-1', 'other')
    expect(exists('settings-mapping-error')).toBe(true)
  })

  it('download root rules editor manages order, match types and roots and saves full dict', async () => {
    await mountOrg()
    expect(exists('settings-field-download_root_rules')).toBe(true)
    // Add two rules: base_model and tag
    q('settings-rr-add-base_model').click()
    await flushPromises()
    q('settings-rr-add-tag').click()
    await flushPromises()
    // both pre-filled with default root /roots/loras-1, fill match values
    expect(exists('settings-rr-error')).toBe(true) // match empty so error present
    await inputText('settings-rr-match-0', 'Flux.1 D, SDXL 1.0')
    await inputText('settings-rr-match-1', 'anime, style')
    expect(exists('settings-rr-error')).toBe(false)

    // Move tag rule (index 1) above base_model rule (index 0)
    q('settings-rr-down-0').click() // swap 0 down -> tag first
    await flushPromises()
    expect(q<HTMLInputElement>('settings-rr-match-0').value).toBe('anime, style')
    await selectVal('settings-rr-root-0', '/roots/loras-2')

    // Switch to checkpoints tab and add one rule -> independent group
    q('settings-rr-tab-checkpoints').click()
    await flushPromises()
    q('settings-rr-add-tag').click()
    await flushPromises()
    await inputText('settings-rr-match-0', 'illustrious')
    await save()

    const payload = vi.mocked(saveAppSettings).mock.calls[0][0]
    expect(Object.keys(payload)).toEqual(['download_root_rules'])
    const rr = (payload.download_root_rules as Record<string, unknown[]>).loras
    expect(rr).toHaveLength(2)
    expect((rr[0] as Record<string, unknown>).match).toEqual(['anime', 'style'])
    expect((rr[0] as Record<string, unknown>).root).toBe('/roots/loras-2')
    expect((rr[1] as Record<string, unknown>).match).toEqual(['Flux.1 D', 'SDXL 1.0'])
    const ckpt = (payload.download_root_rules as Record<string, unknown[]>).checkpoints
    expect(ckpt).toHaveLength(1)
  })

  it('surfaces server pre-validation error inline and keeps dialog open with draft intact', async () => {
    vi.mocked(saveAppSettings).mockRejectedValueOnce(new Error('download_path_templates.lora: invalid placeholder {bad}'))
    await mountOrg()
    await inputText('settings-field-path_tpl_lora', '{author}')
    await save()
    expect(exists('app-settings-error')).toBe(true)
    expect(q('app-settings-error').textContent).toContain('download_path_templates.lora')
    expect(q<HTMLInputElement>('settings-field-path_tpl_lora').value).toBe('{author}')
    expect(exists('app-settings-dialog')).toBe(true)
  })
})
