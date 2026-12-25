import type { RecipeLora } from '@/api/recipes'
import { runtime } from '@/runtime/adapter'

export function isLoraInLibrary(lora: RecipeLora): boolean {
  if (lora.inLibrary !== undefined) return Boolean(lora.inLibrary)
  return Boolean((lora as Record<string, unknown>).in_library)
}

export function isLoraDeleted(lora: RecipeLora): boolean {
  if (lora.isDeleted !== undefined) return Boolean(lora.isDeleted)
  return Boolean((lora as Record<string, unknown>).is_deleted)
}

export function loraDisplayName(lora: RecipeLora): string {
  return String(lora.name || lora.file_name || '').trim()
}

export function loraWeightText(lora: RecipeLora): string {
  if (lora.weight === undefined || lora.weight === null || lora.weight === '') return ''
  return String(lora.weight)
}

export function buildLoraSyntax(lora: RecipeLora): string {
  const rawName = loraDisplayName(lora).replace(/\.safetensors$/i, '')
  const weight = loraWeightText(lora) || '1'
  return `<lora:${rawName}:${weight}>`
}

export function stripLoraSyntax(text: string): string {
  if (!text) return ''
  return text
    .replace(/<lora:[^>]*>/gi, '')
    .replace(/,(\s*,)+/g, ',')
    .replace(/^,\s*/, '')
    .replace(/,\s*$/, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function loraAvailability(loras: RecipeLora[] | undefined): { available: number; total: number } {
  const list = Array.isArray(loras) ? loras : []
  const available = list.filter((l) => isLoraInLibrary(l)).length
  return { available, total: list.length }
}

export function recipePreviewUrl(fileUrl?: string | null): string {
  return runtime.mediaUrl(fileUrl || '/loras_static/images/no-preview.png')
}

export function isVideoUrl(url?: string | null): boolean {
  if (!url) return false
  return /\.(mp4|webm)(\?|$)/i.test(url)
}

export function formatLoraSyntaxForCopy(text: string, stripLora: boolean): string {
  return stripLora ? stripLoraSyntax(text) : text
}

export function base64ToDataUrl(base64?: string | null): string {
  if (!base64) return ''
  if (base64.startsWith('data:')) return base64
  return `data:image/png;base64,${base64}`
}

export function errorMessageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error || 'Unknown error')
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  throw new Error('Clipboard unavailable')
}
