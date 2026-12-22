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
 * Build `<lora:name:strength>` like legacy `buildLoraSyntax` in uiHelpers.js:
 * folder path is included unless `lora_syntax_format` is explicitly `'legacy'`.
 */
export function buildLoraSyntax(
  model: Pick<LoraModel, 'folder' | 'file_name' | 'usage_tips'>,
  settings?: AppSettings,
): string {
  const tips = parseUsageTips(model.usage_tips)
  const strength = parseTipNumber(tips.strength)
  const clipStrength = parseTipNumber(tips.clip_strength ?? tips.clipStrength)
  const fullPath = loraPath(model)
  const legacyFormat = settings?.lora_syntax_format === 'legacy'
  const effectiveName = legacyFormat ? fullPath.split('/').pop() || model.file_name : fullPath

  if (clipStrength !== null) {
    return `<lora:${effectiveName}:${strength !== null ? strength : 1}:${clipStrength}>`
  }
  return `<lora:${effectiveName}:${strength !== null ? strength : 1}>`
}

function trainedWordGroups(
  model: Pick<LoraModel, 'civitai'> & { trainedWords?: unknown },
): string[] {
  const raw = Array.isArray(model.trainedWords) ? model.trainedWords : model.civitai?.trainedWords
  if (!Array.isArray(raw)) return []
  return raw.filter((group): group is string => typeof group === 'string')
}

export interface LoraCopyResult {
  text: string
  messageKey: string
  fallbackMessage: string
}

/**
 * Exact legacy `copyLoraSyntax` text + toast key (uiHelpers.js:645-709):
 * single group appends `, words`; multiple groups separate with 17 dashes.
 */
export function buildLoraCopyText(
  model: Pick<LoraModel, 'folder' | 'file_name' | 'usage_tips' | 'civitai'> & { trainedWords?: unknown },
  settings?: AppSettings,
): LoraCopyResult {
  const baseSyntax = buildLoraSyntax(model, settings)
  if (!settings?.include_trigger_words) {
    return {
      text: baseSyntax,
      messageKey: 'uiHelpers.lora.syntaxCopied',
      fallbackMessage: 'LoRA syntax copied to clipboard',
    }
  }
  const rawGroups = trainedWordGroups(model)
  if (!rawGroups.length) {
    return {
      text: baseSyntax,
      messageKey: 'uiHelpers.lora.syntaxCopiedNoTriggerWords',
      fallbackMessage: 'LoRA syntax copied to clipboard (no trigger words found)',
    }
  }

  if (rawGroups.length === 1) {
    const triggers = (rawGroups[0] || '')
      .split(',')
      .map((word) => word.trim())
      .filter(Boolean)
    return {
      text: triggers.length ? `${baseSyntax}, ${triggers.join(', ')}` : baseSyntax,
      messageKey: 'uiHelpers.lora.syntaxCopiedWithTriggerWords',
      fallbackMessage: 'LoRA syntax with trigger words copied to clipboard',
    }
  }

  const groups = rawGroups
    .map((group) =>
      group
        .split(',')
        .map((word) => word.trim())
        .filter(Boolean)
        .join(', '),
    )
    .filter(Boolean)
  if (!groups.length) {
    return {
      text: baseSyntax,
      messageKey: 'uiHelpers.lora.syntaxCopiedNoTriggerWords',
      fallbackMessage: 'LoRA syntax copied to clipboard (no trigger words found)',
    }
  }
  const separator = `\n${'-'.repeat(17)}\n`
  const text = `${baseSyntax}, ${groups[0]}${groups.slice(1).map((group) => separator + group).join('')}`
  return {
    text,
    messageKey: 'uiHelpers.lora.syntaxCopiedWithTriggerWordGroups',
    fallbackMessage: 'LoRA syntax with trigger word groups copied to clipboard',
  }
}
