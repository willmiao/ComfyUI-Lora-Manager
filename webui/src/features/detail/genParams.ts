import type { WorkflowNode } from '@/api/workflow'
import { isNodeEnabled, isNodeExcludedFromSendTargets } from '@/api/workflow'

/**
 * Pure generation-parameter mapper for "Send Gen Params to Workflow".
 * Ported from classic `static/js/utils/genParamsMapper.js` and the extraction /
 * node-target rules in `uiHelpers.js:sendGenParamsToWorkflow`.
 */

export const SAMPLER_DISPLAY_TO_INTERNAL: Record<string, string> = {
  // Euler family
  Euler: 'euler',
  euler: 'euler',
  'Euler a': 'euler_ancestral',
  'Euler A': 'euler_ancestral',
  'Euler ancestral': 'euler_ancestral',
  'Euler Ancestral': 'euler_ancestral',
  euler_ancestral: 'euler_ancestral',

  // Heun
  Heun: 'heun',
  heun: 'heun',
  'Heun++': 'heunpp2',
  heunpp2: 'heunpp2',

  // DPM2
  DPM2: 'dpm_2',
  'DPM 2': 'dpm_2',
  dpm_2: 'dpm_2',
  'DPM2 a': 'dpm_2_ancestral',
  'DPM2 Ancestral': 'dpm_2_ancestral',
  dpm_2_ancestral: 'dpm_2_ancestral',

  // LMS
  LMS: 'lms',
  lms: 'lms',

  // DPM fast / adaptive
  'DPM fast': 'dpm_fast',
  'DPM Fast': 'dpm_fast',
  dpm_fast: 'dpm_fast',
  'DPM adaptive': 'dpm_adaptive',
  'DPM Adaptive': 'dpm_adaptive',
  dpm_adaptive: 'dpm_adaptive',

  // DPM++ 2S ancestral
  'DPM++ 2S a': 'dpmpp_2s_ancestral',
  'DPM++ 2S A': 'dpmpp_2s_ancestral',
  'DPM++ 2S Ancestral': 'dpmpp_2s_ancestral',
  dpmpp_2s_ancestral: 'dpmpp_2s_ancestral',

  // DPM++ SDE
  'DPM++ SDE': 'dpmpp_sde',
  dpmpp_sde: 'dpmpp_sde',

  // DPM++ 2M
  'DPM++ 2M': 'dpmpp_2m',
  dpmpp_2m: 'dpmpp_2m',

  // DPM++ 2M SDE
  'DPM++ 2M SDE': 'dpmpp_2m_sde',
  dpmpp_2m_sde: 'dpmpp_2m_sde',

  // DPM++ 3M SDE
  'DPM++ 3M SDE': 'dpmpp_3m_sde',
  dpmpp_3m_sde: 'dpmpp_3m_sde',

  // Others
  DDIM: 'ddim',
  ddim: 'ddim',
  DDPM: 'ddpm',
  ddpm: 'ddpm',
  LCM: 'lcm',
  lcm: 'lcm',
  IPNDM: 'ipndm',
  ipndm: 'ipndm',
  DEIS: 'deis',
  deis: 'deis',
  UniPC: 'uni_pc',
  unipc: 'uni_pc',
  uni_pc: 'uni_pc',

  // Restart / res_multistep
  Restart: 'res_multistep',
  res_multistep: 'res_multistep',

  // ER SDE
  'ER SDE': 'er_sde',
  'E-R SDE': 'er_sde',
  er_sde: 'er_sde',

  // SA Solver
  'SA Solver': 'sa_solver',
  'SA solver': 'sa_solver',
  sa_solver: 'sa_solver',

  // Seeds
  'Seeds 2': 'seeds_2',
  seeds_2: 'seeds_2',
  'Seeds 3': 'seeds_3',
  seeds_3: 'seeds_3',
}

export const SCHEDULER_SUFFIXES: string[] = [
  'sgm_uniform',
  'ddim_uniform',
  'linear_quadratic',
  'kl_optimal',
  'exponential',
  'karras',
  'simple',
  'normal',
  'beta',
]

export const SCHEDULER_ONLY_VALUES = new Set([
  'simple',
  'sgm_uniform',
  'karras',
  'exponential',
  'ddim_uniform',
  'beta',
  'normal',
  'linear_quadratic',
  'kl_optimal',
])

export const PARAM_TO_WIDGET_CANDIDATES: Record<string, string[]> = {
  seed: ['seed', 'noise_seed'],
  steps: ['steps'],
  cfg: ['cfg'],
  sampler: ['sampler_name', 'sampler'],
  scheduler: ['scheduler'],
}

