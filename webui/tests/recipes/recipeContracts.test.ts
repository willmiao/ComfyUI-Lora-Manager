import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const RECIPES_DIR = resolve(process.cwd(), 'src/features/recipes')
const EN_JSON = JSON.parse(readFileSync(resolve(process.cwd(), '../locales/en.json'), 'utf-8')) as Record<string, unknown>

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = resolve(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (full.endsWith('.ts') || full.endsWith('.vue')) out.push(full)
  }
  return out
}

function hasKey(dotted: string): boolean {
  let node: unknown = EN_JSON
  for (const part of dotted.split('.')) {
    if (!node || typeof node !== 'object' || !(part in (node as Record<string, unknown>))) return false
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string'
}

describe('Recipes feature static contracts', () => {
  const files = walk(RECIPES_DIR)

  it('uses 2-argument t() calls with zero inline English fallbacks (铁律 8)', () => {
    for (const file of files) {
      const src = readFileSync(file, 'utf-8')
      // Match t('key', ...) with a third argument: t( '...', { ... } , 'fallback' )
      const threeArg = /\bt\(\s*['"][^'"]+['"]\s*,\s*(?:\{[^}]*\}|undefined)\s*,\s*['"`]/g
      const matches = src.match(threeArg) || []
      expect(matches, `${file} contains 3-arg t() fallbacks`).toEqual([])
    }
  })

  it('references only i18n keys present in locales/en.json', () => {
    const keyRe = /\bt\(\s*['"]([^'"]+)['"]/g
    for (const file of files) {
      const src = readFileSync(file, 'utf-8')
      let m: RegExpExecArray | null
      while ((m = keyRe.exec(src)) !== null) {
        const key = m[1]!
        // Dynamic concatenations such as `...${...}` are skipped.
        if (key.includes('${')) continue
        expect(hasKey(key), `${file.replace(RECIPES_DIR, '')}: missing key ${key}`).toBe(true)
      }
    }
  })

  it('context menu excludes Edit metadata / Open details and keeps flyout & Delete group', () => {
    expect(existsSync(resolve(RECIPES_DIR, 'components/RecipeContextMenu.vue'))).toBe(false)
    const modelActionsSrc = readFileSync(resolve(process.cwd(), 'src/features/library/modelActions.ts'), 'utf-8')
    const viewSrc = readFileSync(resolve(process.cwd(), 'src/features/library/LibraryView.vue'), 'utf-8')
    expect(modelActionsSrc).toContain("if (ctx.libraryKind === 'recipes')")
    expect(modelActionsSrc).not.toContain('Edit metadata')
    expect(modelActionsSrc).not.toContain('Open details')
    expect(modelActionsSrc).toContain('danger: true')
    expect(modelActionsSrc).toContain('children:')
    expect(modelActionsSrc).toContain('send-append')
    expect(modelActionsSrc).toContain('send-replace')
    expect(modelActionsSrc).toContain("testid: 'recipe-menu-move'")
    expect(modelActionsSrc).toContain("testid: 'recipe-menu-delete'")
    expect(modelActionsSrc).toContain("testid: 'recipe-menu-send-workflow'")
    expect(viewSrc).toContain('<ModelContextMenu')
    expect(viewSrc).not.toContain('RecipeContextMenu')
    expect(viewSrc).not.toContain('onRecipeMenuSelect')
  })

  it('uses real buttons and switches (no emoji labels in Recipes components)', () => {
    const emojiRe = /[\u{1F300}-\u{1FAFF}]/u
    for (const file of files.filter((f) => f.endsWith('.vue'))) {
      const src = readFileSync(file, 'utf-8')
      const tpl = src.slice(src.indexOf('<template'))
      expect(emojiRe.test(tpl), `${file} contains emoji in template`).toBe(false)
    }
  })
})
