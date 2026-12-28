import { computed, ref, type ComputedRef } from 'vue'
import { useEverTrue } from '@/lib/useEverTrue'
import { useQueryClient } from '@tanstack/vue-query'
import type { ModelApi } from '@/api/modelApi'
import type { ResolveFolderCandidate } from '@/api/lora'
import {
  buildFolderMenuItems,
  folderMenuCapabilitiesForProfile,
} from '@/features/library/folderActions'
import { formatGateEventsText, summarizeGateEvents } from '@/features/library/updateChecks'
import type { LibraryFilters } from '@/features/library/libraryQuery'
import type { ModelLibraryProfile } from '@/features/library/modelLibraryProfile'
import { t } from '@/i18n'
import { useTaskStore } from '@/stores/tasks'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { isAbsoluteFsPath, preferredFolderCandidate } from './folderPaths'

export interface FolderMenuTreeContext {
  removeDeletedFolder: (folderRel: string, removedAll: boolean) => void
}

export interface UseFolderMenuActionsOptions {
  apiPrefix: string
  modelApi: ModelApi
  profile: ModelLibraryProfile
  rootLabel: string
  folderTreeKey: readonly unknown[]
  filters: ComputedRef<LibraryFilters>
  update: (
    patch: Partial<LibraryFilters>,
    options?: { push?: boolean; sortKey?: string },
  ) => Promise<unknown>
  tree: FolderMenuTreeContext
  openNewFolderInline: (parentRel: string | null) => void
  openRenameFolderInline: (rel: string) => void
  onApplyTemplate: (folderPaths: string[]) => void
}

/**
 * Folder context-menu state and the folder-level operations behind it. Menu
 * entries are derived from the library profile's capabilities instead of being
 * filtered by page name.
 */