export const NODE_TYPE_WIDGET_OVERRIDES: Record<string, Record<string, string[]>> = {
  'GlobalSeed //Inspire': {
    seed: ['value'],
  },
}

export interface ResolvedSamplerScheduler {
  sampler: string | null
  scheduler: string | null
}

export function parseCombinedSamplerName(rawValue: unknown): { sampler: string; scheduler: string } | null {
  if (!rawValue || typeof rawValue !== 'string') return null
  const trimmed = rawValue.trim()
  if (!trimmed) return null

  const spaceIdx = trimmed.lastIndexOf(' ')
  if (spaceIdx > 0) {
    const candidateScheduler = trimmed.slice(spaceIdx + 1).trim().toLowerCase()
    if (SCHEDULER_SUFFIXES.includes(candidateScheduler)) {
      const samplerPart = trimmed.slice(0, spaceIdx).trim()
      const internalSampler = SAMPLER_DISPLAY_TO_INTERNAL[samplerPart]
      if (internalSampler) {
        return { sampler: internalSampler, scheduler: candidateScheduler }
      }
    }
  }

  const underIdx = trimmed.lastIndexOf('_')
  if (underIdx > 0) {
    const candidateScheduler = trimmed.slice(underIdx + 1).trim().toLowerCase()
    if (SCHEDULER_SUFFIXES.includes(candidateScheduler)) {
      const samplerPart = trimmed.slice(0, underIdx).trim()
      const internalSampler =
        SAMPLER_DISPLAY_TO_INTERNAL[samplerPart] ||
        SAMPLER_DISPLAY_TO_INTERNAL[samplerPart.toLowerCase()]
      if (internalSampler) {
        return { sampler: internalSampler, scheduler: candidateScheduler }
      }
    }
  }

  return null
}

export function resolveSamplerScheduler(rawValue: unknown): ResolvedSamplerScheduler {
  if (!rawValue || typeof rawValue !== 'string') {
    return { sampler: null, scheduler: null }
  }

  const trimmed = rawValue.trim()
  if (!trimmed) return { sampler: null, scheduler: null }

  const direct = SAMPLER_DISPLAY_TO_INTERNAL[trimmed]
  if (direct) return { sampler: direct, scheduler: null }

  const lowerDirect = SAMPLER_DISPLAY_TO_INTERNAL[trimmed.toLowerCase()]
  if (lowerDirect) return { sampler: lowerDirect, scheduler: null }

  if (SCHEDULER_ONLY_VALUES.has(trimmed.toLowerCase())) {
    return { sampler: null, scheduler: trimmed.toLowerCase() }
  }

  if (/^[a-z][a-z0-9_]+$/.test(trimmed)) {
    return { sampler: trimmed, scheduler: null }
  }

  const combined = parseCombinedSamplerName(trimmed)
  if (combined) return combined

  if (trimmed.includes('/')) {
    const parts = trimmed.split('/')
    const last = parts[parts.length - 1]
    if (last) {
      const subResult = resolveSamplerScheduler(last)
      if (subResult.sampler || subResult.scheduler) return subResult
    }
  }

  return { sampler: null, scheduler: null }
}

export function getWidgetNames(node: WorkflowNode | null | undefined): unknown[] {
  if (!node) return []
  if (Array.isArray(node.widget_names)) return node.widget_names
  const cap = node.capabilities
  if (cap && typeof cap === 'object' && Array.isArray(cap['widget_names'])) {
    return cap['widget_names'] as unknown[]
  }
  return []
}

export function findMatchingWidgets(
  nodeWidgetNames: readonly unknown[] | null | undefined,
  resolvedParams: Record<string, unknown>,
  nodeType?: unknown,
): Array<{ widgetName: string; value: unknown }> {
  if (!nodeWidgetNames || !Array.isArray(nodeWidgetNames) || nodeWidgetNames.length === 0) {
    return []
  }

  const widgetSet = new Set(nodeWidgetNames.map((w) => String(w).toLowerCase()))
  const updates: Array<{ widgetName: string; value: unknown }> = []

  const typeOverrides: Record<string, string[]> =
    nodeType && typeof nodeType === 'string' ? (NODE_TYPE_WIDGET_OVERRIDES[nodeType] || {}) : {}

  const getCandidates = (key: string): string[] => {
    const global = PARAM_TO_WIDGET_CANDIDATES[key] || [key]
    const extra = typeOverrides[key]
    if (extra && Array.isArray(extra) && extra.length > 0) {
      return [...extra, ...global]
    }
    return global
  }

  const simpleParams = [
    { key: 'seed', value: resolvedParams.seed },
    { key: 'steps', value: resolvedParams.steps },
    { key: 'cfg', value: resolvedParams.cfg },
  ]
  for (const { key, value } of simpleParams) {
    if (value === undefined || value === null || value === '') continue
    for (const candidate of getCandidates(key)) {
      if (widgetSet.has(candidate.toLowerCase())) {
        updates.push({ widgetName: candidate, value })
        break
      }
    }
  }

  if (resolvedParams.sampler) {
    for (const candidate of getCandidates('sampler')) {
      if (widgetSet.has(candidate.toLowerCase())) {
        updates.push({ widgetName: candidate, value: resolvedParams.sampler })
        break
      }
    }
  }

  if (resolvedParams.scheduler) {
    for (const candidate of getCandidates('scheduler')) {
      if (widgetSet.has(candidate.toLowerCase())) {
        updates.push({ widgetName: candidate, value: resolvedParams.scheduler })
        break
      }
    }
  }

  return updates
}

