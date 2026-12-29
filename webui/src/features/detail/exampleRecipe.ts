import { http } from '@/api/http'
import type { ModelDetailExample } from './modelDetail'

export const EXAMPLE_RECIPE_STATUS_QUERY_KEY = ['recipes', 'example-image-exists'] as const

export interface CreateRecipeFromExamplePayload {
  image_data: {
    meta: Record<string, unknown>
    url: string
    nsfwLevel?: number
    id?: string | number
  }
  model_hash: string
  model_name: string
  model_type: string
  local_image_path?: string
}

export interface CreateRecipeFromExampleResult {
  success?: boolean
  recipe_id?: string
  error?: string
}

export interface ExampleRecipeImageStatus {
  in_library?: boolean
  recipe_id?: string | null
}

/** Numeric CDN image id used by `/api/lm/recipes/check-image-exists`. */
export function exampleCdnImageId(
  example: Pick<ModelDetailExample, 'remoteUrl' | 'url'>,
): string {
  const source = example.remoteUrl || example.url || ''
  return source.match(/\/(\d+)\.(?:jpeg|jpg|png|webp|gif)(?:\?|#|$)/i)?.[1] || ''
}

/** Match legacy showcase Create As Recipe eligibility. */
export function canExampleCreateRecipe(
  example: ModelDetailExample | null | undefined,
  modelHash: string,
): boolean {
  if (!example || !modelHash.trim()) return false
  if (typeof example.hasGenMeta === 'boolean') return example.hasGenMeta
  const raw = example.rawMeta || example.meta?.raw || null
  return Boolean(
    raw?.prompt ||
      raw?.seed ||
      raw?.resources ||
      example.meta?.prompt ||
      example.meta?.seed,
  )
}

export function buildCreateRecipeFromExamplePayload(
  example: ModelDetailExample,
  context: { modelHash: string; modelName: string; modelType: string },
): CreateRecipeFromExamplePayload {
  const meta = example.rawMeta ?? example.meta?.raw ?? {}
  return {
    image_data: {
      meta,
      url: example.remoteUrl || example.url,
      nsfwLevel: example.nsfwLevel,
      id: example.imageId ?? example.customId ?? undefined,
    },
    model_hash: context.modelHash,
    model_name: context.modelName,
    model_type: context.modelType,
    local_image_path: example.localUrl || undefined,
  }
}

export async function createRecipeFromExample(
  payload: CreateRecipeFromExamplePayload,
  signal?: AbortSignal,
): Promise<CreateRecipeFromExampleResult> {
  return http.post<CreateRecipeFromExampleResult>('/api/lm/recipes/create-from-example', {
    body: payload,
    signal,
  })
}

export async function fetchExampleRecipeImageStatuses(
  imageIds: string[],
  signal?: AbortSignal,
): Promise<Record<string, ExampleRecipeImageStatus>> {
  if (!imageIds.length) return {}
  const res = await http.get<{
    success?: boolean
    results?: Record<string, ExampleRecipeImageStatus>
  }>('/api/lm/recipes/check-image-exists', {
    query: { image_ids: imageIds.join(',') },
    signal,
  })
  if (!res?.success || !res.results) {
    throw new Error('Failed to check imported example images')
  }
  return res.results
}
