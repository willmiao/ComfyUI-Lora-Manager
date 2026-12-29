import { readFileSync, readdirSync, statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Ban, FolderInput, RefreshCw, RotateCw, Zap, ZapOff } from '@lucide/vue'
import { buildBulkMenuItems } from '@/features/library/bulkActions'

const SRC_DIR = resolve(process.cwd(), 'src')
const ALLOWED_SIZES = new Set([12, 14, 16, 20, 24])
const RETIRED_LUCIDE_ALIASES = new Set([
  'AlertTriangle',
  'CheckCircle2',
  'Loader2',
  'MoreHorizontal',
  'XCircle',
])
// Custom brand marks and data visualizations are not interface glyph icons.
const RAW_SVG_ALLOWLIST = new Set([
  'app/AppHeader.vue',
  'components/icons/BrandIcon.vue',
  'features/startup/components/StartupWelcome.vue',
  'features/statistics/components/DownloadBarChart.vue',
  'features/statistics/components/UsageLineChart.vue',
])

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (full.endsWith('.vue')) out.push(full)
  }
  return out.sort()
}

function tagEnd(text: string, start: number): number {
  let quote: string | null = null
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i + 1
    }
  }
  throw new Error(`Unclosed tag starting at ${start}`)
}

function lineOf(text: string, pos: number): number {
  return text.slice(0, pos).split('\n').length
}

function iconTags(text: string, tagName: string): Array<{ tag: string; line: number }> {
  const out: Array<{ tag: string; line: number }> = []
  const re = new RegExp(`<${tagName}(?=[\\s/>])`, 'g')
  for (const match of text.matchAll(re)) {
    const start = match.index!
    out.push({ tag: text.slice(start, tagEnd(text, start)), line: lineOf(text, start) })
  }
  return out
}

describe('iconography guardrails', () => {
  it('uses canonical Lucide exports, scale sizes and paired stroke widths', () => {
    const failures: string[] = []
    for (const file of walk(SRC_DIR)) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      const text = readFileSync(file, 'utf8')
      const localNames = new Map<string, string>()
      for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@lucide\/vue['"]/g)) {
        for (const raw of m[1].split(',')) {
          const part = raw.trim()
          if (!part) continue
          const bits = part.split(/\s+as\s+/)
          const imported = bits[0].trim()
          localNames.set(bits.at(-1)!.trim(), imported)
          if (RETIRED_LUCIDE_ALIASES.has(imported)) {
            failures.push(`${rel}: deprecated/alias icon import ${imported}`)
          }
        }
      }

      const candidates = [
        ...[...localNames.keys()].flatMap((local) => iconTags(text, local)),
        ...iconTags(text, 'component').filter(({ tag }) => !tag.includes(':is="Component"')),
      ].sort((a, b) => a.line - b.line)

      for (const { tag, line } of candidates) {
        const sizeMatch = /:size="([^"]+)"/.exec(tag)
        const size = sizeMatch ? Number(sizeMatch[1]) : NaN
        const stroke = /:stroke-width="([^"]+)"/.exec(tag)?.[1]
        const expectedStroke = size === 12 ? '2' : '1.8'
        if (!sizeMatch || !ALLOWED_SIZES.has(size) || stroke !== expectedStroke) {
          failures.push(`${rel}:${line}: size=${sizeMatch?.[1] ?? 'missing'} stroke=${stroke ?? 'missing'}`)
        }
        const cls = /\sclass="([^"]*)"/.exec(tag)?.[1] ?? ''
        if (/(?:^|\s)!?(?:w-|h-|size-)/.test(cls)) {
          failures.push(`${rel}:${line}: CSS size class on icon (${cls}); use :size instead`)
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('does not render hand-drawn interface SVGs or text glyphs as icons', () => {
    const failures: string[] = []
    for (const file of walk(SRC_DIR)) {
      const rel = relative(SRC_DIR, file).replace(/\\/g, '/')
      const text = readFileSync(file, 'utf8')
      if (/<svg\b/.test(text) && !RAW_SVG_ALLOWLIST.has(rel)) {
        failures.push(`${rel}: unexpected inline <svg>; use @lucide/vue or BrandIcon`)
      }
      for (const tpl of text.matchAll(/<template[\s\S]*?<\/template>/g)) {
        const cleaned = tpl[0].replace(/<!--[\s\S]*?-->/g, '')
        if (/[↗▾✓]/.test(cleaned) || />\s*×\s*</.test(cleaned)) {
          failures.push(`${rel}: Unicode glyph used as an icon in template`)
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('keeps opposing and cross-surface bulk actions visually distinct', () => {
    const items = buildBulkMenuItems({
      count: 3,
      standalone: false,
      skipCount: 1,
      knownSkipCount: 3,
      wildcardBulk: true,
    })
    const iconOf = (id: string) => items.find((item) => item.id === id)?.icon
    expect(iconOf('bulk-check-updates')).toBe(RotateCw)
    expect(iconOf('bulk-skip-refresh')).toBe(Ban)
    expect(iconOf('bulk-resume-refresh')).toBe(RefreshCw)
    expect(iconOf('bulk-wildcard-activate')).toBe(Zap)
    expect(iconOf('bulk-wildcard-deactivate')).toBe(ZapOff)
    const moveItems = buildBulkMenuItems({ count: 2, standalone: false, wildcardBulk: false })
      .filter((item) => item.id === 'bulk-move')
    expect(moveItems[0]?.icon).toBe(FolderInput)
  })
})