export interface SendableGenParamsInput {
  seed?: unknown
  steps?: unknown
  cfgScale?: unknown
  sampler?: unknown
  /** Optional raw-style top-level fields (accepted alongside normalized meta fields). */
  cfg?: unknown
  cfg_scale?: unknown
  scheduler?: unknown
  raw?: Record<string, unknown> | null
}

function isPresentParam(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function firstPresent(...values: unknown[]): unknown {
  for (const value of values) {
    if (isPresentParam(value)) return value
  }
  return undefined
}

/**
 * Extract `{ seed, steps, cfg, sampler?, scheduler? }` from normalized example
 * metadata (and/or its `raw` sidecar) following classic sendGenParamsToWorkflow.
 */
export function extractSendableGenParams(
  meta: SendableGenParamsInput | null | undefined,
): Record<string, unknown> {
  if (!meta || typeof meta !== 'object') return {}
  const raw = meta.raw && typeof meta.raw === 'object' ? meta.raw : {}
  const result: Record<string, unknown> = {}

  const seed = firstPresent(meta.seed, raw.seed)
  if (isPresentParam(seed)) result.seed = seed

  const steps = firstPresent(meta.steps, raw.steps)
  if (isPresentParam(steps)) result.steps = steps

  const cfg = firstPresent(meta.cfg_scale, raw.cfg_scale, meta.cfgScale, meta.cfg, raw.cfg)
  if (isPresentParam(cfg)) result.cfg = cfg

  const samplerValue = firstPresent(meta.sampler, raw.sampler)
  if (isPresentParam(samplerValue)) {
    const resolved = resolveSamplerScheduler(samplerValue)
    if (resolved.sampler) result.sampler = resolved.sampler
    if (resolved.scheduler) result.scheduler = resolved.scheduler
  }

  const explicitScheduler = firstPresent(meta.scheduler, raw.scheduler)
  if (isPresentParam(explicitScheduler)) result.scheduler = explicitScheduler

  return Object.keys(result).length > 0 ? result : {}
}

/**
 * Per-node widget updates for rawParams using registry `widget_names` (top-level
 * or under `capabilities`) and node-type overrides.
 */
export function buildNodeGenParamUpdates(
  node: WorkflowNode | null | undefined,
  rawParams: Record<string, unknown>,
): Array<{ widgetName: string; value: unknown }> {
  if (!node || !rawParams || typeof rawParams !== 'object') return []
  const widgetNames = getWidgetNames(node)
  const nodeType = typeof node.type_name === 'string' ? node.type_name : undefined
  return findMatchingWidgets(widgetNames, rawParams, nodeType)
}

/**
 * Classic filters gen-params targets by `marker_role === 'send_gen_params'` and
 * `isNodeEnabled`, via `filterRegistryNodes` (which applies send exclusions).
 */
export function resolveGenParamsSendTargetKeys(
  nodesMap: Record<string, WorkflowNode> | undefined,
): { keys: string[]; error?: string } {
  const nodes = nodesMap && typeof nodesMap === 'object' ? nodesMap : {}
  const keys: string[] = []
  for (const [key, node] of Object.entries(nodes)) {
    if (!node || typeof node !== 'object') continue
    if (node.marker_role !== 'send_gen_params' || !isNodeEnabled(node)) continue
    if (isNodeExcludedFromSendTargets(node)) continue
    keys.push(key)
  }
  if (!keys.length) {
    return {
      keys: [],
      error:
        'No node marked as Send Gen Params Target.\nRight-click a node in ComfyUI → Mark as → Send Gen Params Target',
    }
  }
  return { keys }
}
