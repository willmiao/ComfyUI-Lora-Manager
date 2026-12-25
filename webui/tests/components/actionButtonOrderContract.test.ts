import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_DIR = resolve(process.cwd(), 'src')

function walkVueFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = resolve(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkVueFiles(full))
    else if (full.endsWith('.vue')) out.push(full)
  }
  return out
}

interface ButtonNode {
  open: string
  body: string
  start: number
  end: number
  line: number
}

function parseButtons(template: string, _fileOffset = 0): ButtonNode[] {
  // Non-nested button matcher: Vue action buttons do not nest buttons inside buttons.
  const srcRe = /<button\b(?:(?!<\/?button\b)[\s\S])*?<\/button>/g
  const nodes: ButtonNode[] = []
  let m: RegExpExecArray | null
  while ((m = srcRe.exec(template)) !== null) {
    const blk = m[0]
    const openEnd = blk.indexOf('>') + 1
    const open = blk.slice(0, openEnd)
    const body = blk.slice(openEnd, -9)
    nodes.push({ open, body, start: m.index, end: m.index + blk.length, line: template.slice(0, m.index).split('\n').length })
  }
  return nodes
}

function templateRegion(sfc: string): { text: string; offset: number } {
  const start = sfc.indexOf('<template')
  if (start === -1) return { text: '', offset: 0 }
  return { text: sfc.slice(start), offset: start }
}

const SAVE_RE = /['"]common\.actions\.(save|apply|confirm)['"]/
const CANCEL_RE = /['"]common\.actions\.cancel['"]/

describe('P1 Rule 9 — action button order contract (次左主右)', () => {
  it('never places a text Save/Apply/Confirm button before its adjacent text Cancel button in DOM order', () => {
    const violations: string[] = []
    for (const file of walkVueFiles(SRC_DIR)) {
      const raw = readFileSync(file, 'utf-8')
      const { text: tpl, offset } = templateRegion(raw)
      const buttons = parseButtons(tpl, offset)
      const rawLines = raw.split('\n')
      for (let i = 0; i < buttons.length - 1; i++) {
        const a = buttons[i]!
        const b = buttons[i + 1]!
        const gap = tpl.slice(a.end, b.start)
        // Only allow pure markup / comment / whitespace between adjacent action buttons (no text labels between them).
        const strippedGap = gap.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').trim()
        if (strippedGap !== '' || gap.length > 800) continue
        if (SAVE_RE.test(a.body) && CANCEL_RE.test(b.body)) {
          const lineNo = raw.slice(0, offset + a.start).split('\n').length
          violations.push(`${file.replace(process.cwd() + '/', '')}:${lineNo} -> ${rawLines[lineNo - 1]?.trim().slice(0, 100)}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('never uses flex-row-reverse to fake button visual order (keeps keyboard Tab order truthful)', () => {
    const offenders: string[] = []
    for (const file of walkVueFiles(SRC_DIR)) {
      const raw = readFileSync(file, 'utf-8')
      const { text: tpl } = templateRegion(raw)
      if (tpl.includes('flex-row-reverse')) offenders.push(file.replace(process.cwd() + '/', ''))
    }
    expect(offenders).toEqual([])
  })

  it('ModelDetailSheet inline save editors always place Cancel immediately before Save in DOM', () => {
    const raw = readFileSync(resolve(SRC_DIR, 'features/detail/ModelDetailSheet.vue'), 'utf-8')
    const { text: tpl } = templateRegion(raw)
    const buttons = parseButtons(tpl, 0)
    const saveButtons = buttons.filter((b) => b.open.includes('lm-inline-save-btn'))
    expect(saveButtons.length).toBeGreaterThanOrEqual(9)
    for (const s of saveButtons) {
      const idx = buttons.indexOf(s)
      const prev = buttons[idx - 1]
      expect(prev, `no preceding button before ${s.open}`).toBeDefined()
      expect(CANCEL_RE.test(prev!.body), `Cancel text button missing before ${s.open.slice(0, 80)}`).toBe(true)
      const gap = tpl.slice(prev!.end, s.start).replace(/<[^>]+>/g, '').trim()
      expect(gap, `non-markup content between Cancel and Save: ${s.open.slice(0, 60)}`).toBe('')
    }
  })
})
