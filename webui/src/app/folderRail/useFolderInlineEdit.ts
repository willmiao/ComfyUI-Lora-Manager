import { nextTick, onBeforeUnmount, reactive, watch, type ComputedRef } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import type { ResolveFolderCandidate } from '@/api/lora'
import type { ModelApi } from '@/api/modelApi'
import { combineRootAndRelativePath } from '@/features/library/cardDragMove'
import {
  joinRelativeSubfolder,
  rekeyFolderPath,
  validateFolderLeafName,
} from '@/features/library/folderActions'
import type { LibraryFilters } from '@/features/library/libraryQuery'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { normalizeRootPath, preferredFolderCandidate } from './folderPaths'

export interface FolderInlineTreeContext {
  sessionValidFolders: Set<string>
  expandForCreateParent: (parentRel: string) => void
  registerCreatedFolder: (newRel: string) => void
  applyRenamedFolder: (oldRel: string, newRel: string) => void
}

export interface UseFolderInlineEditOptions {
  apiPrefix: string
  modelApi: ModelApi
  folderTreeKey: readonly unknown[]
  filters: ComputedRef<LibraryFilters>
  update: (
    patch: Partial<LibraryFilters>,
    options?: { push?: boolean; sortKey?: string },
  ) => Promise<unknown>
  tree: FolderInlineTreeContext
}

/**
 * Inline create/rename flow for the folder tree. Owns the inline row state and
 * talks to the bound library API so the sidebar template stays presentational.
 */
