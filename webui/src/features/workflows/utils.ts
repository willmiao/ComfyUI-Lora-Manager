import { cleanWorkflowStem } from '@/api/workflows'
import type { WorkflowDocument, WorkflowDownloadFileParams, WorkflowItem } from '@/api/workflows'

const INVALID_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/

export function formatFileSize(bytes?: number | null): string {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) return '0 KB'
  if (value < 1024) return `${Math.round(value)} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function shouldBlurWorkflowPreview(
  nsfwLevel?: number | null,
  blurSetting?: boolean,
): boolean {
  return (Number(nsfwLevel) || 0) >= 4 && blurSetting !== false
}

export function validateWorkflowFileStem(raw: string): { ok: boolean; stem: string } {
  const stem = cleanWorkflowStem(raw)
  const ok = Boolean(stem) && stem !== '.' && stem !== '..' && !INVALID_FILE_CHARS.test(stem)
  return { ok, stem }
}

export function folderDisplayName(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] || path
}

export function folderDepth(path: string): number {
  return Math.max(0, path.split('/').filter(Boolean).length - 1)
}

/**
 * Resolve a relative subfolder against the workflow library root and guarantee
 * containment inside that root. Absolute inputs are also accepted and checked.
 */
export function resolveMoveTargetPath(rootPath: string, relativeInput: string): string {
  const rawRoot = (rootPath || '').trim()
  if (!rawRoot) throw new Error('Missing workflow root')
  const sep = rawRoot.includes('\\') && !rawRoot.includes('/') ? '\\' : '/'
  let rootNorm = rawRoot.replace(/[\\/]+$/, '')
  if (!rootNorm) rootNorm = sep
  if (/^[A-Za-z]:$/.test(rootNorm)) rootNorm += sep
  const rootWithSep = rootNorm.endsWith(sep) ? rootNorm : `${rootNorm}${sep}`

  const input = (relativeInput || '').trim()
  const isAbs =
    input.startsWith('/') || input.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(input)
  const candidate = input
    ? isAbs
      ? input
      : `${rootWithSep}${input}`
    : rootNorm

  const parts = candidate.split(/[\\/]+/).filter((p) => p !== '' && p !== '.')
  const stack: string[] = []
  for (const part of parts) {
    if (part === '..') {
      stack.pop()
    } else {
      stack.push(part)
    }
  }
  const hadDrive = /^[A-Za-z]:$/.test(parts[0] || '')
  const prefix = hadDrive ? '' : candidate.startsWith(sep) || candidate.startsWith('/') ? sep : ''
  const resolved = `${prefix}${stack.join(sep)}` || sep
  if (resolved !== rootNorm && !resolved.startsWith(rootWithSep)) {
    throw new Error('Target path is outside workflow root')
  }
  return resolved
}

export function deriveRootFromItem(item: WorkflowItem, configuredRoot: string): string {
  if (configuredRoot && configuredRoot.trim()) return configuredRoot.trim()
  const filePath = item.file_path || ''
  const folder = (item.folder || '').replace(/\\/g, '/')
  const normalized = filePath.replace(/\\/g, '/')
  const suffix = folder ? `/${folder}/` : '/'
  const idx = normalized.lastIndexOf(suffix)
  if (idx >= 0) {
    const rootPart = normalized.slice(0, idx)
    const sep = filePath.includes('\\') && !filePath.includes('/') ? '\\' : '/'
    return rootPart.replace(/\//g, sep) || sep
  }
  const lastSlash = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return lastSlash > 0 ? normalized.slice(0, lastSlash) : ''
}

export interface ParsedCivitaiInput {
  modelId?: string
  versionId?: string
}

export function parseCivitaiInput(raw: string): ParsedCivitaiInput {
  const value = (raw || '').trim()
  if (!value) return {}
  if (/^\d+$/.test(value)) return { modelId: value }

  const result: ParsedCivitaiInput = {}
  try {
    const url = new URL(value, 'https://civitai.com')
    for (const [key, paramValue] of url.searchParams.entries()) {
      if (key.toLowerCase() === 'modelversionid' && /^\d+$/.test(paramValue)) {
        result.versionId = paramValue
      }
      if (key.toLowerCase() === 'modelid' && /^\d+$/.test(paramValue) && !result.modelId) {
        result.modelId = paramValue
      }
    }
    const modelMatch = url.pathname.match(/\/models\/(\d+)/i)
    if (modelMatch) result.modelId = modelMatch[1]
    const versionMatch =
      url.pathname.match(/\/model-versions\/(\d+)/i) ||
      url.pathname.match(/\/modelversion\/(\d+)/i)
    if (versionMatch) result.versionId = versionMatch[1]
  } catch {
    // Fall through to regex extraction below.
  }
  if (!result.versionId) {
    const m = value.match(/modelVersionId[=:/](\d+)/i)
    if (m) result.versionId = m[1]
  }
  if (!result.modelId) {
    const m = value.match(/models\/(\d+)/i)
    if (m) result.modelId = m[1]
  }
  return result
}

export function pickDefaultWorkflowFile(
  files?: Array<Record<string, unknown>> | null,
): Record<string, unknown> | undefined {
  if (!Array.isArray(files) || files.length === 0) return undefined
  const ranked = files.map((file, index) => {
    const name = String(file.name || '').toLowerCase()
    const type = String(file.type || '')
    let rank = 3
    if (type === 'Config' && name.endsWith('.json')) rank = 0
    else if (name.endsWith('.json')) rank = 1
    else if (type === 'Archive' || name.endsWith('.zip')) rank = 2
    return { file, rank, index }
  })
  ranked.sort((a, b) => a.rank - b.rank || a.index - b.index)
  return ranked[0]?.file
}

export function buildWorkflowFileParams(
  file: Record<string, unknown>,
): WorkflowDownloadFileParams {
  const params: WorkflowDownloadFileParams = {
    type: String(file.type || 'Config'),
    isPrimary: Boolean(file.primary),
  }
  if (file.id !== undefined && file.id !== null) params.id = file.id as number | string
  if (file.format !== undefined && file.format !== null) params.format = String(file.format)
  if (typeof file.sizeKB === 'number') params.size = file.sizeKB
  const metadata = file.metadata
  if (metadata && typeof metadata === 'object' && typeof (metadata as Record<string, unknown>).fp === 'string') {
    params.fp = String((metadata as Record<string, unknown>).fp)
  }
  return params
}

export function computeNodeClassCounts(
  workflow: WorkflowDocument | null,
  fallbackClasses: string[] = [],
): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>()
  if (workflow) {
    if (Array.isArray(workflow.nodes)) {
      for (const node of workflow.nodes) {
        if (!node || typeof node !== 'object') continue
        const type = (node as Record<string, unknown>).type
        if (typeof type === 'string' && type.trim()) {
          counts.set(type, (counts.get(type) || 0) + 1)
        }
      }
    } else {
      for (const value of Object.values(workflow)) {
        if (!value || typeof value !== 'object') continue
        const cls = (value as Record<string, unknown>).class_type
        if (typeof cls === 'string' && cls.trim()) {
          counts.set(cls, (counts.get(cls) || 0) + 1)
        }
      }
    }
  }
  if (counts.size === 0 && fallbackClasses.length) {
    for (const cls of fallbackClasses) {
      if (typeof cls === 'string' && cls) counts.set(cls, (counts.get(cls) || 0) + 1)
    }
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

export function formatDateShort(value?: string): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10)
  return date.toISOString().slice(0, 10)
}

export function triggerWorkflowJsonDownload(workflow: WorkflowDocument, fileStem: string): void {
  const text = JSON.stringify(workflow, null, 2)
  const blob = new Blob([text], { type: 'application/json' })
  const name = fileStem.toLowerCase().endsWith('.json') ? fileStem : `${fileStem}.json`
  if (typeof URL.createObjectURL !== 'function') return
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => {
    if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
  }, 0)
}

export function withCacheBust(url: string, ts: number = Date.now()): string {
  if (!url) return url
  return `${url}${url.includes('?') ? '&' : '?'}_ts=${ts}`
}
