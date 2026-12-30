import { t } from '@/i18n'
import { getModelLibraryProfile } from './modelLibraryProfile'

/** Localized singular noun for a library (`LoRA`, `checkpoint`, `workflow`, ...). */
export function librarySingularNoun(apiPrefix: string | undefined): string {
  const profile = getModelLibraryProfile(apiPrefix)
  return t(profile.nounKey, {})
}

/** Localized plural noun for a library (`LoRAs`, `checkpoints`, `workflows`, ...). */
export function libraryPluralNoun(apiPrefix: string | undefined): string {
  const profile = getModelLibraryProfile(apiPrefix)
  return t(profile.pluralNounKey, {})
}

/** Toast shown after a bulk update loop finishes. */
export function bulkDoneSummaryText(apiPrefix: string | undefined, count: number): string {
  const kind = apiPrefix || 'loras'
  if (kind === 'loras') return t('webui.bulk.doneSummary', { count })
  if (kind === 'recipes') return t('webui.recipes.bulkDoneSummary', { count })
  return t('webui.library.bulkDoneNounSummary', { count, type: libraryPluralNoun(apiPrefix) })
}

/** Toast shown after moving one or more items succeeds. */
export function moveDoneToastText(apiPrefix: string | undefined, count: number): string {
  const kind = apiPrefix || 'loras'
  if (kind === 'loras') {
    return count === 1 ? t('webui.bulk.movedOne', {}) : t('webui.bulk.movedMany', { count })
  }
  if (kind === 'recipes') {
    return count === 1 ? t('webui.recipes.moveSuccessOne', { count: 1 }) : t('webui.recipes.moveSuccessMany', { count })
  }
  return t('webui.library.movedNoun', {
    count,
    type: count === 1 ? librarySingularNoun(apiPrefix) : libraryPluralNoun(apiPrefix),
  })
}

/** Toast shown after a delete completes (including partial failures). */
export function deletedToastText(apiPrefix: string | undefined, totalDeleted: number, totalRequested: number): string {
  if (totalDeleted < totalRequested) {
    return t('webui.bulk.deletedPartial', { deleted: totalDeleted, total: totalRequested })
  }
  const kind = apiPrefix || 'loras'
  if (kind === 'loras') return t('webui.bulk.deletedToastCount', { count: totalDeleted })
  if (kind === 'recipes') {
    return totalDeleted === 1
      ? t('webui.recipes.deletedOneToast', {})
      : t('webui.recipes.deletedManyToast', { count: totalDeleted })
  }
  return t('webui.library.deletedNounToast', {
    count: totalDeleted,
    type: totalDeleted === 1 ? librarySingularNoun(apiPrefix) : libraryPluralNoun(apiPrefix),
  })
}

export interface DeleteConfirmCopy {
  title: string
  message: string
  warning: string
  acceptLabel: string
}

/**
 * Confirm-dialog overrides per library for delete / bulk-delete.
 * `loras` returns empty strings so ModelConfirmDialog keeps its default LoRA copy.
 */
export function bulkDeleteConfirmCopy(
  apiPrefix: string | undefined,
  kind: 'delete' | 'bulk-delete',
  count: number,
): DeleteConfirmCopy {
  const libraryKind = apiPrefix || 'loras'
  const isBulk = kind === 'bulk-delete'

  if (libraryKind === 'loras') {
    return { title: '', message: '', warning: '', acceptLabel: '' }
  }

  if (libraryKind === 'recipes') {
    return {
      title: isBulk ? t('webui.recipes.deleteTitleMany', { count }) : t('webui.recipes.deleteTitleOne', {}),
      message: isBulk ? t('webui.recipes.deleteBodyMany', { count }) : t('recipes.deleteModal.message', {}),
      warning: t('modals.deleteRecipe.recoverableWarning', {}),
      acceptLabel: isBulk ? t('webui.recipes.bulkDeleteCta', { count }) : t('common.actions.delete', {}),
    }
  }

  if (libraryKind === 'workflows') {
    return {
      title: isBulk ? t('workflows.modals.bulkDelete.title', {}) : t('workflows.modals.delete.title', {}),
      message: isBulk ? t('workflows.modals.bulkDelete.message', {}) : t('workflows.modals.delete.message', {}),
      warning: '',
      acceptLabel: t('common.actions.delete', {}),
    }
  }

  const nounType = count === 1 ? librarySingularNoun(apiPrefix) : libraryPluralNoun(apiPrefix)
  if (isBulk) {
    return {
      title: t('webui.library.confirmBulkDeleteNounTitle', { count, type: nounType }),
      message: t('webui.library.confirmBulkDeleteNounBody', { count, type: nounType }),
      warning: t('modals.deleteModel.recoverableWarning', {}),
      acceptLabel: t('common.actions.delete', {}),
    }
  }
  const singularType = librarySingularNoun(apiPrefix)
  return {
    title: t('webui.library.confirmDeleteNounTitle', { type: singularType }),
    message: t('webui.library.confirmDeleteNounBody', { type: singularType }),
    warning: t('modals.deleteModel.recoverableWarning', {}),
    acceptLabel: t('common.actions.delete', {}),
  }
}

