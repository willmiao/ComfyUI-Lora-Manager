import { http as defaultHttp, type HttpClient } from './http'

export interface SamplingPresetValues {
  steps?: number
  cfg?: number
  sampler?: string
  scheduler?: string
  [key: string]: unknown
}

export interface RecommendedSamplingPreset {
  values: SamplingPresetValues
  inferred: SamplingPresetValues
  overrides: Record<string, unknown>
  status: 'available' | 'partial' | 'no_examples' | 'no_sampling_metadata' | 'no_metadata' | string
  example_count?: number
  examples_with_metadata?: number
}

export interface SamplingPresetsResponse {
  success?: boolean
  error?: string
  file_path?: string
  name?: string
  sub_type?: string
  recommended: RecommendedSamplingPreset
  custom: SamplingPresetValues | null
}

export interface SamplingPresetOptions {
  samplers: string[]
  schedulers: string[]
}

const BASE = '/api/lm/checkpoints'

/** Fallback ComfyUI sampler names (used when /sampling-preset-options is empty or unavailable). */
export const FALLBACK_SAMPLERS = [
  'euler', 'euler_cfg_pp', 'euler_ancestral', 'euler_ancestral_cfg_pp',
  'heun', 'heunpp2', 'exp_heun_2_x0', 'exp_heun_2_x0_sde', 'dpm_2',
  'dpm_2_ancestral', 'lms', 'dpm_fast', 'dpm_adaptive', 'dpmpp_2s_ancestral',
  'dpmpp_2s_ancestral_cfg_pp', 'dpmpp_sde', 'dpmpp_sde_gpu', 'dpmpp_2m',
  'dpmpp_2m_cfg_pp', 'dpmpp_2m_sde', 'dpmpp_2m_sde_gpu', 'dpmpp_2m_sde_heun',
  'dpmpp_2m_sde_heun_gpu', 'dpmpp_3m_sde', 'dpmpp_3m_sde_gpu', 'ddpm', 'lcm',
  'ipndm', 'ipndm_v', 'deis', 'cfgpp_ud10_ab', 'res_multistep',
  'res_multistep_cfg_pp', 'res_multistep_ancestral', 'res_multistep_ancestral_cfg_pp',
  'gradient_estimation', 'gradient_estimation_cfg_pp', 'er_sde', 'seeds_2',
  'seeds_3', 'sa_solver', 'sa_solver_pece', 'ddim', 'uni_pc', 'uni_pc_bh2',
]

export const FALLBACK_SCHEDULERS = [
  'simple', 'sgm_uniform', 'karras', 'exponential', 'ddim_uniform', 'beta',
  'normal', 'linear_quadratic', 'kl_optimal',
]

let installedOptionsPromise: Promise<SamplingPresetOptions> | null = null

export function loadSamplingPresetOptions(client: HttpClient = defaultHttp): Promise<SamplingPresetOptions> {
  if (!installedOptionsPromise) {
    installedOptionsPromise = (async () => {
      try {
        const data = await client.get<{ success?: boolean; samplers?: unknown; schedulers?: unknown }>(
          `${BASE}/sampling-preset-options`,
        )
        const samplers = Array.isArray(data?.samplers)
          ? data.samplers.filter((v): v is string => typeof v === 'string' && Boolean(v))
          : []
        const schedulers = Array.isArray(data?.schedulers)
          ? data.schedulers.filter((v): v is string => typeof v === 'string' && Boolean(v))
          : []
        if (samplers.length || schedulers.length) {
          return {
            samplers: samplers.length ? samplers : FALLBACK_SAMPLERS,
            schedulers: schedulers.length ? schedulers : FALLBACK_SCHEDULERS,
          }
        }
      } catch {
        // Fall through to built-in ComfyUI lists.
      }
      return { samplers: FALLBACK_SAMPLERS, schedulers: FALLBACK_SCHEDULERS }
    })()
  }
  return installedOptionsPromise
}

export async function fetchSamplingPresets(
  filePath: string,
  client: HttpClient = defaultHttp,
): Promise<SamplingPresetsResponse> {
  const data = await client.get<SamplingPresetsResponse>(`${BASE}/sampling-presets`, {
    query: new URLSearchParams({ file_path: filePath }),
  })
  if (!data || data.success === false) throw new Error(data?.error || 'Failed to load sampling presets')
  return data
}

export async function saveCustomSamplingPreset(
  filePath: string,
  preset: SamplingPresetValues,
  client: HttpClient = defaultHttp,
): Promise<SamplingPresetsResponse> {
  const data = await client.put<SamplingPresetsResponse>(`${BASE}/sampling-presets/custom`, {
    body: { file_path: filePath, preset },
  })
  if (!data || data.success === false) throw new Error(data?.error || 'Failed to save custom preset')
  return data
}

export async function saveSamplingPresetOverrides(
  filePath: string,
  opts: { overrides?: Record<string, unknown>; reset?: boolean },
  client: HttpClient = defaultHttp,
): Promise<SamplingPresetsResponse> {
  const body: Record<string, unknown> = { file_path: filePath }
  if (opts.reset) body.reset = true
  else body.overrides = opts.overrides || {}
  const data = await client.put<SamplingPresetsResponse>(`${BASE}/sampling-presets/overrides`, { body })
  if (!data || data.success === false) throw new Error(data?.error || 'Failed to save recommended settings')
  return data
}
