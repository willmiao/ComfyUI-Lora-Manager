import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { useRoute, useRouter } from 'vue-router'
import type { ModelApi } from '@/api/modelApi'
import {
  cardDragSession,
  combineRootAndRelativePath,
  endCardDragSession,
  groupPathsBySourceRoot,
  partitionPathsForTargetDir,
} from '@/features/library/cardDragMove'
import { librarySingularNoun, moveDoneToastText } from '@/features/library/libraryNounCopy'
import { queryWithDetailModel, readDetailModelQuery } from '@/features/library/detailLink'
import type { FlatFolder } from './useFolderTree'
import { t } from '@/i18n'
import { useSelectionStore } from '@/stores/selection'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'

export interface UseFolderDragMoveOptions {
  apiPrefix: string
  modelApi: ModelApi
  folderTreeKey: readonly unknown[]
  viewMode: ComputedRef<'tree' | 'list'>
  flatFolders: ComputedRef<FlatFolder[]>
  expanded: Ref<Set<string>>
}

/**
 * Drag model/recipe cards onto folder rows to move them on disk (single &
 * bulk): drop highlight, 600ms hover expand on collapsed folders with
 * children, edge auto-scroll inside the tree scroll container, and a snapshot
 * before the first await (dragend resets the session during flight).
 */
