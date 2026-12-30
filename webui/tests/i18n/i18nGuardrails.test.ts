import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_DIR = resolve(process.cwd(), 'src')
const EN_CATALOG = JSON.parse(
  readFileSync(resolve(process.cwd(), '../locales/en.json'), 'utf-8'),
) as Record<string, unknown>

function hasCatalogKey(key: string): boolean {
  let cur: unknown = EN_CATALOG
  for (const part of key.split('.')) {
    if (!cur || typeof cur !== 'object' || !(part in (cur as Record<string, unknown>))) return false
    cur = (cur as Record<string, unknown>)[part]
  }
  return true
}

function walkSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = resolve(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkSourceFiles(full))
    else if (full.endsWith('.ts') || full.endsWith('.vue')) out.push(full)
  }
  return out
}

interface ParsedCall {
  args: string[]
}

function parseTCalls(text: string): ParsedCall[] {
  const calls: ParsedCall[] = []
  const re = /(?<![\w.])t\(/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    let i = re.lastIndex
    let parenDepth = 1
    let braceDepth = 0
    const args: string[] = []
    let start = i
    let quote: string | null = null
    while (i < text.length && parenDepth > 0) {
      const ch = text[i]!
      if (quote) {
        if (ch === '\\') {
          i += 2
          continue
        }
        if (ch === quote) quote = null
      } else {
        if (ch === "'" || ch === '"' || ch === '`') quote = ch
        else if (ch === '(') parenDepth += 1
        else if (ch === ')') {
          if (parenDepth === 1 && braceDepth === 0) {
            args.push(text.slice(start, i).trim())
            break
          }
          parenDepth -= 1
        } else if (ch === '{' || ch === '[') {
          braceDepth += 1
        } else if (ch === '}' || ch === ']') {
          braceDepth = Math.max(0, braceDepth - 1)
        } else if (ch === ',' && parenDepth === 1 && braceDepth === 0) {
          args.push(text.slice(start, i).trim())
          start = i + 1
        }
      }
      i += 1
    }
    calls.push({ args })
  }
  return calls
}

const ALL_T_CALLS = walkSourceFiles(SRC_DIR).flatMap((file) =>
  parseTCalls(readFileSync(file, 'utf-8')).map((call) => ({ file, call })),
)

describe('i18n guardrails (P1 rule 8)', () => {
  it('every literal t() key exists in locales/en.json (no fallback-only strings)', () => {
    const missing: string[] = []
    for (const { call } of ALL_T_CALLS) {
      const a0 = call.args[0]
      if (!a0) continue
      const m = /^(['"])([^'"]+)\1$/.exec(a0)
      if (!m) continue
      if (!hasCatalogKey(m[2]!)) missing.push(m[2]!)
    }
    expect(missing).toEqual([])
  })

  it('inline t() fallback count never grows (ratchet budget only decreases)', () => {
    // Fallback text is shadowed by locales/en.json at runtime. Do not add new inline fallbacks;
    // add or reuse keys in locales/en.json and pass params as the 2nd argument instead.
    // True baseline measured 2026-12-27 with paren+brace-depth parser (old budget 663 miscounted
    // object/array commas in 2-arg params as extra arguments); lowered to 26 after consolidating
    // the header nav label lookups.
    const budget = 26
    const current = ALL_T_CALLS.filter(({ call }) => call.args.length >= 3).length
    expect(current).toBeLessThanOrEqual(budget)
  })

  it('Batch-1 cleaned files contain zero inline t() fallbacks', () => {
    const cleanFiles = [
      'src/features/download/components/DownloadWizard.vue',
      'src/features/library/components/AgentEnrichSetupDialog.vue',
    ]
    for (const rel of cleanFiles) {
      const text = readFileSync(resolve(process.cwd(), rel), 'utf-8')
      const withFallback = parseTCalls(text).filter((c) => c.args.length >= 3)
      expect(withFallback, rel).toEqual([])
    }
  })

  it('uses the Civitai brand spelling throughout New UI source and English copy', () => {
    const files = [resolve(process.cwd(), '../locales/en.json'), ...walkSourceFiles(SRC_DIR)]
    const offenders = files
      .filter((file) => readFileSync(file, 'utf-8').includes('CivitAI'))
      .map((file) => file.replace(process.cwd(), ''))
    expect(offenders).toEqual([])
  })

  it('keeps previously hardcoded accessible and visible strings behind t()', () => {
    const expectations: Array<[string, string, string]> = [
      ['src/components/AppSettingsDialog.vue', 'aria-label="Settings sections"', "t('webui.settings.sectionsAria', {})"],
      ['src/components/AppSettingsDialog.vue', 'placeholder="Folder name"', "t('settings.directoryPicker.newFolderPlaceholder', {})"],
      ['src/features/library/components/ModelCard.vue', '>EXCLUDED<', "t('webui.library.excludedBadge', {})"],
      ['src/features/library/components/ModelCard.vue', 'aria-label="More actions"', "t('webui.library.moreActions', {})"],
      ['src/features/duplicates/components/DuplicatesWorkspace.vue', 'aria-label="Close"', "t('common.actions.close', {})"],
      ['src/features/startup/components/StartupMetadataPrompt.vue', 'aria-label="Fetch metadata"', "t('banners.bulkFetchPrompt.fetch', {})"],
    ]
    for (const [rel, hardcoded, keyed] of expectations) {
      const text = readFileSync(resolve(process.cwd(), rel), 'utf-8')
      expect(text, rel).not.toContain(hardcoded)
      expect(text, rel).toContain(keyed)
    }
  })
})
