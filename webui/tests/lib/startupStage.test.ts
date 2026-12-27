import { describe, expect, it } from 'vitest'
import enCatalog from '../../../locales/en.json'
import {
  PAGE_TYPE_BY_SCANNER_KEY,
  currentStageLabel,
  etaLabel,
  libraryLabelKey,
  moduleInitTitleKey,
  pageTypeForScanner,
  scanStageIndex,
  stepperLabel,
} from '@/lib/startupStage'

function hasKey(key: string): boolean {
  let cur: unknown = enCatalog
  for (const part of key.split('.')) {
    if (!cur || typeof cur !== 'object' || !(part in (cur as Record<string, unknown>))) return false
    cur = (cur as Record<string, unknown>)[part]
  }
  return typeof cur === 'string'
}

describe('startupStage helpers (zero locale additions)', () => {
  it('maps every scanner key to its pageType and all dynamic label keys exist in en.json', () => {
    for (const [scannerKey, pageType] of Object.entries(PAGE_TYPE_BY_SCANNER_KEY)) {
      expect(pageTypeForScanner(scannerKey)).toBe(pageType)
      expect(hasKey(libraryLabelKey(pageType))).toBe(true)
      expect(hasKey(moduleInitTitleKey(pageType))).toBe(true)
    }
    for (let i = 0; i < 4; i++) expect(hasKey(['initialization.message', 'common.scanProgress.stages.scan_folders', 'common.scanProgress.stages.process_models', 'common.scanProgress.stages.finalizing'][i]!)).toBe(true)
  })

  it('maps backend stages to 4 stepper steps and localized labels (no raw stage keys)', () => {
    expect(scanStageIndex('loading_cache')).toBe(0)
    expect(scanStageIndex('scan_folders')).toBe(1)
    expect(scanStageIndex('count_models')).toBe(1)
    expect(scanStageIndex('process_models')).toBe(2)
    expect(scanStageIndex('finalizing')).toBe(3)

    for (const stage of ['loading_cache', 'scan_folders', 'count_models', 'process_models', 'finalizing']) {
      const label = currentStageLabel(stage, 1200)
      expect(label.length).toBeGreaterThan(2)
      expect(label).not.toBe(stage)
      expect(label).not.toContain(stage)
    }
    for (let i = 0; i < 4; i++) {
      expect(stepperLabel(i)).not.toContain('common.')
    }
  })

  it('formats ETA from byte rate using existing translated keys', () => {
    expect(etaLabel(undefined)).toBe('Estimating time...')
    expect(etaLabel(30)).toBe('Less than a minute remaining')
    expect(etaLabel(180)).toBe('~3 min remaining')
    expect(etaLabel(3900)).toContain('hr')
  })
})