export function useFolderInlineEdit(options: UseFolderInlineEditOptions) {
  const { apiPrefix, modelApi, folderTreeKey, filters, update, tree } = options
  const queryClient = useQueryClient()
  const toast = useToastStore()
  const ui = useUiStore()

  const folderInline = reactive({
    open: false,
    mode: 'new-sub' as 'new-sub' | 'rename',
    parentRel: '',
    oldRel: '',
    initialValue: '',
    value: '',
    candidates: [] as ResolveFolderCandidate[],
    selectedCandidatePath: '',
    loadingCandidates: false,
    busy: false,
    error: '',
  })

  watch(() => folderInline.open, (open) => {
    if (!open) return
    nextTick(() => {
      const row = document.querySelector<HTMLElement>('[data-testid="folder-inline-row"]')
      row?.scrollIntoView?.({ block: 'nearest' })
      const el = document.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')
      el?.focus()
      el?.select()
    })
  })

  let inlineCandidatesSeq = 0
  let inlineCandidatesPromise: Promise<void> | null = null
  let blurTimer: ReturnType<typeof setTimeout> | null = null

  function closeFolderInline(restoreFocus = false): void {
    const returnRel = folderInline.mode === 'rename' ? folderInline.oldRel : folderInline.parentRel
    const wasOpen = folderInline.open
    inlineCandidatesSeq += 1
    if (blurTimer) {
      clearTimeout(blurTimer)
      blurTimer = null
    }
    folderInline.open = false
    folderInline.busy = false
    folderInline.error = ''
    folderInline.candidates = []
    folderInline.selectedCandidatePath = ''
    if (restoreFocus && wasOpen) {
      nextTick(() => {
        const rowEl = returnRel
          ? Array.from(document.querySelectorAll<HTMLElement>('[data-folder-rel]')).find(
              (el) => el.getAttribute('data-folder-rel') === returnRel,
            )
          : undefined
        const target = rowEl?.querySelector<HTMLElement>('button') || null
        const fallback = document.querySelector<HTMLElement>('[data-testid="folder-new-root"]')
        ;(target || fallback)?.focus({ preventScroll: true })
      })
    }
  }

  function onInlineFocusout(event: FocusEvent): void {
    const container = event.currentTarget as HTMLElement | null
    if (!container) return
    const nextTarget = event.relatedTarget as Node | null
    if (nextTarget && container.contains(nextTarget)) return
    if (blurTimer) clearTimeout(blurTimer)
    blurTimer = setTimeout(() => {
      blurTimer = null
      if (!folderInline.open || folderInline.busy) return
      if (container.contains(document.activeElement)) return
      closeFolderInline(false)
    }, 100)
  }

  function onInlineFocusin(): void {
    if (blurTimer) {
      clearTimeout(blurTimer)
      blurTimer = null
    }
  }

  onBeforeUnmount(() => {
    if (blurTimer) clearTimeout(blurTimer)
  })

  function resolveDefaultRootFromRoots(roots: string[]): string {
    const cleanRoots = (roots || []).filter(Boolean)
    const configured = String(ui.settings.default_lora_root || '')
    const confNorm = normalizeRootPath(configured)
    if (confNorm) {
      const match = cleanRoots.find((r) => normalizeRootPath(r) === confNorm)
      if (match) return match
    }
    return cleanRoots[0] || configured
  }

  const defaultRootSetting = () => String(ui.settings.default_lora_root || '')

  async function loadCreateContext(parentRel: string): Promise<void> {
    const seq = ++inlineCandidatesSeq
    folderInline.loadingCandidates = true
    try {
      const parentRes = parentRel ? await modelApi.resolveFolder(parentRel).catch(() => null) : null
      if (seq !== inlineCandidatesSeq || !folderInline.open || folderInline.mode !== 'new-sub' || folderInline.parentRel !== parentRel) return
      folderInline.candidates = Array.isArray(parentRes?.candidates)
        ? parentRes.candidates.filter((c) => Boolean(c?.folder_path))
        : []
    } finally {
      if (seq === inlineCandidatesSeq && folderInline.open) folderInline.loadingCandidates = false
    }
  }

  function openNewFolderInline(parentRel: string | null = null): void {
    const base = parentRel !== null ? parentRel : (filters.value.folder || '')
    Object.assign(folderInline, {
      open: true, mode: 'new-sub', parentRel: base, oldRel: '', initialValue: '', value: '',
      candidates: [], selectedCandidatePath: '', loadingCandidates: false, busy: false, error: '',
    })
    // Ensure parent (and its ancestors) is expanded so the inline row is visible.
    tree.expandForCreateParent(base)
    const p = loadCreateContext(base)
    inlineCandidatesPromise = p
  }

  async function loadRenameCandidates(oldRel: string): Promise<void> {
    const seq = ++inlineCandidatesSeq
    folderInline.loadingCandidates = true
    try {
      const res = await modelApi.resolveFolder(oldRel)
      if (seq !== inlineCandidatesSeq || !folderInline.open || folderInline.mode !== 'rename' || folderInline.oldRel !== oldRel) return
      const cands = (Array.isArray(res?.candidates) ? res.candidates : []).filter((c) => Boolean(c?.folder_path))
      if (!cands.length) {
        closeFolderInline(true)
        toast.warning(t('sidebar.renameFolderResult.missing', {}))
        return
      }
      const pref = preferredFolderCandidate(cands, defaultRootSetting())
      if (!pref) {
        closeFolderInline(true)
        toast.warning(t('sidebar.renameFolderResult.symlink', {}))
        return
      }
      folderInline.candidates = cands
      folderInline.selectedCandidatePath = pref.folder_path
    } catch {
      if (seq === inlineCandidatesSeq && folderInline.open) {
        folderInline.error = t('sidebar.folderResult.unresolved', {})
      }
    } finally {
      if (seq === inlineCandidatesSeq && folderInline.open) folderInline.loadingCandidates = false
    }
  }

  function openRenameFolderInline(rel: string): void {
    if (!rel || folderInline.busy) return
    const leaf = rel.split('/').pop() || rel
    Object.assign(folderInline, {
      open: true, mode: 'rename', parentRel: '', oldRel: rel, initialValue: leaf, value: leaf,
      candidates: [], selectedCandidatePath: '', loadingCandidates: false, busy: false, error: '',
    })
    inlineCandidatesPromise = loadRenameCandidates(rel)
  }

  function onInlineEnter(event: KeyboardEvent): void {
    if (event.isComposing) return
    event.preventDefault()
    void submitFolderInline()
  }

  function cancelInlineFromKeyboard(): void {
    if (!folderInline.busy) closeFolderInline(true)
  }

  async function submitFolderInline(): Promise<void> {
    if (folderInline.busy || !folderInline.open) return
    // Do not silently drop Enter pressed while root candidates are still resolving.
    if (folderInline.loadingCandidates && inlineCandidatesPromise) {
      try {
        await inlineCandidatesPromise
      } catch {
        // Loaders surface their own inline error / toast states.
      }
    }
    if (folderInline.busy || folderInline.loadingCandidates || !folderInline.open) return
    const leaf = folderInline.value.trim()
    const nameErr = validateFolderLeafName(leaf)
    if (nameErr) {
      folderInline.error = nameErr
      return
    }
    if (folderInline.mode === 'rename' && leaf === folderInline.initialValue) {
      closeFolderInline(false)
      return
    }
    folderInline.busy = true
    folderInline.error = ''
    try {
      if (folderInline.mode === 'new-sub') {
        const parentRel = folderInline.parentRel
        // Subfolder creation always stays in a root that actually holds the parent
        // directory (preferring default root when parent exists in multiple roots).
        // Never jumps to a different root just because the parent is ambiguous.
        let absParent = ''
        if (parentRel) {
          let candidates = folderInline.candidates
          if (!candidates.length) {
            const res = await modelApi.resolveFolder(parentRel).catch(() => null)
            candidates = Array.isArray(res?.candidates) ? res.candidates.filter((c) => Boolean(c?.folder_path)) : []
          }
          const prefParent = preferredFolderCandidate(candidates, defaultRootSetting())
          if (prefParent) {
            absParent = prefParent.folder_path.replace(/[\\/]+$/, '')
          } else if (candidates.length > 0) {
            folderInline.error = t('webui.folder.symlinkParentError', {})
            return
          }
        }
        if (!absParent) {
          const rootsRes = await modelApi.roots().catch(() => ({ roots: [] as string[] }))
          const root = resolveDefaultRootFromRoots(Array.isArray(rootsRes?.roots) ? rootsRes.roots : [])
          if (!root) throw new Error(t('sidebar.createFolderResult.noRoot', {}))
          absParent = parentRel ? combineRootAndRelativePath(root, parentRel) : root
        }
        const absTarget = combineRootAndRelativePath(absParent, leaf)
        const created = await modelApi.createFolder(absTarget)
        if (created && created.created === false) {
          folderInline.error = t('settings.directoryPicker.alreadyExists', {})
          return
        }
        const newRel = joinRelativeSubfolder(parentRel, leaf)
        tree.registerCreatedFolder(newRel)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: folderTreeKey }),
        ])
        closeFolderInline(false)
        toast.success(t('webui.folder.created', {}))
        // Keep current selection/grid so the user can drag models into the new folder.
      } else {
        const oldRel = folderInline.oldRel
        const chosen = folderInline.candidates.find(
          (c) => c.folder_path === folderInline.selectedCandidatePath && !c.is_symlink,
        )
        let absOld = chosen?.folder_path || ''
        if (!absOld) {
          const resolved = await modelApi.resolveFolder(oldRel).catch(() => null)
          const cand = preferredFolderCandidate(resolved?.candidates || [], defaultRootSetting())
          if (!cand?.folder_path) throw new Error(t('sidebar.folderResult.unresolved', {}))
          absOld = cand.folder_path
        }
        const res = await modelApi.renameFolder(absOld, leaf)
        if (!res.success) {
          throw Object.assign(new Error(res.error || 'Could not rename folder'), { code: res.code || '' })
        }
        const newRel = (res.folder || joinRelativeSubfolder(oldRel.includes('/') ? oldRel.slice(0, oldRel.lastIndexOf('/') + 1) : '', leaf)).replace(/^\/+|\/+$/g, '')
        const nextFolder = rekeyFolderPath(filters.value.folder || '', oldRel, newRel)
        if (nextFolder) tree.sessionValidFolders.add(nextFolder)
        // Refresh folder tree BEFORE updating the route so FolderRail's existence
        // validation sees the new path and never resets it to root.
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: folderTreeKey }),
          queryClient.invalidateQueries({ queryKey: [apiPrefix] }),
          queryClient.invalidateQueries({ queryKey: ['stats'] }),
        ])
        tree.applyRenamedFolder(oldRel, newRel)
        if (nextFolder !== (filters.value.folder || '')) {
          update({ folder: nextFolder }, { push: true })
        }
        closeFolderInline(false)
        toast.success(t('webui.folder.renamed', {}))
      }
    } catch (error) {
      const err = error as { message?: string; code?: string; body?: { code?: string } }
      const code = err?.code || err?.body?.code || ''
      if (code === 'target_exists') {
        folderInline.error = t('sidebar.renameFolderResult.targetExists', {})
      } else if (code === 'busy') {
        folderInline.error = t('sidebar.renameFolderResult.busy', {})
      } else if (code === 'missing') {
        folderInline.error = t('sidebar.renameFolderResult.missing', {})
      } else if (code === 'unresolved') {
        folderInline.error = t('sidebar.folderResult.unresolved', {})
      } else {
        // Keep inline row open and preserve typed input so user can retry.
        folderInline.error = err?.message || t('webui.folder.operationFailed', {})
      }
    } finally {
      folderInline.busy = false
    }
  }

  return {
    folderInline,
    closeFolderInline,
    openNewFolderInline,
    openRenameFolderInline,
    onInlineFocusin,
    onInlineFocusout,
    onInlineEnter,
    cancelInlineFromKeyboard,
    submitFolderInline,
  }
}
