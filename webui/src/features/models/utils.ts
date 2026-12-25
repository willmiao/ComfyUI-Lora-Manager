import type { FolderNode } from '@/api/types'

/**
 * Convert backend `unified-folder-tree` nested dict (`{char: {sub: {}}}`) to
 * the `FolderNode[]` shape expected by `components/FolderTree.vue`.
 */
export function folderDictToNodes(dict: unknown, parentPath = ''): FolderNode[] {
  if (!dict || typeof dict !== 'object' || Array.isArray(dict)) return []
  const keys = Object.keys(dict as Record<string, unknown>).sort((a, b) => a.localeCompare(b))
  return keys.map((name) => {
    const rel = parentPath ? `${parentPath}/${name}` : name
    const children = folderDictToNodes((dict as Record<string, unknown>)[name], rel)
    return { name, path: rel, count: 0, children }
  })
}

const MODEL_EXTENSIONS_RE = /\.(safetensors|ckpt|pt|pth|bin|gguf|sft|pkl)$/i

export function stripModelExtension(name: string): string {
  let value = (name || '').trim()
  // Repeat to handle accidental double extension like "foo.safetensors.safetensors".
  for (let i = 0; i < 3; i += 1) {
    const next = value.replace(MODEL_EXTENSIONS_RE, '').replace(/\.safetensors$/i, '')
    if (next === value) break
    value = next
  }
  return value.trim()
}

function cleanRelPath(rel: string): string {
  return (rel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

export function resolveRootForFile(filePath: string, roots: string[]): string {
  const normalized = (filePath || '').replace(/\\/g, '/')
  const matches = (roots || []).filter((r) => {
    const root = r.replace(/\\/g, '/').replace(/\/+$/, '')
    return root && (normalized === root || normalized.startsWith(`${root}/`))
  })
  matches.sort((a, b) => b.length - a.length)
  if (matches[0]) return matches[0].replace(/\\/g, '/').replace(/\/+$/, '')
  return (roots[0] || '').replace(/\\/g, '/').replace(/\/+$/, '')
}

/**
 * Backend `move_model` expects an absolute target directory inside library roots
 * (same convention as LoRA `FolderRail` / `lora.ts`).
 */
export function combineTargetDir(root: string, relFolder: string): string {
  const cleanRoot = (root || '').replace(/\\/g, '/').replace(/\/+$/, '')
  const cleanRel = cleanRelPath(relFolder)
  if (!cleanRoot) return cleanRel
  return cleanRel ? `${cleanRoot}/${cleanRel}` : cleanRoot
}

export interface ParsedCivitaiTarget {
  modelId?: string
  versionId?: string
}

export function parseCivitaiTarget(rawInput: string): ParsedCivitaiTarget | null {
  const raw = (rawInput || '').trim()
  if (!raw) return null
  if (/^\d+$/.test(raw)) return { modelId: raw }
  try {
    const url = new URL(raw)
    const versionParam = url.searchParams.get('modelVersionId')
    const versionId = versionParam && /^\d+$/.test(versionParam) ? versionParam : undefined
    const modelMatch = url.pathname.match(/\/models\/(\d+)/)
    if (modelMatch) return { modelId: modelMatch[1], versionId }
    const versionMatch = url.pathname.match(/\/(?:model-versions|api\/download\/models)\/(\d+)/)
    if (versionMatch) return { versionId: versionMatch[1] }
    return null
  } catch {
    return null
  }
}
