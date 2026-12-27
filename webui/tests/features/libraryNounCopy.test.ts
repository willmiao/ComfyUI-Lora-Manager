import { beforeEach, describe, expect, it } from 'vitest'
import {
  bulkDeleteConfirmCopy,
  bulkDoneSummaryText,
  deletedToastText,
  libraryPluralNoun,
  librarySingularNoun,
  moveDoneToastText,
} from '@/features/library/libraryNounCopy'
import { getModelLibraryProfile } from '@/features/library/modelLibraryProfile'
import { setI18nMessagesForTests } from '@/i18n'
import enCatalog from '../../../locales/en.json'

const NEW_KEYS = {
  nouns: {
    singular: {
      lora: 'LoRA',
      model: 'model',
      checkpoint: 'checkpoint',
      embedding: 'embedding',
      other: 'other model',
      workflow: 'workflow',
      wildcard: 'wildcard',
      recipe: 'recipe',
    },
    plural: {
      lora: 'LoRAs',
      model: 'models',
      checkpoint: 'checkpoints',
      embedding: 'embeddings',
      other: 'other models',
      workflow: 'workflows',
      wildcard: 'wildcards',
      recipe: 'recipes',
    },
  },
  confirmDeleteNounTitle: 'Delete {type}',
  confirmDeleteNounBody: 'Are you sure you want to delete this {type} and its associated files?',
  confirmBulkDeleteNounTitle: 'Delete {count} {type}',
  confirmBulkDeleteNounBody: 'Delete {count} {type} from your library?',
  bulkDeleteNounLabel: 'Delete {count} {type}…',
  bulkDoneNounSummary: 'Updated {count} {type}',
  movedNoun: 'Moved {count} {type}',
  deletedNounToast: 'Deleted {count} {type}',
}

function mergedCatalog(): Record<string, unknown> {
  const base = structuredClone(enCatalog) as Record<string, Record<string, unknown>>
  const webui = base.webui || {}
  const library = (webui.library as Record<string, unknown>) || {}
  webui.library = { ...library, ...structuredClone(NEW_KEYS) }
  base.webui = webui
  return base
}

beforeEach(() => {
  setI18nMessagesForTests('en', mergedCatalog())
})

describe('library noun profile and helpers', () => {
  it('profiles point nounKey/pluralNounKey at real allocated keys', () => {
    const cases: Array<[string, string, string, string, string]> = [
      ['loras', 'lora', 'LoRA', 'lora', 'LoRAs'],
      ['checkpoints', 'checkpoint', 'checkpoint', 'checkpoint', 'checkpoints'],
      ['embeddings', 'embedding', 'embedding', 'embedding', 'embeddings'],
      ['other', 'other', 'other model', 'other', 'other models'],
      ['workflows', 'workflow', 'workflow', 'workflow', 'workflows'],
      ['wildcards', 'wildcard', 'wildcard', 'wildcard', 'wildcards'],
      ['recipes', 'recipe', 'recipe', 'recipe', 'recipes'],
    ]
    for (const [prefix, key, singular, _pluralKey, plural] of cases) {
      const profile = getModelLibraryProfile(prefix)
      expect(profile.nounKey).toBe(`webui.library.nouns.singular.${key}`)
      expect(profile.pluralNounKey).toBe(`webui.library.nouns.plural.${key}`)
      expect(profile.nounFallback).toBeTruthy()
      expect(librarySingularNoun(prefix)).toBe(singular)
      expect(libraryPluralNoun(prefix)).toBe(plural)
    }
    const fallback = getModelLibraryProfile('unknown-thing')
    expect(fallback.nounKey).toBe('webui.library.nouns.singular.model')
    expect(fallback.pluralNounKey).toBe('webui.library.nouns.plural.model')
    expect(librarySingularNoun('unknown-thing')).toBe('model')
    expect(libraryPluralNoun('unknown-thing')).toBe('models')
    // Undefined defaults to the loras profile via getModelLibraryProfile.
    expect(libraryPluralNoun(undefined)).toBe('LoRAs')
    expect(librarySingularNoun(undefined)).toBe('LoRA')
  })

  it('bulkDoneSummaryText preserves loras/recipes keys and uses noun summary elsewhere', () => {
    expect(bulkDoneSummaryText('loras', 3)).toBe('3 models updated')
    expect(bulkDoneSummaryText('recipes', 2)).toBe('2 recipes updated')
    expect(bulkDoneSummaryText('checkpoints', 4)).toBe('Updated 4 checkpoints')
    expect(bulkDoneSummaryText('embeddings', 2)).toBe('Updated 2 embeddings')
    expect(bulkDoneSummaryText('other', 5)).toBe('Updated 5 other models')
    expect(bulkDoneSummaryText('workflows', 2)).toBe('Updated 2 workflows')
    expect(bulkDoneSummaryText('wildcards', 6)).toBe('Updated 6 wildcards')
  })

  it('moveDoneToastText picks singular/plural per library kind', () => {
    expect(moveDoneToastText('loras', 1)).toBe('Model moved')
    expect(moveDoneToastText('loras', 3)).toBe('3 models moved')
    expect(moveDoneToastText('recipes', 1)).toBe('Moved 1 recipe')
    expect(moveDoneToastText('recipes', 3)).toBe('Moved 3 recipes')
    expect(moveDoneToastText('checkpoints', 1)).toBe('Moved 1 checkpoint')
    expect(moveDoneToastText('checkpoints', 3)).toBe('Moved 3 checkpoints')
    expect(moveDoneToastText('other', 2)).toBe('Moved 2 other models')
    expect(moveDoneToastText('wildcards', 1)).toBe('Moved 1 wildcard')
  })

  it('deletedToastText handles partial delete and per-kind full delete', () => {
    expect(deletedToastText('checkpoints', 2, 5)).toBe('Deleted 2 of 5 items')
    expect(deletedToastText('recipes', 1, 4)).toBe('Deleted 1 of 4 items')
    expect(deletedToastText('loras', 3, 3)).toBe('Deleted models: 3')
    expect(deletedToastText('recipes', 1, 1)).toBe('Deleted recipe')
    expect(deletedToastText('recipes', 4, 4)).toBe('Deleted 4 recipes')
    expect(deletedToastText('embeddings', 1, 1)).toBe('Deleted 1 embedding')
    expect(deletedToastText('embeddings', 3, 3)).toBe('Deleted 3 embeddings')
    expect(deletedToastText('workflows', 2, 2)).toBe('Deleted 2 workflows')
  })
})