export function useFolderMenuActions(options: UseFolderMenuActionsOptions) {
  const {
    apiPrefix,
    modelApi,
    profile,
    rootLabel,
    folderTreeKey,
    filters,
    update,
    tree,
    openNewFolderInline,
    openRenameFolderInline,
    onApplyTemplate,
  } = options
  const queryClient = useQueryClient()
  const toast = useToastStore()
  const tasks = useTaskStore()
  const ui = useUiStore()

  const folderMenu = ref<{ rel: string; x: number; y: number } | null>(null)
  const folderActionBusyKey = ref('')
  const capabilities = computed(() => folderMenuCapabilitiesForProfile(profile))

  const folderMenuItems = computed(() => buildFolderMenuItems({
    folderRel: folderMenu.value?.rel || '',
    isRoot: !folderMenu.value?.rel,
    busyKey: folderActionBusyKey.value,
    capabilities: capabilities.value,
  }))

  function onFolderRowContextMenu(event: MouseEvent, rel: string): void {
    event.preventDefault()
    folderMenu.value = { rel, x: event.clientX, y: event.clientY }
  }

  function onRootContextMenu(event: MouseEvent): void {
    onFolderRowContextMenu(event, '')
  }

  function closeFolderMenu(): void {
    folderMenu.value = null
  }

  function onFolderMenuSelect(id: string): void {
    const rel = folderMenu.value?.rel || ''
    closeFolderMenu()
    switch (id) {
      case 'folder-new-sub':
        openNewFolderInline(rel)
        break
      case 'folder-rename':
        if (!rel) return
        openRenameFolderInline(rel)
        break
      case 'folder-scan':
        void runFolderScan(rel)
        break
      case 'folder-check-updates':
        void runFolderCheckUpdates(rel)
        break
      case 'apply-template':
        if (rel) onFolderMenuApplyTemplate(rel)
        break
      case 'delete-folder':
        if (rel) onFolderMenuDeleteFolder(rel)
        break
    }
  }

  function resolveAbsFolderPath(rel: string): Promise<string> {
    if (!rel || isAbsoluteFsPath(rel)) return Promise.resolve(rel)
    return (async () => {
      try {
        const resolved = await modelApi.resolveFolder(rel)
        const cand = preferredFolderCandidate(
          Array.isArray(resolved?.candidates) ? resolved.candidates : [],
          String(ui.settings.default_lora_root || ''),
        )
        if (cand?.folder_path) return cand.folder_path
      } catch {
        // Fall back to configured model roots below.
      }
      try {
        const rootsRes = await modelApi.roots()
        const root = (rootsRes.roots || [])[0] || String(ui.settings.default_lora_root || '')
        const cleanRoot = root.replace(/[\\/]+$/, '')
        if (cleanRoot) return `${cleanRoot}/${rel}`
      } catch {
        // Fall through to relative path if roots unavailable.
      }
      return rel
    })()
  }

  async function resolveAbsFolderPaths(rel: string): Promise<string[]> {
    if (!rel || isAbsoluteFsPath(rel)) return rel ? [rel] : []
    const paths = new Set<string>()
    let candidates: ResolveFolderCandidate[] = []
    try {
      const resolved = await modelApi.resolveFolder(rel)
      candidates = Array.isArray(resolved?.candidates) ? resolved.candidates : []
      for (const c of candidates) {
        if (c?.folder_path && !c.is_symlink) paths.add(c.folder_path)
      }
    } catch {
      // Fall through to single preferred / root-based fallback below.
    }
    if (paths.size) return [...paths]
    const preferred = preferredFolderCandidate(candidates, String(ui.settings.default_lora_root || ''))
    if (preferred?.folder_path) return [preferred.folder_path]
    const fallback = await resolveAbsFolderPath(rel)
    return fallback ? [fallback] : []
  }

  function onFolderMenuApplyTemplate(rel: string): void {
    void resolveAbsFolderPaths(rel)
      .then((paths) => { if (paths.length) onApplyTemplate(paths) })
      .catch((error) => toast.error((error as Error)?.message || t('webui.folder.resolveFailed', {})))
  }

  const deleteFolderOpen = ref(false)
  const deleteFolderMounted = useEverTrue(deleteFolderOpen)
  const deleteFolderRel = ref('')

  function onFolderMenuDeleteFolder(rel: string): void {
    if (!rel) return
    deleteFolderRel.value = rel
    deleteFolderOpen.value = true
  }

  function onFolderDeleted(folderRel: string, removedAll: boolean): void {
    tree.removeDeletedFolder(folderRel, removedAll)
  }

  async function runFolderScan(rel: string): Promise<void> {
    if (folderActionBusyKey.value) return
    if (rel) {
      try {
        const resolved = await modelApi.resolveFolder(rel)
        const cands = Array.isArray(resolved?.candidates) ? resolved.candidates.filter((c) => c?.folder_path) : []
        if (!resolved.success || cands.length === 0) {
          toast.warning(t('sidebar.scanFolderResult.missing', {}))
          return
        }
      } catch {
        // Resolution failure is non-fatal; scoped scan endpoint still validates folder on backend.
      }
    }
    const busyKey = 'scan:' + rel
    folderActionBusyKey.value = busyKey
    tasks.setCollapsed(false)
    // Scoped /scan runs the backend reconcile loop, which broadcasts WS scan progress.
    // App.vue's WS listener updates this same 'ws-scan' card and registers the global
    // cancel handler once — never overwrite or unregister that handler here.
    const wsScanActive = tasks.items.some((item) => item.id === 'ws-scan' && (item.status === 'running' || item.status === 'paused'))
    if (!wsScanActive) {
      tasks.upsert({
        id: 'ws-scan',
        kind: 'scan',
        title: t('sidebar.scanFolder', {}),
        detail: rel || rootLabel,
        status: 'running',
        progress: 0,
        canCancel: false,
        createdAt: Date.now(),
      })
    }
    try {
      const res = await modelApi.scan({ fullRebuild: false, folder: rel || null })
      const scanCancelled = (res as { status?: string } | null)?.status === 'cancelled'
      tasks.patch('ws-scan', { status: scanCancelled ? 'cancelled' : 'completed', progress: 100, canCancel: false })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [apiPrefix] }),
        queryClient.invalidateQueries({ queryKey: folderTreeKey }),
      ])
      if (!scanCancelled) {
        toast.success(t('webui.folder.scanned', { name: rel || t('sidebar.modelRoot', {}) }))
      }
    } catch (error) {
      const msg = (error as Error)?.message || t('webui.folder.scanFailed', {})
      tasks.patch('ws-scan', { status: 'error', canCancel: false, errorText: msg })
      toast.error(msg)
    } finally {
      if (folderActionBusyKey.value === busyKey) folderActionBusyKey.value = ''
    }
  }

  async function runFolderCheckUpdates(rel: string): Promise<void> {
    if (folderActionBusyKey.value) return
    const busyKey = 'updates:' + rel
    const taskId = `folder-updates:${rel || 'root'}`
    folderActionBusyKey.value = busyKey
    let cancelled = false
    tasks.setCollapsed(false)
    tasks.upsert({
      id: taskId,
      kind: 'updates',
      title: t('sidebar.folderUpdateCheck.label', {}),
      detail: rel,
      status: 'running',
      canCancel: true,
      createdAt: Date.now(),
    })
    tasks.registerCancelHandler(taskId, async () => {
      cancelled = true
      tasks.patch(taskId, { canCancel: false })
      try {
        await modelApi.cancelTask()
      } catch {
        // Transport error cancelling; running request settles on its own.
      }
    })
    try {
      const res = await modelApi.refreshUpdates({ folder_path: rel, force: false, task_id: taskId })
      const wasCancelled = cancelled || res.status === 'cancelled'
      tasks.patch(taskId, {
        status: wasCancelled ? 'cancelled' : 'completed',
        progress: 100,
        canCancel: false,
      })
      await queryClient.invalidateQueries({ queryKey: [apiPrefix] })
      if (wasCancelled) return
      const gateText = formatGateEventsText(res.events)
      const gateSummary = summarizeGateEvents(res.events)
      if (gateSummary.total > 0 || gateText) {
        toast.info(gateText || t('webui.updates.checkDone', { count: gateSummary.total }), {
          actionLabel: t('webui.updates.showUpdates', {}),
          onAction: () => { void update({ updatesOnly: true }, { push: true }) },
        })
      } else {
        const n = Array.isArray(res.records) ? res.records.length : 0
        toast.success(t('webui.folder.updatesChecked', { count: n }))
      }
    } catch (error) {
      const msg = (error as Error)?.message || t('webui.folder.updatesCheckFailed', {})
      tasks.patch(taskId, { status: cancelled ? 'cancelled' : 'error', canCancel: false, errorText: msg })
      if (!cancelled) toast.error(msg)
    } finally {
      tasks.unregisterCancelHandler(taskId)
      if (folderActionBusyKey.value === busyKey) folderActionBusyKey.value = ''
    }
  }

  return {
    folderMenu,
    folderMenuItems,
    folderActionBusyKey,
    onFolderRowContextMenu,
    onRootContextMenu,
    closeFolderMenu,
    onFolderMenuSelect,
    deleteFolderOpen,
    deleteFolderMounted,
    deleteFolderRel,
    onFolderDeleted,
  }
}
