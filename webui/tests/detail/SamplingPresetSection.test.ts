import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const apiMocks = vi.hoisted(() => ({
  fetchSamplingPresets: vi.fn(),
  saveCustomSamplingPreset: vi.fn(),
  saveSamplingPresetOverrides: vi.fn(),
  loadSamplingPresetOptions: vi.fn(),
}))

vi.mock('@/api/samplingPresets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/samplingPresets')>()
  return {
    ...actual,
    fetchSamplingPresets: apiMocks.fetchSamplingPresets,
    saveCustomSamplingPreset: apiMocks.saveCustomSamplingPreset,
    saveSamplingPresetOverrides: apiMocks.saveSamplingPresetOverrides,
    loadSamplingPresetOptions: apiMocks.loadSamplingPresetOptions,
  }
})

import SamplingPresetSection from '@/features/detail/components/SamplingPresetSection.vue'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

const FILE = '/models/checkpoints/sdxl.safetensors'

function serverResponse(overrides: Record<string, unknown> = {}, custom: Record<string, unknown> | null = null) {
  const inferred = { steps: 28, cfg: 5.5, sampler: 'euler_ancestral', scheduler: 'karras' }
  return {
    success: true,
    file_path: FILE,
    recommended: {
      values: { ...inferred, ...overrides },
      inferred,
      overrides,
      status: 'available',
      example_count: 12,
    },
    custom,
  }
}

let wrapper: VueWrapper | null = null

