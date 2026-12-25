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
  it('loads recommended values and shows inferred example count source', async () => {
    const w = await mountSection()
    expect(apiMocks.fetchSamplingPresets).toHaveBeenCalledWith(FILE)
    expect((w.get('[data-testid="sampling-field-steps"]').element as HTMLInputElement).value).toBe('28')
    expect((w.get('[data-testid="sampling-field-cfg"]').element as HTMLInputElement).value).toBe('5.5')
    expect(w.get('[data-testid="sampling-source-text"]').text()).toContain('12 example images')
    expect((w.get('[data-testid="sampling-save"]').element as HTMLButtonElement).disabled).toBe(true)
  })

  it('saves recommended overrides on edited field and supports restore-all reset', async () => {
    apiMocks.saveSamplingPresetOverrides.mockResolvedValue(serverResponse({ steps: 26 }))
    const w = await mountSection({ steps: 30 })
    // Edit steps field away from inferred 28
    await w.get('[data-testid="sampling-field-steps"]').setValue('26')
    expect((w.get('[data-testid="sampling-save"]').element as HTMLButtonElement).disabled).toBe(false)
    await w.get('[data-testid="sampling-save"]').trigger('click')
    await flushPromises()
    expect(apiMocks.saveSamplingPresetOverrides).toHaveBeenCalledWith(FILE, { overrides: { steps: 26 } })

    // Restore all when overrides exist
    await w.get('[data-testid="sampling-restore-all"]').trigger('click')
    await flushPromises()
    expect(apiMocks.saveSamplingPresetOverrides).toHaveBeenLastCalledWith(FILE, { reset: true })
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

  it('saves custom preset in Custom mode and emits Send payload', async () => {
    apiMocks.saveCustomSamplingPreset.mockResolvedValue(serverResponse({}, { steps: 40, cfg: 6, sampler: 'dpmpp_2m', scheduler: 'normal' }))
    const w = await mountSection({}, { steps: 35, cfg: 6, sampler: 'dpmpp_2m', scheduler: 'normal' })
    await w.get('[data-testid="sampling-mode-custom"]').trigger('click')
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
})