export function useFolderDragMove(options: UseFolderDragMoveOptions) {
  const { apiPrefix, modelApi, folderTreeKey, viewMode, flatFolders, expanded } = options
  const queryClient = useQueryClient()
  const route = useRoute()
  const router = useRouter()
  const selection = useSelectionStore()
  const toast = useToastStore()
  const ui = useUiStore()

  const DRAG_HOVER_EXPAND_DELAY_MS = 600
  const SIDEBAR_AUTOSCROLL_ZONE_PX = 48
  const SIDEBAR_AUTOSCROLL_SPEED_PX = 12

  const railRootEl = ref<HTMLElement | null>(null)
  const folderScrollEl = ref<HTMLElement | null>(null)
  const dropTargetRel = ref<string | null>(null)
  const folderMoveBusy = ref(false)
  const dragActive = computed(() => cardDragSession.active)
  const dragPathCount = computed(() =>
    cardDragSession.allMatching ? cardDragSession.count : cardDragSession.paths.length,
  )

  let dragExpandTimer: ReturnType<typeof setTimeout> | null = null
  let dragExpandPath: string | null = null
  let autoScrollFrame: number | null = null
  let autoScrollDirection = 0

  function folderRelFromEventTarget(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null
    const el = target.closest('[data-drop-folder-rel]')
    if (!el || (railRootEl.value && !railRootEl.value.contains(el))) return null
    return el.getAttribute('data-drop-folder-rel')
  }

  function cancelDragExpandTimer(): void {
    if (dragExpandTimer) clearTimeout(dragExpandTimer)
    dragExpandTimer = null
    dragExpandPath = null
  }

  function stopRailAutoScroll(): void {
    autoScrollDirection = 0
    if (autoScrollFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(autoScrollFrame)
    }
    autoScrollFrame = null
  }

  function resetFolderDragVisuals(): void {
    dropTargetRel.value = null
    cancelDragExpandTimer()
    stopRailAutoScroll()
  }

  function ensureRailAutoScrollLoop(): void {
    if (autoScrollFrame !== null || typeof requestAnimationFrame !== 'function') return
    const step = () => {
      autoScrollFrame = null
      if (!cardDragSession.active) {
        stopRailAutoScroll()
        return
      }
      if (autoScrollDirection !== 0 && folderScrollEl.value) {
        folderScrollEl.value.scrollTop += autoScrollDirection * SIDEBAR_AUTOSCROLL_SPEED_PX
      }
      autoScrollFrame = requestAnimationFrame(step)
    }
    autoScrollFrame = requestAnimationFrame(step)
  }

  function updateAutoScrollDirection(clientY: number): void {
    const container = folderScrollEl.value
    if (!container) {
      autoScrollDirection = 0
      return
    }
    const rect = container.getBoundingClientRect()
    if (rect.height <= 0) {
      autoScrollDirection = 0
      return
    }
    if (clientY < rect.top + SIDEBAR_AUTOSCROLL_ZONE_PX) autoScrollDirection = -1
    else if (clientY > rect.bottom - SIDEBAR_AUTOSCROLL_ZONE_PX) autoScrollDirection = 1
    else autoScrollDirection = 0
  }

  function scheduleHoverExpand(rel: string): void {
    if (dragExpandPath === rel && dragExpandTimer) return
    cancelDragExpandTimer()
    if (viewMode.value !== 'tree' || !rel || !cardDragSession.active) return
    const item = flatFolders.value.find((entry) => entry.node.path === rel)
    if (!item || !item.hasChildren || item.isExpanded) return

    dragExpandPath = rel
    dragExpandTimer = setTimeout(() => {
      dragExpandTimer = null
      dragExpandPath = null
      if (!cardDragSession.active || dropTargetRel.value !== rel) return
      const stillCollapsed = flatFolders.value.find((entry) => entry.node.path === rel)
      if (!stillCollapsed || !stillCollapsed.hasChildren || stillCollapsed.isExpanded) return
      const next = new Set(expanded.value)
      next.add(rel)
      expanded.value = next
    }, DRAG_HOVER_EXPAND_DELAY_MS)
  }

  function isCardDragEvent(event: DragEvent): boolean {
    return (
      cardDragSession.active &&
      (cardDragSession.paths.length > 0 || cardDragSession.allMatching) &&
      !folderMoveBusy.value
    )
  }

  function onRailDragEnter(event: DragEvent): void {
    if (!isCardDragEvent(event)) return
    event.preventDefault()
    ensureRailAutoScrollLoop()
  }

  function onRailDragOver(event: DragEvent): void {
    if (!isCardDragEvent(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'

    const rel = folderRelFromEventTarget(event.target)
    if (rel !== null) {
      if (dropTargetRel.value !== rel) dropTargetRel.value = rel
      scheduleHoverExpand(rel)
      ensureRailAutoScrollLoop()
    } else if (dropTargetRel.value !== null) {
      dropTargetRel.value = null
      cancelDragExpandTimer()
    }
    updateAutoScrollDirection(event.clientY)
  }

  function onRailDragLeave(event: DragEvent): void {
    if (!cardDragSession.active) return
    const aside = railRootEl.value
    if (!aside) return
    // HTML5 dragleave frequently reports relatedTarget=null; never treat that as
    // leaving the sidebar when the pointer is still inside the rail bounds.
    const rect = aside.getBoundingClientRect()
    const insideAside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom
    const relatedInside =
      event.relatedTarget instanceof Node && aside.contains(event.relatedTarget)
    if (!insideAside && !relatedInside) {
      resetFolderDragVisuals()
      return
    }
    const scrollEl = folderScrollEl.value
    if (scrollEl) {
      const sr = scrollEl.getBoundingClientRect()
      const insideScroll =
        event.clientX >= sr.left &&
        event.clientX <= sr.right &&
        event.clientY >= sr.top &&
        event.clientY <= sr.bottom
      if (!insideScroll && !relatedInside) autoScrollDirection = 0
    }
  }

  function onRailDrop(event: DragEvent): void {
    if (!cardDragSession.active || (!cardDragSession.paths.length && !cardDragSession.allMatching)) return
    const rel = folderRelFromEventTarget(event.target)
    if (rel === null) return

    event.preventDefault()
    event.stopPropagation()

    // Snapshot before clearing: `dragend` fires immediately after `drop` and
    // resets the shared session while the async move is still awaiting roots.
    const targetRel = rel
    const pathsSnapshot = [...cardDragSession.paths]
    const fromBulkSnapshot = cardDragSession.fromBulk
    const allMatchingSnapshot = cardDragSession.allMatching

    endCardDragSession()
    resetFolderDragVisuals()
    if (allMatchingSnapshot) {
      void (async () => {
        let resolvedPaths: string[] = []
        try {
          resolvedPaths = await selection.resolvePaths()
        } catch {
          resolvedPaths = []
        }
        if (!resolvedPaths.length) {
          toast.error(t('webui.bulk.selectionResolveFailed', {}))
          return
        }
        await performFolderDrop(targetRel, resolvedPaths, fromBulkSnapshot)
      })()
    } else {
      void performFolderDrop(targetRel, pathsSnapshot, fromBulkSnapshot)
    }
  }

  watch(
    () => cardDragSession.active,
    (active) => {
      if (!active) resetFolderDragVisuals()
    },
  )
  onBeforeUnmount(() => {
    resetFolderDragVisuals()
  })

  async function performFolderDrop(targetRel: string, paths: string[], fromBulk: boolean): Promise<void> {
    if (folderMoveBusy.value || !paths.length) return
    folderMoveBusy.value = true
    try {
      let roots: string[] = []
      try {
        const rootsRes = await modelApi.roots()
        roots = Array.isArray(rootsRes.roots) ? rootsRes.roots : []
      } catch {
        roots = []
      }
      if (!roots.length && ui.settings.default_lora_root) {
        roots = [String(ui.settings.default_lora_root)]
      }

      const movedPairs: Array<{ oldPath: string; newPath: string }> = []
      const failedItems: Array<{ path: string; message: string }> = []
      const { groups, unmatched } = groupPathsBySourceRoot(paths, roots)
      const unresolvedMessage = t('sidebar.dragDrop.unableToResolveRoot', {})
      for (const path of unmatched) failedItems.push({ path, message: unresolvedMessage })

      for (const group of groups) {
        // The unified tree has no root identity: keep each model under its own
        // source root and let the backend create the missing target directory.
        const destination = combineRootAndRelativePath(group.root, targetRel)
        const { toMove } = partitionPathsForTargetDir(group.paths, destination)
        if (!toMove.length) continue
        try {
          if (toMove.length === 1) {
            const source = toMove[0]!
            const res = await modelApi.moveModel(source, destination, false)
            if (res?.success === false) {
              failedItems.push({ path: source, message: String(res.message || res.error || '') })
            } else {
              movedPairs.push({ oldPath: source, newPath: res.new_file_path || source })
            }
          } else {
            const summary = await modelApi.moveModelsBulk(toMove, destination, false)
            const accounted = new Set<string>()
            for (const item of Array.isArray(summary?.results) ? summary.results : []) {
              const original = item.original_file_path || ''
              if (!original) continue
              accounted.add(original)
              if (item.success) movedPairs.push({ oldPath: original, newPath: item.new_file_path || original })
              else failedItems.push({ path: original, message: String(item.message || '') })
            }
            for (const path of toMove) {
              if (!accounted.has(path)) failedItems.push({ path, message: '' })
            }
          }
        } catch (error) {
          const message = (error as Error)?.message || ''
          for (const path of toMove) failedItems.push({ path, message })
        }
      }

      if (movedPairs.length === 0 && failedItems.length === 0) {
        toast.info(
          t('toast.api.allAlreadyInFolder', { type: librarySingularNoun(apiPrefix) }),
        )
        return
      }

      if (movedPairs.length > 0) {
        if (fromBulk) selection.exitBulk()
        else for (const pair of movedPairs) selection.removeSelected(pair.oldPath)

        // Keep an open detail sheet pointed at the model's new path.
        const openDetailPath = readDetailModelQuery(route.query)
        const detailMove = movedPairs.find((pair) => pair.oldPath === openDetailPath)
        if (detailMove) {
          await router
            .replace({ path: route.path, query: queryWithDetailModel(route.query, detailMove.newPath), hash: '' })
            .catch(() => {})
        }

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: [apiPrefix] }),
          queryClient.invalidateQueries({ queryKey: ['stats'] }),
          queryClient.invalidateQueries({ queryKey: folderTreeKey }),
        ])
      }

      if (movedPairs.length > 0 && failedItems.length === 0) {
        toast.success(moveDoneToastText(apiPrefix, movedPairs.length))
      } else if (movedPairs.length > 0 && failedItems.length > 0) {
        const firstName = failedItems[0]!.path.split(/[\\/]/).pop() || ''
        toast.warning(
          t('webui.bulk.movePartial', { ok: movedPairs.length, fail: failedItems.length, name: firstName }),
        )
      } else {
        const reason = failedItems[0]?.message
        toast.error(reason || t('modals.autoOrganizePreview.reasons.move_failed', {}))
      }
    } catch (error) {
      toast.error((error as Error)?.message || t('modals.autoOrganizePreview.reasons.move_failed', {}))
    } finally {
      folderMoveBusy.value = false
    }
  }

  return {
    railRootEl,
    folderScrollEl,
    dropTargetRel,
    folderMoveBusy,
    dragActive,
    dragPathCount,
    onRailDragEnter,
    onRailDragOver,
    onRailDragLeave,
    onRailDrop,
  }
}