describe('bulkDeleteConfirmCopy', () => {
  it('returns empty overrides for loras so default dialog copy applies', () => {
    expect(bulkDeleteConfirmCopy('loras', 'delete', 1)).toEqual({ title: '', message: '', warning: '', acceptLabel: '' })
    expect(bulkDeleteConfirmCopy('loras', 'bulk-delete', 4)).toEqual({ title: '', message: '', warning: '', acceptLabel: '' })
  })

  it('preserves existing recipe confirm strings', () => {
    expect(bulkDeleteConfirmCopy('recipes', 'delete', 1)).toEqual({
      title: 'Delete recipe?',
      message: 'Are you sure you want to delete this recipe?',
      warning: 'This action can be undone for 20 seconds.',
      acceptLabel: 'Delete',
    })
    expect(bulkDeleteConfirmCopy('recipes', 'bulk-delete', 3)).toEqual({
      title: 'Delete 3 recipes?',
      message: 'Delete 3 recipes from your library? LoRA files are not affected.',
      warning: 'This action can be undone for 20 seconds.',
      acceptLabel: 'Delete 3 recipes',
    })
  })

  it('preserves existing workflow confirm strings', () => {
    expect(bulkDeleteConfirmCopy('workflows', 'delete', 1)).toEqual({
      title: 'Delete Workflow',
      message: 'Are you sure you want to delete this workflow and all associated files?',
      warning: '',
      acceptLabel: 'Delete',
    })
    expect(bulkDeleteConfirmCopy('workflows', 'bulk-delete', 2)).toEqual({
      title: 'Delete Multiple Workflows',
      message: 'Are you sure you want to delete all selected workflows and their associated files?',
      warning: '',
      acceptLabel: 'Delete',
    })
  })

  it('builds noun-specific confirm copy for other model libraries', () => {
    expect(bulkDeleteConfirmCopy('checkpoints', 'delete', 1)).toEqual({
      title: 'Delete checkpoint',
      message: 'Are you sure you want to delete this checkpoint and its associated files?',
      warning: 'This will permanently delete the file after 20 seconds unless you undo.',
      acceptLabel: 'Delete',
    })
    expect(bulkDeleteConfirmCopy('checkpoints', 'bulk-delete', 5)).toEqual({
      title: 'Delete 5 checkpoints',
      message: 'Delete 5 checkpoints from your library?',
      warning: 'This will permanently delete the file after 20 seconds unless you undo.',
      acceptLabel: 'Delete',
    })
    expect(bulkDeleteConfirmCopy('embeddings', 'delete', 1).title).toBe('Delete embedding')
    expect(bulkDeleteConfirmCopy('wildcards', 'bulk-delete', 2).title).toBe('Delete 2 wildcards')
    expect(bulkDeleteConfirmCopy('other', 'bulk-delete', 2).message).toBe('Delete 2 other models from your library?')
  })
})