async function mountSection(overrides: Record<string, unknown> = {}, custom: Record<string, unknown> | null = null) {
  apiMocks.fetchSamplingPresets.mockResolvedValue(serverResponse(overrides, custom))
  apiMocks.loadSamplingPresetOptions.mockResolvedValue({ samplers: ['euler_ancestral', 'dpmpp_2m'], schedulers: ['karras', 'normal'] })
  wrapper = mount(SamplingPresetSection, {
    props: { filePath: FILE, subType: 'checkpoint' },
    global: { plugins: [createPinia()] },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setActivePinia(createPinia())
  setI18nMessagesForTests('en', {}, enCatalog as Record<string, unknown>)
  for (const fn of Object.values(apiMocks)) fn.mockReset()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('SamplingPresetSection', () => {
  it('loads recommended values with low-hierarchy source subtitle and clean action labels', async () => {
    const w = await mountSection()
    expect(apiMocks.fetchSamplingPresets).toHaveBeenCalledWith(FILE)
    expect((w.get('[data-testid="sampling-field-steps"]').element as HTMLInputElement).value).toBe('28')
    expect((w.get('[data-testid="sampling-field-cfg"]').element as HTMLInputElement).value).toBe('5.5')

    const source = w.get('[data-testid="sampling-source-text"]')
    expect(source.text()).toBe('Inferred from sampling metadata in 12 example images')
    expect(source.classes()).toContain('lm-t-label')
    // Subtitle sits between header and fields grid.
    const header = w.get('h2').element
    expect(header.compareDocumentPosition(source.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(source.element.compareDocumentPosition(w.get('[data-testid="sampling-field-steps"]').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(w.find('[data-testid="sampling-restore-all"]').exists()).toBe(false)
    expect(w.get('[data-testid="sampling-save"]').text()).toBe('Save')
    expect(w.get('[data-testid="sampling-send"]').text()).toBe('Send to workflow')
    expect((w.get('[data-testid="sampling-save"]').element as HTMLButtonElement).disabled).toBe(true)
  })

  it('saves recommended overrides and reverts unsaved field edits with per-field reset', async () => {
    apiMocks.saveSamplingPresetOverrides.mockResolvedValue(serverResponse({ steps: 26 }))
    const w = await mountSection({ steps: 30 })
    // Saved override 30 has restore icon; editing draft away from saved 30 also shows reset icon.
    expect(w.find('[data-testid="sampling-restore-steps"]').exists()).toBe(true)
    await w.get('[data-testid="sampling-field-steps"]').setValue('26')
    expect((w.get('[data-testid="sampling-save"]').element as HTMLButtonElement).disabled).toBe(false)

    // Unsaved edit resets back to saved value 30 without an API call.
    await w.get('[data-testid="sampling-restore-steps"]').trigger('click')
    expect((w.get('[data-testid="sampling-field-steps"]').element as HTMLInputElement).value).toBe('30')
    expect(apiMocks.saveSamplingPresetOverrides).not.toHaveBeenCalled()

    await w.get('[data-testid="sampling-field-steps"]').setValue('26')
    await w.get('[data-testid="sampling-save"]').trigger('click')
    await flushPromises()
    expect(apiMocks.saveSamplingPresetOverrides).toHaveBeenCalledWith(FILE, { overrides: { steps: 26 } })
  })

  it('restores a single overridden field via restore button and save', async () => {
    apiMocks.saveSamplingPresetOverrides.mockResolvedValue(serverResponse())
    const w = await mountSection({ steps: 30 })
    expect(w.find('[data-testid="sampling-restore-steps"]').exists()).toBe(true)
    await w.get('[data-testid="sampling-restore-steps"]').trigger('click')
    expect((w.get('[data-testid="sampling-field-steps"]').element as HTMLInputElement).value).toBe('28')
    await w.get('[data-testid="sampling-save"]').trigger('click')
    await flushPromises()
    expect(apiMocks.saveSamplingPresetOverrides).toHaveBeenCalledWith(FILE, { overrides: { steps: null } })
  })

  it('saves custom preset in Custom mode without source subtitle and emits Send payload', async () => {
    apiMocks.saveCustomSamplingPreset.mockResolvedValue(serverResponse({}, { steps: 40, cfg: 6, sampler: 'dpmpp_2m', scheduler: 'normal' }))
    const w = await mountSection({}, { steps: 35, cfg: 6, sampler: 'dpmpp_2m', scheduler: 'normal' })
    await w.get('[data-testid="sampling-mode-custom"]').trigger('click')
    expect(w.find('[data-testid="sampling-source-text"]').exists()).toBe(false)
    expect((w.get('[data-testid="sampling-field-steps"]').element as HTMLInputElement).value).toBe('35')
    await w.get('[data-testid="sampling-field-steps"]').setValue('40')
    await w.get('[data-testid="sampling-save"]').trigger('click')
    await flushPromises()
    expect(apiMocks.saveCustomSamplingPreset).toHaveBeenCalledWith(FILE, {
      steps: 40,
      cfg: 6,
      sampler: 'dpmpp_2m',
      scheduler: 'normal',
    })

    await w.get('[data-testid="sampling-send"]').trigger('click')
    const sent = w.emitted('send')
    expect(sent).toHaveLength(1)
    expect(sent![0]![0]).toEqual({ steps: 40, cfg: 6, sampler: 'dpmpp_2m', scheduler: 'normal' })
  })

  it('keeps unsaved drafts per mode when switching Recommended and Custom', async () => {
    const w = await mountSection()
    await w.get('[data-testid="sampling-field-steps"]').setValue('26')
    await w.get('[data-testid="sampling-mode-custom"]').trigger('click')
    await w.get('[data-testid="sampling-field-steps"]').setValue('45')
    await w.get('[data-testid="sampling-mode-recommended"]').trigger('click')

    expect((w.get('[data-testid="sampling-field-steps"]').element as HTMLInputElement).value).toBe('26')
    expect((w.get('[data-testid="sampling-save"]').element as HTMLButtonElement).disabled).toBe(false)

    await w.get('[data-testid="sampling-mode-custom"]').trigger('click')
    expect((w.get('[data-testid="sampling-field-steps"]').element as HTMLInputElement).value).toBe('45')
  })

  it('disables Send with a reason tooltip when all values are empty', async () => {
    apiMocks.fetchSamplingPresets.mockResolvedValueOnce({
      ...serverResponse(),
      recommended: { values: {}, inferred: {}, overrides: {}, status: 'no_sampling_metadata', example_count: 9 },
    })
    const w = await mountSection()
    expect(w.get('[data-testid="sampling-source-text"]').text()).toBe('Example images do not contain sampling parameters')
    const send = w.get('[data-testid="sampling-send"]').element as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(send.getAttribute('title')).toBe('No sampling parameters to send')
    for (const field of ['steps', 'cfg', 'sampler', 'scheduler']) {
      expect(w.find(`[data-testid="sampling-restore-${field}"]`).exists()).toBe(false)
    }
    expect((w.get('[data-testid="sampling-save"]').element as HTMLButtonElement).disabled).toBe(true)
  })
})
