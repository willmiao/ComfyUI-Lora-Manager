import type { AppSettings, LoraModel } from '@/api/types'
import { loraPath } from './model'

function parseTipNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value))
  return Number.isFinite(parsed) ? parsed : null
}

export function parseUsageTips(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/**
 * Build the `<lora:name:strength>` syntax the same way the legacy card did:
 * `lora_syntax_format` decides whether the folder is included, and saved
 * usage tips supply strengths.
 */
export function buildLoraSyntax(model: Pick<LoraModel, 'folder' | 'file_name' | 'usage_tips'>, settings?: AppSettings): string {
  const tips = parseUsageTips(model.usage_tips)
  const strength = parseTipNumber(tips.strength)
  const clipStrength = parseTipNumber(tips.clip_strength ?? tips.clipStrength)
  const fullPath = loraPath(model)
  const legacyFormat = (settings?.lora_syntax_format || 'legacy') === 'legacy'
  const effectiveName = legacyFormat ? fullPath.split('/').pop() || model.file_name : fullPath

  if (clipStrength !== null) {
    return `<lora:${effectiveName}:${strength !== null ? strength : 1}:${clipStrength}>`
  }
  return `<lora:${effectiveName}:${strength !== null ? strength : 1}>`
}