export interface LibraryEmptyStateCopy {
  title: string
  body: string
  clearFiltersLabel: string
  backToRootLabel: string
}

/**
 * Copy for the library grid empty state. Distinguishes an active narrowing
 * filter (no matches) from an empty folder and a truly empty library, and
 * names the library's own items instead of always saying LoRAs.
 */
export function libraryEmptyStateCopy(
  apiPrefix: string | undefined,
  state: { narrowed: boolean; inFolder: boolean; rootLabel: string; listViewScope?: boolean },
): LibraryEmptyStateCopy {
  const kind = apiPrefix || 'loras'
  const clearFiltersLabel =
    kind === 'recipes' ? t('webui.recipes.clearFilters', {}) : t('webui.library.clearFilters', {})
  const backToRootLabel =
    kind === 'loras'
      ? t('webui.library.backToRoot', {})
      : t('webui.library.backToRootNoun', { root: state.rootLabel })

  // List view browses one folder level at a time. When only subfolders hold
  // items, say so instead of claiming the whole library is empty.
  if (state.listViewScope) {
    const type = libraryPluralNoun(apiPrefix)
    return {
      title: t('webui.library.listScopeEmptyTitleNoun', { type }),
      body: t('webui.library.listScopeEmptyBody', { type }),
      clearFiltersLabel,
      backToRootLabel,
    }
  }

  if (kind === 'recipes') {
    return {
      title: state.narrowed
        ? t('webui.recipes.emptyFilterTitle', {})
        : state.inFolder
          ? t('webui.recipes.emptyFolderTitle', {})
          : t('webui.recipes.emptyLibraryTitle', {}),
      body: state.narrowed
        ? t('webui.library.noResultsBody', {})
        : state.inFolder
          ? t('webui.recipes.emptyFolderBody', {})
          : t('webui.recipes.emptyLibraryBody', {}),
      clearFiltersLabel,
      backToRootLabel,
    }
  }

  const type = libraryPluralNoun(apiPrefix)
  if (kind === 'loras') {
    return {
      title: state.narrowed
        ? t('webui.library.noResultsTitleNoun', { type })
        : state.inFolder
          ? t('webui.library.folderEmptyTitleNoun', { type })
          : t('webui.library.emptyTitle', {}),
      body: state.narrowed
        ? t('webui.library.noResultsBody', {})
        : state.inFolder
          ? t('webui.library.folderEmptyBody', {})
          : t('webui.library.emptyBody', {}),
      clearFiltersLabel,
      backToRootLabel,
    }
  }

  return {
    title: state.narrowed
      ? t('webui.library.noResultsTitleNoun', { type })
      : state.inFolder
        ? t('webui.library.folderEmptyTitleNoun', { type })
        : t('webui.library.emptyTitleNoun', { type }),
    body: state.narrowed
      ? t('webui.library.noResultsBody', {})
      : state.inFolder
        ? t('webui.library.folderEmptyBodyNoun', { type })
        : t('webui.library.emptyBodyNoun', { type }),
    clearFiltersLabel,
    backToRootLabel,
  }
}
