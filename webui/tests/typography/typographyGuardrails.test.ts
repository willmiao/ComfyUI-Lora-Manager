import { readFileSync, readdirSync, statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_DIR = resolve(process.cwd(), 'src')
const ARBITRARY_FONT_SIZE = /(?<![\w-])text-\[(\d+(?:\.\d+)?)px\]/g

// Baseline measured 2026-12-27 across webui/src/**/*.{vue,ts}: 406 occurrences in 34 files
// (down from 482 after normalizing the detail and recipe detail typography to semantic tokens).
// This is a ratchet: migrate to semantic type tokens/lm-t-* classes and lower the budget;
// never raise it for new code.
const BUDGET = 406

function walkSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = resolve(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkSourceFiles(full))
    else if (full.endsWith('.ts') || full.endsWith('.vue')) out.push(full)
  }
  return out
}

function countArbitraryFontSizes() {
  let total = 0
  const perFile: Array<{ file: string; count: number }> = []
  for (const file of walkSourceFiles(SRC_DIR)) {
    const text = readFileSync(file, 'utf-8')
    const count = Array.from(text.matchAll(ARBITRARY_FONT_SIZE)).length
    if (count > 0) {
      total += count
      perFile.push({ file: relative(resolve(process.cwd()), file), count })
    }
  }
  perFile.sort((a, b) => b.count - a.count)
  return { total, perFile }
}

describe('typography guardrails', () => {
  it('arbitrary text-[Npx] font sizes never grow (ratchet budget only decreases)', () => {
    const { total, perFile } = countArbitraryFontSizes()
    const topOffenders = perFile
      .slice(0, 8)
      .map(({ file, count }) => `${file} (${count})`)
      .join(', ')
    const message =
      `Arbitrary text-[Npx] font sizes grew from ${BUDGET} to ${total}. ` +
      'Use semantic lm-t-* utilities or shared type tokens instead; only reduce the budget. ' +
      `Top offenders: ${topOffenders}`
    expect(total, message).toBeLessThanOrEqual(BUDGET)
  })
})
