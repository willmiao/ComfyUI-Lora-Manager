<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useTriggerFocusRestore } from '@/lib/triggerFocus'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  EyeOff,
  Files,
  FolderInput,
  House,
  Folder,
  FolderOpen,
  LoaderCircle,
  RefreshCw,
  SlidersHorizontal,
  TriangleAlert,
} from '@lucide/vue'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  PopoverContent,
  PopoverPortal,
  PopoverRoot,
  PopoverTrigger,
} from 'reka-ui'
import {
  buildFolderTree,
  createModelFolder,
  fetchCollectionOverview,
  fetchFolderIndex,
  fetchLoraRoots,
  fetchUnifiedFolderNodes,
  findFolder,
  folderAncestors,
  moveModelToFolder,
  moveModelsToFolderBulk,
  refreshLoraUpdates,
  renameModelFolder,
  resolveFolderOnDisk,
  scanLoras,
  type ResolveFolderCandidate,
} from '@/api/lora'
import AppContextMenu from '@/components/AppContextMenu.vue'
import {
  buildFolderMenuItems,
  collectFolderPaths,
  compareFolderPaths,
  filterNonEmptyFolderTree,
  joinRelativeSubfolder,
  mergeExtraFoldersIntoTree,
  rekeyExpandedFolders,
  rekeyFolderPath,
  validateFolderLeafName,
} from '@/features/library/folderActions'
import { formatGateEventsText, summarizeGateEvents } from '@/features/library/updateChecks'
import type { FolderNode } from '@/api/types'
import { formatCount, formatFileSize } from '@/lib/format'
import { clearNativeTextSelection } from '@/lib/nativeSelection'
import { t } from '@/i18n'
import {
  buildLibraryQuery,
  useLibraryRouteState,
} from '@/features/library/libraryQuery'
import { readBooleanPreference } from '@/runtime/storage'
import { STORAGE_KEYS } from '@/lib/storageKeys'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { readStorage, writeStorage } from '@/runtime/theme'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'
import { useSelectionStore } from '@/stores/selection'
import { useRoute, useRouter } from 'vue-router'
import { queryWithDetailModel, readDetailModelQuery } from '@/features/library/detailLink'
import {
  cardDragSession,
  endCardDragSession,
  partitionPathsForTargetDir,
  resolveDropDestinationAbs,
} from '@/features/library/cardDragMove'

const emit = defineEmits<{
  'delete-folder': [folderPath: string]
  'apply-template': [folderPaths: string[]]
}>()

const route = useRoute()
const router = useRouter()
const { filters, update, setFolder, setRecursive } = useLibraryRouteState()
const toast = useToastStore()
const ui = useUiStore()
const queryClient = useQueryClient()

// Folder membership and emptiness stay unfiltered by facet filters (classic
// parity): facet changes never collapse the tree to a skeleton or mark folders
// whose models fall outside the filter as count-0 "empty".
const folderQuery = useQuery({
  queryKey: ['loras', 'folder-index'],
  queryFn: () => fetchFolderIndex(),
  staleTime: 60_000,
  placeholderData: keepPreviousData,
})

const overviewQuery = useQuery({
  queryKey: ['stats', 'collection-overview'],
  queryFn: () => fetchCollectionOverview(),
  staleTime: 120_000,
  retry: 1,
})

const sessionValidFolders = new Set<string>()
const localExtraFolders = ref<string[]>([])
const EXPANDED_STORAGE_KEY = 'loras_expandedNodes'
const DISPLAY_MODE_STORAGE_KEY = 'loras_displayMode'
const SHOW_EMPTY_STORAGE_KEY = 'loras_showEmptyFolders'
const storedShowEmpty = readStorage(SHOW_EMPTY_STORAGE_KEY)
const showEmptyFolders = ref(
  storedShowEmpty === null || storedShowEmpty === '' ? true : storedShowEmpty === 'true' || storedShowEmpty === '1',
)

const unifiedTreeQuery = useQuery({
  queryKey: ['loras', 'unified-folder-tree'],
  queryFn: () => fetchUnifiedFolderNodes(),
  // Always loaded so Show empty folders is an instant client-side filter.
  enabled: true,
  staleTime: 30_000,
})

const serverFolderPaths = computed<Set<string>>(() => {
  const paths = collectFolderPaths(unifiedTreeQuery.data.value || [])
  const walkIndex = (folders: Record<string, unknown> | undefined, prefix: string) => {
    for (const [name, raw] of Object.entries(folders || {})) {
      const rel = prefix ? `${prefix}/${name}` : name
      paths.add(rel)
      const childFolders = (raw as { folders?: Record<string, unknown> } | undefined)?.folders
      walkIndex(childFolders, rel)
    }
  }
  walkIndex(folderQuery.data.value?.root?.folders as Record<string, unknown> | undefined, '')
  return paths
})

// Optimistic created folders only bridge the refetch window; once server
// folder lists contain them they are dropped so later deletes can't leave ghosts.
watch(
  serverFolderPaths,
  (paths) => {
    if (!localExtraFolders.value.length) return
    const next = localExtraFolders.value.filter((p) => !paths.has(p))
    if (next.length !== localExtraFolders.value.length) localExtraFolders.value = next
  },
  { immediate: true },
)

const tree = computed<FolderNode[]>(() => {
  const extras = [...localExtraFolders.value]
  if (Array.isArray(unifiedTreeQuery.data.value)) {
    for (const p of collectFolderPaths(unifiedTreeQuery.data.value)) extras.push(p)
  }
  const merged = mergeExtraFoldersIntoTree(buildFolderTree(folderQuery.data.value?.root), extras)
  return showEmptyFolders.value ? merged : filterNonEmptyFolderTree(merged)
})
const rootCount = computed(() => Number(folderQuery.data.value?.root?.count) || 0)
const overview = computed(() => overviewQuery.data.value?.data)

function readStoredExpanded(): Set<string> {
  const raw = readStorage(EXPANDED_STORAGE_KEY)
  if (!raw) return new Set<string>()
  try {
    const parsed = JSON.parse(raw) as unknown
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [])
  } catch {
    return new Set<string>()
  }
}

const expanded = ref<Set<string>>(readStoredExpanded())
const viewMode = ref<'tree' | 'list'>(
  readStorage(DISPLAY_MODE_STORAGE_KEY) === 'list' ? 'list' : 'tree',
)
const viewOptionsOpen = ref(false)
const viewOptionItemClass =
  'flex h-8 cursor-pointer items-center gap-2 rounded-[8px] px-[10px] text-left lm-t-menu text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink disabled:cursor-default disabled:opacity-40'
const {
  triggerEl: viewOptionsTriggerEl,
  onTriggerKeydown: onViewOptionsTriggerKeydown,
  onTriggerPointerdown: onViewOptionsTriggerPointerdown,
  onCloseAutoFocus: onViewOptionsCloseAutoFocus,
} = useTriggerFocusRestore()

watch(
  expanded,
  (value) => writeStorage(EXPANDED_STORAGE_KEY, JSON.stringify([...value])),
  { deep: true },
)

function setRouteRecursiveWithoutPersist(recursive: boolean): void {
  const query = buildLibraryQuery(route.query, { recursive })
  void router.replace({ path: route.path, query, hash: route.hash }).catch(() => {})
}

function setViewMode(mode: 'tree' | 'list'): void {
  viewMode.value = mode
  writeStorage(DISPLAY_MODE_STORAGE_KEY, mode)
  // List view uses a flat (non-recursive) route filter without clobbering the
  // persisted recursive preference; Tree restores that saved preference.
  const target = mode === 'list' ? false : readBooleanPreference(STORAGE_KEYS.loraRecursive, true)
  if (filters.value.recursive !== target) setRouteRecursiveWithoutPersist(target)
}

onMounted(() => {
  if (viewMode.value === 'list' && filters.value.recursive !== false) setRouteRecursiveWithoutPersist(false)
})

function toggleViewRecursive(): void {
  if (viewMode.value === 'list') return
  void setRecursive(filters.value.recursive === false)
}

function toggleShowEmptyFolders(): void {
  showEmptyFolders.value = !showEmptyFolders.value
  writeStorage(SHOW_EMPTY_STORAGE_KEY, String(showEmptyFolders.value))
  if (showEmptyFolders.value) void unifiedTreeQuery.refetch()
}

interface FlatFolder {
  node: FolderNode
  depth: number
  hasChildren: boolean
  isExpanded: boolean
  isEmpty: boolean
}

const flatFolders = computed<FlatFolder[]>(() => {
  if (viewMode.value === 'list') {
    const all: FlatFolder[] = []
    const walkAll = (nodes: FolderNode[]) => {
      for (const node of nodes) {
        all.push({ node, depth: 0, hasChildren: false, isExpanded: false, isEmpty: node.count === 0 })
        if (node.children.length) walkAll(node.children)
      }
    }
    walkAll(tree.value)
    return all.sort((a, b) => compareFolderPaths(a.node.path, b.node.path))
  }
  const out: FlatFolder[] = []
  const walk = (nodes: FolderNode[], depth: number) => {
    for (const node of nodes) {
      const isExpanded = expanded.value.has(node.path)
      out.push({ node, depth, hasChildren: node.children.length > 0, isExpanded, isEmpty: node.count === 0 })
      if (isExpanded && node.children.length) walk(node.children, depth + 1)
    }
  }
  walk(tree.value, 0)
  return out
})

function expandAncestors(path: string): void {
  if (!path) return
  const next = new Set(expanded.value)
  for (const ancestor of folderAncestors(path)) next.add(ancestor)
  expanded.value = next
}

watch(
  [() => filters.value.folder, tree],
  ([folder, nodes]) => {
    if (!folder) return
    expandAncestors(folder)
    if (sessionValidFolders.has(folder) && findFolder(nodes, folder)) sessionValidFolders.delete(folder)
    // Never force-reset the route folder when it is absent from folder-index:
    // empty folders and folders whose models were all moved out stay selected.
  },
  { immediate: true },
)

function toggleExpanded(path: string): void {
  const next = new Set(expanded.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  expanded.value = next
}

/* S6 folder context operations (canvas board 17): open, new subfolder, rename, scan, folder updates. */
const folderMenu = ref<{ rel: string; x: number; y: number } | null>(null)
const folderMenuItems = computed<ContextMenuActionItem[]>(() =>
  buildFolderMenuItems({ folderRel: folderMenu.value?.rel || '', isRoot: !folderMenu.value?.rel }),
)

function onFolderRowContextMenu(event: MouseEvent, rel: string): void {
  event.preventDefault()
  viewOptionsOpen.value = false
  folderMenu.value = { rel, x: event.clientX, y: event.clientY }
}

function onRootContextMenu(event: MouseEvent): void {
  onFolderRowContextMenu(event, '')
}

const folderInline = reactive({
  open: false,
  mode: 'new-sub' as 'new-sub' | 'rename',
  parentRel: '',
  oldRel: '',
  value: '',
  candidates: [] as Array<{ folder_path: string; root?: string }>,
  selectedCandidatePath: '',
  loadingCandidates: false,
  busy: false,
  error: '',
})

const folderInlinePath = computed(() =>
  (folderInline.mode === 'rename' ? folderInline.oldRel : folderInline.parentRel) || '',
)
const folderInlinePathSegments = computed(() =>
  folderInlinePath.value ? folderInlinePath.value.split('/') : [],
)

function onFolderInlineKeydown(event: KeyboardEvent): void {
  if (!folderInline.open || event.defaultPrevented) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!folderInline.busy) folderInline.open = false
    return
  }
  if (event.key === 'Tab') {
    const root = document.querySelector<HTMLElement>('[data-testid="folder-inline-dialog"]')
    if (!root) return
    const focusables = Array.from(root.querySelectorAll<HTMLElement>('input:not([disabled]), select:not([disabled]), button:not([disabled])'))
    if (!focusables.length) return
    event.preventDefault()
    const active = document.activeElement as HTMLElement
    let idx = focusables.indexOf(active)
    idx = idx < 0 ? 0 : (idx + (event.shiftKey ? -1 : 1) + focusables.length) % focusables.length
    focusables[idx]?.focus()
  }
}
watch(() => folderInline.open, (open) => {
  if (!open) return
  nextTick(() => {
    const el = document.querySelector<HTMLInputElement>('[data-testid="folder-inline-input"]')
    el?.focus()
    el?.select()
  })
})
onMounted(() => window.addEventListener('keydown', onFolderInlineKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onFolderInlineKeydown, true))


let inlineCandidatesSeq = 0

function candidateRootLabel(c: { folder_path: string; root?: string }): string {
  return c.root || c.folder_path
}

function preferredCandidate(candidates: ResolveFolderCandidate[]): ResolveFolderCandidate | undefined {
  if (!candidates.length) return undefined
  const nonSymlinks = candidates.filter((c) => !c.is_symlink)
  const pool = nonSymlinks.length ? nonSymlinks : candidates
  const defaultRoot = String(ui.settings.default_lora_root || '').replace(/[\\/]+$/, '')
  if (defaultRoot) {
    const match = pool.find((c) => c.root && c.root.replace(/[\\/]+$/, '') === defaultRoot)
    if (match) return match
  }
  return pool[0]
}

async function loadInlineCandidates(): Promise<void> {
  const seq = ++inlineCandidatesSeq
  folderInline.loadingCandidates = true
  try {
    let cands: Array<{ folder_path: string; root?: string }> = []
    if (folderInline.mode === 'new-sub') {
      if (folderInline.parentRel) {
        const res = await resolveFolderOnDisk(folderInline.parentRel)
        cands = Array.isArray(res?.candidates) ? res.candidates.filter((c) => Boolean(c?.folder_path)) : []
      } else {
        const res = await fetchLoraRoots()
        cands = (Array.isArray(res?.roots) ? res.roots : []).filter(Boolean).map((r) => ({ folder_path: r, root: r }))
      }
    } else if (folderInline.oldRel) {
      const res = await resolveFolderOnDisk(folderInline.oldRel)
      cands = Array.isArray(res?.candidates) ? res.candidates.filter((c) => Boolean(c?.folder_path)) : []
    }
    if (seq !== inlineCandidatesSeq) return
    folderInline.candidates = cands
    folderInline.selectedCandidatePath = preferredCandidate(cands)?.folder_path || ''
  } catch {
    if (seq === inlineCandidatesSeq) {
      folderInline.candidates = []
      folderInline.selectedCandidatePath = ''
    }
  } finally {
    if (seq === inlineCandidatesSeq) folderInline.loadingCandidates = false
  }
}

function openNewFolderInline(parentRel: string): void {
  closeFolderMenu()
  Object.assign(folderInline, {
    open: true, mode: 'new-sub', parentRel, oldRel: '', value: '',
    candidates: [], selectedCandidatePath: '', busy: false, error: '',
  })
  void loadInlineCandidates()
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
      Object.assign(folderInline, {
        open: true, mode: 'rename', parentRel: '', oldRel: rel,
        value: rel.split('/').pop() || rel, candidates: [], selectedCandidatePath: '', busy: false, error: '',
      })
      void loadInlineCandidates()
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

function closeFolderMenu(): void {
  folderMenu.value = null
}

function isAbsoluteFsPath(p: string): boolean {
  return p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)
}

async function resolveAbsFolderPath(rel: string): Promise<string> {
  if (!rel || isAbsoluteFsPath(rel)) return rel
  try {
    const resolved = await resolveFolderOnDisk(rel)
    const cand = preferredCandidate(Array.isArray(resolved?.candidates) ? resolved.candidates : [])
    if (cand?.folder_path) return cand.folder_path
  } catch {
    // Fall back to configured model roots below.
  }
  try {
    const rootsRes = await fetchLoraRoots()
    const root = (rootsRes.roots || [])[0] || String(ui.settings.default_lora_root || '')
    const cleanRoot = root.replace(/[\\/]+$/, '')
    if (cleanRoot) return `${cleanRoot}/${rel}`
  } catch {
    // Fall through to relative path if roots unavailable.
  }
  return rel
}

function onFolderMenuDeleteFolder(rel: string): void {
  void resolveAbsFolderPath(rel)
    .then((abs) => { if (abs) emit('delete-folder', abs) })
    .catch((error) => toast.error((error as Error)?.message || 'Could not resolve folder path'))
}

async function resolveAbsFolderPaths(rel: string): Promise<string[]> {
  if (!rel || isAbsoluteFsPath(rel)) return rel ? [rel] : []
  const paths = new Set<string>()
  let candidates: ResolveFolderCandidate[] = []
  try {
    const resolved = await resolveFolderOnDisk(rel)
    candidates = Array.isArray(resolved?.candidates) ? resolved.candidates : []
    for (const c of candidates) {
      if (c?.folder_path && !c.is_symlink) paths.add(c.folder_path)
    }
  } catch {
    // Fall through to single preferred / root-based fallback below.
  }
  if (paths.size) return [...paths]
  const preferred = preferredCandidate(candidates)
  if (preferred?.folder_path) return [preferred.folder_path]
  const fallback = await resolveAbsFolderPath(rel)
  return fallback ? [fallback] : []
}

function onFolderMenuApplyTemplate(rel: string): void {
  void resolveAbsFolderPaths(rel)
    .then((paths) => { if (paths.length) emit('apply-template', paths) })
    .catch((error) => toast.error((error as Error)?.message || 'Could not resolve folder path'))
}

async function submitFolderInline(): Promise<void> {
  if (folderInline.busy) return
  const leaf = folderInline.value.trim()
  const nameErr = validateFolderLeafName(leaf)
  if (nameErr) {
    folderInline.error = nameErr
    return
  }
  folderInline.busy = true
  folderInline.error = ''
  try {
    if (folderInline.mode === 'new-sub') {
      const parentRel = folderInline.parentRel
      let absParent = ''
      const chosen = folderInline.candidates.find((c) => c.folder_path === folderInline.selectedCandidatePath)
      if (chosen?.folder_path) {
        absParent = chosen.folder_path.replace(/[\/]+$/, '')
      } else if (parentRel) {
        const resolved = await resolveFolderOnDisk(parentRel)
        const cand = preferredCandidate(resolved.candidates || [])
        if (!resolved.success || !cand?.folder_path) throw new Error(resolved.error || 'Folder path not found on disk')
        absParent = cand.folder_path.replace(/[\/]+$/, '')
      } else {
        const rootsRes = await fetchLoraRoots()
        absParent = (rootsRes.roots[0] || String(ui.settings.default_lora_root || '')).replace(/[\/]+$/, '')
      }
      if (!absParent) throw new Error('No model library root configured')
      await createModelFolder(`${absParent}/${leaf}`)
      const newRel = joinRelativeSubfolder(parentRel, leaf)
      sessionValidFolders.add(newRel)
      localExtraFolders.value = [...localExtraFolders.value, newRel]
      showEmptyFolders.value = true
      writeStorage(SHOW_EMPTY_STORAGE_KEY, 'true')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['loras', 'folder-index'] }),
        queryClient.invalidateQueries({ queryKey: ['loras', 'unified-folder-tree'] }),
      ])
      expandAncestors(newRel)
      folderInline.open = false
      toast.success(t('webui.folder.created', {}, 'Folder created'))
      selectFolder(newRel)
    } else {
      const oldRel = folderInline.oldRel
      let absOld = folderInline.candidates.find((c) => c.folder_path === folderInline.selectedCandidatePath)?.folder_path || ''
      if (!absOld) {
        const resolved = await resolveFolderOnDisk(oldRel)
        const cand = preferredCandidate(resolved.candidates || [])
        if (!resolved.success || !cand?.folder_path) throw new Error(resolved.error || 'Folder path not found on disk')
        absOld = cand.folder_path
      }
      const res = await renameModelFolder(absOld, leaf)
      if (!res.success) throw new Error(res.error || 'Could not rename folder')
      const newRel = (res.folder || joinRelativeSubfolder(oldRel.includes('/') ? oldRel.slice(0, oldRel.lastIndexOf('/') + 1) : '', leaf)).replace(/^\/+|\/+$/g, '')
      const nextFolder = rekeyFolderPath(filters.value.folder || '', oldRel, newRel)
      sessionValidFolders.add(newRel)
      if (nextFolder) sessionValidFolders.add(nextFolder)
      localExtraFolders.value = localExtraFolders.value.map((p) => rekeyFolderPath(p, oldRel, newRel))
      // Refresh folder tree BEFORE updating the route so FolderRail's existence
      // validation sees the new path and never resets it to root.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['loras', 'folder-index'] }),
        queryClient.invalidateQueries({ queryKey: ['loras'] }),
        queryClient.invalidateQueries({ queryKey: ['stats'] }),
      ])
      const nextExpanded = new Set(rekeyExpandedFolders(expanded.value, oldRel, newRel))
      expanded.value = nextExpanded
      writeStorage('loras_expandedNodes', JSON.stringify([...nextExpanded]))
      expandAncestors(newRel)
      if (nextFolder !== (filters.value.folder || '')) {
        update({ folder: nextFolder }, { push: true })
      }
      folderInline.open = false
      toast.success(t('webui.folder.renamed', {}, 'Folder renamed'))
    }
  } catch (error) {
    folderInline.error = (error as Error)?.message || 'Folder operation failed'
  } finally {
    folderInline.busy = false
  }
}

const folderActionBusyKey = ref('')

async function runFolderScan(rel: string): Promise<void> {
  if (folderActionBusyKey.value) return
  const busyKey = 'scan:' + rel
  folderActionBusyKey.value = busyKey
  try {
    await scanLoras({ fullRebuild: false, folder: rel || null })
    await queryClient.invalidateQueries({ queryKey: ['loras'] })
    toast.success(t('webui.folder.scanned', { name: rel || 'root' }, `Scanned folder: ${rel || 'root'}`))
  } catch (error) {
    toast.error((error as Error)?.message || 'Could not scan folder')
  } finally {
    if (folderActionBusyKey.value === busyKey) folderActionBusyKey.value = ''
  }
}

async function runFolderCheckUpdates(rel: string): Promise<void> {
  if (folderActionBusyKey.value) return
  const busyKey = 'updates:' + rel
  folderActionBusyKey.value = busyKey
  try {
    const res = await refreshLoraUpdates({ folder_path: rel })
    await queryClient.invalidateQueries({ queryKey: ['loras'] })
    const gateText = formatGateEventsText(res.events)
    const gateSummary = summarizeGateEvents(res.events)
    if (gateSummary.total > 0 || gateText) {
      toast.info(gateText || 'Gate changes detected', {
        actionLabel: t('webui.updates.showUpdates', {}, 'Show updates'),
        onAction: () => { void update({ updatesOnly: true }, { push: true }) },
      })
    } else {
      const n = Array.isArray(res.records) ? res.records.length : 0
      toast.success(t('webui.folder.updatesChecked', { count: n }, `Checked updates in folder: ${n} update(s)`))
    }
  } catch (error) {
    toast.error((error as Error)?.message || 'Folder update check failed')
  } finally {
    if (folderActionBusyKey.value === busyKey) folderActionBusyKey.value = ''
  }
}

function collapseAll(): void {
  expanded.value = new Set()
}

function selectFolder(path: string): void {
  if (path) expandAncestors(path)
  void setFolder(path)
}

function onFolderRowMouseDown(event: MouseEvent): void {
  if (event.button !== 0) return
  // Shift-click on a button would otherwise extend native text selection, and
  // plain clicks on buttons never collapse an existing document selection.
  if (event.shiftKey) event.preventDefault()
  clearNativeTextSelection()
}

/* ---------------------------------------------------------------------------
 * Drag model cards onto folders to move them on disk (single & bulk).
 * Classic parity: custom drop highlight, 600ms hover expand on collapsed
 * folders with children, edge auto-scroll inside the tree scroll container,
 * snapshot before first await (dragend resets session during flight).
 * ------------------------------------------------------------------------- */
const DRAG_HOVER_EXPAND_DELAY_MS = 600
const SIDEBAR_AUTOSCROLL_ZONE_PX = 48
const SIDEBAR_AUTOSCROLL_SPEED_PX = 12

const selection = useSelectionStore()

const railRootEl = ref<HTMLElement | null>(null)
const folderScrollEl = ref<HTMLElement | null>(null)
const dropTargetRel = ref<string | null>(null)
const folderMoveBusy = ref(false)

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
  return cardDragSession.active && cardDragSession.paths.length > 0 && !folderMoveBusy.value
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
  if (!cardDragSession.active || !cardDragSession.paths.length) return
  const rel = folderRelFromEventTarget(event.target)
  if (rel === null) return

  event.preventDefault()
  event.stopPropagation()

  // Snapshot before clearing: `dragend` fires immediately after `drop` and
  // resets the shared session while the async move is still awaiting roots.
  const targetRel = rel
  const pathsSnapshot = [...cardDragSession.paths]
  const fromBulkSnapshot = cardDragSession.fromBulk

  endCardDragSession()
  resetFolderDragVisuals()
  void performFolderDrop(targetRel, pathsSnapshot, fromBulkSnapshot)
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
      const rootsRes = await fetchLoraRoots()
      roots = Array.isArray(rootsRes.roots) ? rootsRes.roots : []
    } catch {
      roots = []
    }
    if (!roots.length && ui.settings.default_lora_root) {
      roots = [String(ui.settings.default_lora_root)]
    }

    let candidates: Array<{ folder_path?: string; root?: string }> | undefined
    if (targetRel) {
      try {
        const resolved = await resolveFolderOnDisk(targetRel)
        if (resolved?.success !== false && Array.isArray(resolved?.candidates)) {
          candidates = resolved.candidates
        }
      } catch {
        candidates = undefined
      }
    }

    const destination = resolveDropDestinationAbs(targetRel, paths[0]!, roots, candidates)
    if (!destination) {
      toast.error(t('sidebar.dragDrop.unableToResolveRoot', {}, 'Unable to determine destination path for move.'))
      return
    }

    const { toMove } = partitionPathsForTargetDir(paths, destination)
    if (!toMove.length) {
      toast.info(
        t('toast.api.allAlreadyInFolder', { type: 'LoRA' }, 'All selected models are already in the target folder'),
      )
      return
    }

    const movedPairs: Array<{ oldPath: string; newPath: string }> = []
    const failedItems: Array<{ path: string; message: string }> = []

    if (toMove.length === 1) {
      const res = await moveModelToFolder(toMove[0]!, destination, false)
      movedPairs.push({ oldPath: toMove[0]!, newPath: res.new_file_path || toMove[0]! })
    } else {
      const summary = await moveModelsToFolderBulk(toMove, destination, false)
      for (const item of summary.results) {
        const original = item.original_file_path || ''
        if (item.success && original) movedPairs.push({ oldPath: original, newPath: item.new_file_path || original })
        else if (original) failedItems.push({ path: original, message: String(item.message || '') })
      }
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
        queryClient.invalidateQueries({ queryKey: ['loras'] }),
        queryClient.invalidateQueries({ queryKey: ['stats'] }),
      ])
    }

    if (movedPairs.length > 0 && failedItems.length === 0) {
      if (movedPairs.length === 1) {
        toast.success(t('webui.bulk.movedOne', {}, 'Model moved'))
      } else {
        toast.success(
          t('webui.bulk.movedMany', { count: movedPairs.length }, `${movedPairs.length} models moved`),
        )
      }
    } else if (movedPairs.length > 0 && failedItems.length > 0) {
      const firstName = failedItems[0]!.path.split('/').pop() || ''
      toast.warning(
        t(
          'webui.bulk.movePartial',
          { ok: movedPairs.length, fail: failedItems.length, name: firstName },
          `${movedPairs.length} moved, ${failedItems.length} failed (${firstName})`,
        ),
      )
    } else {
      const reason = failedItems[0]?.message
      toast.error(reason || t('webui.bulk.moveFailed', {}, 'Move failed'))
    }
  } catch (error) {
    toast.error((error as Error)?.message || t('webui.bulk.moveFailed', {}, 'Move failed'))
  } finally {
    folderMoveBusy.value = false
  }
}

const rescanMutation = useMutation({
  mutationFn: () => scanLoras({ fullRebuild: false }),
  onSuccess: async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['loras'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
    ])
    toast.success(t('webui.library.refreshed', {}, 'Library refreshed.'))
  },
  onError: (error: unknown) => {
    toast.error(
      t('webui.library.refreshFailed', { message: (error as Error)?.message || '' }, 'Could not refresh the library.'),
    )
  },
})

const statusState = computed<'loading' | 'ready' | 'error'>(() => {
  // Folder data drives whether the library itself is usable; a failed totals
  // query only degrades the details popover and must not mark the library
  // unavailable while the grid is working.
  if (folderQuery.isError.value) return 'error'
  if (folderQuery.isPending.value) return 'loading'
  return 'ready'
})

const statusLabel = computed(() => {
  if (statusState.value === 'error') return t('sidebar.libraryStatus.error', {}, 'Library unavailable')
  if (statusState.value === 'loading') return t('sidebar.libraryStatus.loading', {}, 'Loading library')
  return t('sidebar.libraryStatus.ready', {}, 'Library ready')
})

const formatCountLocalized = (value: number) => formatCount(value, ui.settings.language === 'en' ? 'en-US' : undefined)
const detailsPopoverOpen = ref(false)

function openDuplicatesFromStatus(): void {
  detailsPopoverOpen.value = false
  void router.push({ path: route.path, query: { ...route.query, view: 'duplicates' } }).catch(() => {})
  window.dispatchEvent(new CustomEvent('lm:open-duplicates'))
}

function openExcludedFromStatus(): void {
  detailsPopoverOpen.value = false
  if (route.query.view === 'duplicates') {
    const next = { ...route.query } as Record<string, unknown>
    delete next.view
    void router.push({ path: route.path, query: next as never }).catch(() => {})
  }
  window.dispatchEvent(new CustomEvent('lm:open-excluded'))
}

const {
  triggerEl: detailsTriggerEl,
  onTriggerKeydown: onDetailsTriggerKeydown,
  onTriggerPointerdown: onDetailsTriggerPointerdown,
  onCloseAutoFocus: onDetailsCloseAutoFocus,
} = useTriggerFocusRestore()
</script>

<template>
  <aside
    ref="railRootEl"
    class="folder-rail flex h-full min-h-0 w-[232px] flex-none flex-col border-r border-line bg-rail px-3 pb-4 pt-[18px]"
    :class="{ 'is-card-drag-active': cardDragSession.active }"
    aria-label="Folders"
    data-testid="folder-rail"
    @dragenter="onRailDragEnter"
    @dragover="onRailDragOver"
    @dragleave="onRailDragLeave"
    @drop="onRailDrop"
  >
    <div class="flex flex-none items-center justify-between px-1.5 pb-3">
      <span class="font-mono lm-t-micro font-medium uppercase tracking-[0.12em] text-subtle">
        {{ t('sidebar.foldersTitle', {}, 'FOLDERS') }}
      </span>
      <div class="flex items-center gap-1">
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
          :aria-label="t('sidebar.createFolder', {}, 'New folder')"
          :title="t('sidebar.createFolder', {}, 'New folder')"
          data-testid="folder-new-root"
          @click="openNewFolderInline('')"
        >
          <FolderOpen :size="14" :stroke-width="1.7" aria-hidden="true" />
        </button>
        <DropdownMenuRoot v-model:open="viewOptionsOpen">
          <DropdownMenuTrigger as-child>
            <button
              ref="viewOptionsTriggerEl"
              type="button"
              class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink"
              :class="viewOptionsOpen ? 'bg-hover text-ink' : ''"
              :aria-label="t('sidebar.viewOptions', {}, 'View options')"
              :title="t('sidebar.viewOptions', {}, 'View options')"
              data-testid="sidebar-view-options"
              @keydown="onViewOptionsTriggerKeydown"
              @pointerdown="onViewOptionsTriggerPointerdown"
            >
              <SlidersHorizontal :size="13" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent
              align="end"
              :side-offset="6"
              :collision-padding="10"
              class="z-[70] w-[208px] rounded-xl border-[var(--lm-menu-border)] bg-[var(--lm-menu-bg)] p-1.5 shadow-[var(--lm-menu-shadow)]"
              data-testid="sidebar-view-options-menu"
              @close-auto-focus="onViewOptionsCloseAutoFocus"
            >
              <DropdownMenuRadioGroup :model-value="viewMode">
                <DropdownMenuRadioItem
                  value="tree"
                  :class="viewOptionItemClass"
                  data-testid="view-mode-tree"
                  @select="setViewMode('tree')"
                >
                  <Check v-if="viewMode === 'tree'" :size="13" :stroke-width="2.2" class="w-3.5 flex-none text-accent" aria-hidden="true" />
                  <span v-else class="w-3.5 flex-none" aria-hidden="true" />
                  {{ t('sidebar.treeView', {}, 'Tree view') }}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem
                  value="list"
                  :class="viewOptionItemClass"
                  data-testid="view-mode-list"
                  @select="setViewMode('list')"
                >
                  <Check v-if="viewMode === 'list'" :size="13" :stroke-width="2.2" class="w-3.5 flex-none text-accent" aria-hidden="true" />
                  <span v-else class="w-3.5 flex-none" aria-hidden="true" />
                  {{ t('sidebar.listView', {}, 'List view') }}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator class="my-1 h-px bg-line" />
              <DropdownMenuCheckboxItem
                :model-value="filters.recursive && viewMode !== 'list'"
                :disabled="viewMode === 'list'"
                :class="viewOptionItemClass"
                data-testid="toggle-recursive"
                @select.prevent
                @update:model-value="toggleViewRecursive"
              >
                <Check v-if="filters.recursive && viewMode !== 'list'" :size="13" :stroke-width="2.2" class="w-3.5 flex-none text-accent" aria-hidden="true" />
                <span v-else class="w-3.5 flex-none" aria-hidden="true" />
                {{ t('sidebar.recursiveOn', {}, 'Include subfolders') }}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                :model-value="showEmptyFolders"
                :class="viewOptionItemClass"
                data-testid="toggle-show-empty-folders"
                @select.prevent
                @update:model-value="toggleShowEmptyFolders"
              >
                <Check v-if="showEmptyFolders" :size="13" :stroke-width="2.2" class="w-3.5 flex-none text-accent" aria-hidden="true" />
                <span v-else class="w-3.5 flex-none" aria-hidden="true" />
                {{ t('sidebar.showEmptyFolders', {}, 'Show empty folders') }}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
          :disabled="expanded.size === 0 || viewMode === 'list'"
          :aria-label="t('sidebar.collapseAll', {}, 'Collapse all folders')"
          :title="t('sidebar.collapseAll', {}, 'Collapse all folders')"
          @click="collapseAll"
        >
          <ChevronsDownUp :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- Root -->
    <button
      type="button"
      class="flex h-[34px] flex-none items-center gap-2 rounded-lg px-2 text-left lm-t-rail-root font-semibold transition-colors"
      :class="[
        filters.folder === ''
          ? 'bg-accent-soft text-ink-strong'
          : 'text-muted hover:bg-hover hover:text-ink',
        dropTargetRel === '' ? 'is-drop-target bg-accent-soft' : '',
      ]"
      :aria-current="filters.folder === '' ? 'page' : undefined"
      data-drop-folder-rel=""
      data-testid="folder-root-row"
      :data-drop-target="dropTargetRel === '' ? 'true' : undefined"
      @mousedown="onFolderRowMouseDown"
      @contextmenu="onRootContextMenu"
      @click="selectFolder('')"
    >
      <House :size="15" :stroke-width="1.7" :class="filters.folder === '' ? 'text-accent' : 'text-subtle'" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate">{{ t('sidebar.loraRoot', {}, 'LoRA root') }}</span>
      <span
        v-if="!folderQuery.isPending.value"
        class="flex-none font-mono lm-t-micro tabular-nums"
        :class="filters.folder === '' ? 'text-accent' : 'text-subtle'"
      >{{ formatCountLocalized(rootCount) }}</span>
    </button>

    <!-- Folder tree -->
    <div ref="folderScrollEl" class="folder-tree-scroll mt-2 min-h-0 flex-1 overflow-y-auto pr-0.5">
      <div v-if="folderQuery.isPending.value" class="flex flex-col gap-1.5 px-2 py-1" aria-hidden="true">
        <div v-for="index in 9" :key="index" class="lm-skeleton h-[22px] rounded-md" :style="{ width: `${78 - (index % 3) * 12}%` }" />
      </div>

      <div v-else-if="folderQuery.isError.value" class="mx-1 mt-1 rounded-lg border border-line px-3 py-3">
        <div class="flex items-center gap-1.5 lm-t-xs text-danger">
          <TriangleAlert :size="12" :stroke-width="1.8" aria-hidden="true" />
          {{ t('sidebar.foldersFailed', {}, 'Folders unavailable') }}
        </div>
        <button :disabled="folderQuery.isFetching.value"
          type="button"
          class="mt-2 flex items-center gap-1.5 lm-t-sm font-medium text-accent hover:text-accent-strong"
          @click="folderQuery.refetch()"
        >
          <RefreshCw :size="11" :stroke-width="1.8" aria-hidden="true" />
          {{ t('common.actions.retry', {}, 'Retry') }}
        </button>
      </div>

      <div v-else-if="flatFolders.length === 0" class="px-2 pt-1 lm-t-xs leading-relaxed text-subtle">
        {{ t('sidebar.noFolders', {}, 'No subfolders yet.') }}
      </div>

      <div v-else class="flex flex-col gap-px" role="tree" aria-label="Folder tree">
        <div
          v-for="item in flatFolders"
          :key="item.node.path"
          class="group flex h-[29px] items-center rounded-[7px] pr-1 transition-colors"
          :class="[
            filters.folder === item.node.path ? 'bg-accent-soft' : 'hover:bg-hover',
            dropTargetRel === item.node.path ? 'is-drop-target bg-accent-soft' : '',
          ]"
          role="treeitem"
          :data-folder-rel="item.node.path"
          :data-empty="item.isEmpty ? 'true' : 'false'"
          :data-drop-folder-rel="item.node.path"
          :data-drop-target="dropTargetRel === item.node.path ? 'true' : undefined"
          :aria-expanded="item.hasChildren ? item.isExpanded : undefined"
          @mousedown="onFolderRowMouseDown"
          @contextmenu="onFolderRowContextMenu($event, item.node.path)"
          :aria-selected="filters.folder === item.node.path"
          :style="{ paddingLeft: `${Math.min(item.depth, 4) * 13 + 4}px` }"
        >
          <button
            v-if="item.hasChildren"
            type="button"
            class="grid size-5 flex-none place-items-center rounded text-subtle transition-colors hover:bg-active hover:text-ink"
            :aria-label="`${item.isExpanded ? 'Collapse' : 'Expand'} ${item.node.name}`"
            @click.stop="toggleExpanded(item.node.path)"
          >
            <component :is="item.isExpanded ? ChevronDown : ChevronRight" :size="12" :stroke-width="2" aria-hidden="true" />
          </button>
          <span v-else class="size-5 flex-none" aria-hidden="true" />
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 py-1 text-left lm-t-rail transition-colors"
            :class="filters.folder === item.node.path ? 'font-medium text-ink-strong' : 'text-muted group-hover:text-ink'"
            :title="item.node.path"
            @click="selectFolder(item.node.path)"
          >
            <component
              :is="item.isExpanded && item.hasChildren ? FolderOpen : Folder"
              :size="14"
              :stroke-width="1.6"
              class="folder-icon flex-none"
              :class="[
                filters.folder === item.node.path ? 'text-accent' : 'text-faint group-hover:text-subtle',
                item.isEmpty && filters.folder !== item.node.path ? 'opacity-45' : '',
              ]"
              aria-hidden="true"
            />
            <span
              class="folder-name min-w-0 flex-1 truncate"
              :class="item.isEmpty && filters.folder !== item.node.path ? 'opacity-55 italic' : ''"
            >{{ viewMode === 'list' ? item.node.path : item.node.name }}</span>
            <span
              v-if="viewMode !== 'list'"
              class="flex-none pr-1 font-mono lm-t-micro tabular-nums"
              :class="filters.folder === item.node.path ? 'text-accent' : 'text-faint'"
            >{{ formatCountLocalized(item.node.count) }}</span>
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="cardDragSession.active"
      class="mt-2 flex flex-none items-center gap-1.5 rounded-lg border border-accent-border bg-surface px-2 py-1.5 lm-t-xs font-medium text-accent shadow-sm"
      data-testid="folder-drag-hint"
    >
      <FolderInput :size="13" :stroke-width="1.9" class="flex-none" aria-hidden="true" />
      <span class="min-w-0 flex-1 leading-snug">
        {{ t('webui.folder.dropToMoveHint', { count: cardDragSession.paths.length }, `Move ${cardDragSession.paths.length} model(s) — drop on a folder`) }}
      </span>
    </div>

    <!-- Status + details -->
    <div class="mt-3 flex-none border-t border-line pt-2.5">
      <div class="rounded-[10px] border border-line bg-surface-2/40 p-2" data-testid="folder-status-card">
        <div class="flex items-center justify-between px-0.5">
          <span class="flex min-w-0 items-center gap-1.5 lm-t-xs text-muted">
            <span
              class="size-[5px] flex-none rounded-full"
              :class="{
                'bg-success shadow-[0_0_0_3px_rgba(111,198,144,.1)]': statusState === 'ready',
                'bg-amber': statusState === 'loading',
                'bg-danger': statusState === 'error',
              }"
            />
            <span class="truncate">{{ statusLabel }}</span>
          </span>
        </div>

        <PopoverRoot v-model:open="detailsPopoverOpen">
        <PopoverTrigger as-child>
          <button
            ref="detailsTriggerEl"
            type="button"
            @keydown="onDetailsTriggerKeydown"
            @pointerdown="onDetailsTriggerPointerdown"
            class="mt-1 flex h-8 w-full items-center justify-between gap-2 rounded-md px-1 text-left text-muted transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent hover:bg-hover hover:text-ink"
            :aria-label="t('sidebar.libraryDetails.open', {}, 'Open library details')"
            data-testid="folder-status-details-trigger"
          >
            <span class="min-w-0 flex-1 truncate font-mono lm-t-micro tracking-[0.02em]">
              <template v-if="overview">
                {{ formatCountLocalized(overview.lora_count) }} {{ t('sidebar.libraryDetails.models', {}, 'models') }} · {{ formatFileSize(overview.lora_size ?? overview.total_size) }}
              </template>
              <template v-else>
                {{ formatCountLocalized(rootCount) }} {{ t('sidebar.libraryDetails.models', {}, 'models') }}
              </template>
            </span>
            <ChevronRight :size="12" :stroke-width="2" class="flex-none text-subtle" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent @close-auto-focus="onDetailsCloseAutoFocus"
            side="top"
            align="start"
            :side-offset="8"
            :collision-padding="10"
            class="z-[70] w-[320px] rounded-xl border border-line-strong bg-surface p-4 shadow-[var(--lm-menu-shadow)]"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono lm-t-micro font-medium uppercase tracking-[0.12em] text-subtle">
                {{ t('sidebar.libraryDetails.title', {}, 'LIBRARY') }}
              </span>
              <span class="flex items-center gap-1.5 font-mono lm-t-micro text-subtle">
                <span
                  class="size-[5px] rounded-full"
                  :class="statusState === 'ready' ? 'bg-success' : statusState === 'error' ? 'bg-danger' : 'bg-amber'"
                />
                {{ statusLabel }}
              </span>
            </div>

            <div v-if="overview" class="mt-3 grid grid-cols-3 gap-2">
              <div class="rounded-lg border border-line bg-ground px-2.5 py-2">
                <div class="font-mono lm-t-micro uppercase tracking-[0.08em] text-subtle">{{ t('sidebar.libraryDetails.loras', {}, 'LoRAs') }}</div>
                <div class="mt-1 lm-t-stat font-semibold tracking-[-0.02em] text-ink">{{ formatCountLocalized(overview.lora_count) }}</div>
              </div>
              <div class="rounded-lg border border-line bg-ground px-2.5 py-2">
                <div class="font-mono lm-t-micro uppercase tracking-[0.08em] text-subtle">{{ t('sidebar.libraryDetails.checkpoints', {}, 'Checkpoints') }}</div>
                <div class="mt-1 lm-t-stat font-semibold tracking-[-0.02em] text-ink">{{ formatCountLocalized(overview.checkpoint_count) }}</div>
              </div>
              <div class="rounded-lg border border-line bg-ground px-2.5 py-2">
                <div class="font-mono lm-t-micro uppercase tracking-[0.08em] text-subtle">{{ t('sidebar.libraryDetails.embeddings', {}, 'Embeddings') }}</div>
                <div class="mt-1 lm-t-stat font-semibold tracking-[-0.02em] text-ink">{{ formatCountLocalized(overview.embedding_count) }}</div>
              </div>
            </div>
            <div v-else-if="overviewQuery.isError.value" class="mt-3 flex items-center gap-2 rounded-lg border border-line bg-ground px-2.5 py-2 lm-t-xs text-danger">
              <TriangleAlert :size="12" :stroke-width="1.8" aria-hidden="true" />
              {{ t('sidebar.libraryDetails.overviewFailed', {}, 'Library totals are unavailable right now.') }}
            </div>

            <div class="mt-2.5 flex items-center justify-between gap-2 border-t border-line pt-2.5 lm-t-xs">
              <span class="text-subtle">{{ t('sidebar.libraryDetails.onDisk', {}, 'On disk') }}</span>
              <span class="font-mono lm-t-meta text-ink-soft">{{ overview ? formatFileSize(overview.lora_size ?? overview.total_size) : '—' }}</span>
            </div>
            <p class="mt-1 truncate lm-t-meta text-subtle">
              {{ t('webui.folderOps.onDiskNoteShort', {}, 'Model weights on disk (excludes previews)') }}
            </p>

            <div class="mt-3 space-y-1.5 border-t border-line pt-2.5">
              <div class="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  class="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-transparent lm-t-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
                  :disabled="rescanMutation.isPending.value"
                  @click="rescanMutation.mutate()"
                >
                  <LoaderCircle v-if="rescanMutation.isPending.value" :size="12" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                  <RefreshCw v-else :size="12" :stroke-width="1.8" aria-hidden="true" />
                  {{ rescanMutation.isPending.value ? t('sidebar.libraryDetails.rescanning', {}, 'Rescanning…') : t('sidebar.libraryDetails.rescan', {}, 'Rescan') }}
                </button>
                <button
                  type="button"
                  data-testid="folder-status-find-duplicates"
                  class="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-transparent lm-t-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                  @click="openDuplicatesFromStatus"
                >
                  <Files :size="12" :stroke-width="1.8" aria-hidden="true" />
                  {{ t('webui.duplicates.title', {}, 'Find duplicates') }}
                </button>
              </div>
              <button
                type="button"
                data-testid="folder-status-manage-excluded"
                class="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-transparent lm-t-xs font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
                @click="openExcludedFromStatus"
              >
                <EyeOff :size="12" :stroke-width="1.8" aria-hidden="true" />
                {{ t('globalContextMenu.manageExcludedModels.label', {}, 'Manage Excluded Models') }}
              </button>
            </div>
          </PopoverContent>
        </PopoverPortal>
        </PopoverRoot>
      </div>
    </div>

    <AppContextMenu
      :open="Boolean(folderMenu)"
      :x="folderMenu?.x ?? 0"
      :y="folderMenu?.y ?? 0"
      :items="folderMenuItems"
      menu-test-id="folder-context-menu"
      test-id-prefix="folder-menu"
      :width="248"
      @select="onFolderMenuSelect"
      @close="closeFolderMenu"
    />
    <Teleport to="body">
      <div
        v-if="folderInline.open"
        class="fixed inset-0 z-[115] grid place-items-center bg-[var(--lm-overlay)] p-4"
        data-testid="folder-inline-overlay"
        @pointerdown.self="!folderInline.busy && (folderInline.open = false)"
      >
        <div
          role="dialog"
          aria-modal="true"
          class="w-[380px] max-w-full rounded-2xl border border-line-strong bg-surface p-5 text-ink shadow-[var(--lm-menu-shadow)]"
          data-testid="folder-inline-dialog"
        >
          <h3 class="lm-t-h2 font-semibold">{{ folderInline.mode === 'rename' ? t('sidebar.renameFolder', {}, 'Rename folder') : t('sidebar.createFolder', {}, 'New folder') }}</h3>
          <p v-if="folderInlinePath" class="mt-1 break-words font-mono lm-t-xs leading-relaxed text-muted" :title="folderInlinePath">
            <template v-for="(segment, index) in folderInlinePathSegments" :key="index"><span v-if="index > 0">/<wbr></span>{{ segment }}</template>
          </p>
          <div v-if="folderInline.candidates.length > 1" class="mt-3">
            <label for="folder-inline-root-select" class="block lm-t-xs font-medium text-ink-soft">{{ t('webui.folderOps.rootLabel', {}, 'Root') }}:</label>
            <select
              id="folder-inline-root-select"
              v-model="folderInline.selectedCandidatePath"
              class="mt-1 h-9 w-full rounded-lg border border-line-strong bg-ground px-2 lm-t-xs font-mono text-ink outline-none focus:border-accent"
              data-testid="folder-inline-root-select"
              :disabled="folderInline.busy"
            >
              <option v-for="c in folderInline.candidates" :key="c.folder_path" :value="c.folder_path">{{ candidateRootLabel(c) }}</option>
            </select>
          </div>
          <input
            v-model="folderInline.value"
            type="text"
            class="mt-3 h-9 w-full rounded-lg border border-line-strong bg-ground px-2.5 lm-t-sm text-ink outline-none focus:border-accent"
            data-testid="folder-inline-input"
            :placeholder="t('settings.directoryPicker.newFolderPlaceholder', {}, 'Folder name')"
            @keydown.enter.prevent="submitFolderInline"
          />
          <p v-if="folderInline.error" class="mt-2 text-xs text-danger" data-testid="folder-inline-error">{{ folderInline.error }}</p>
          <div class="mt-4 flex justify-end gap-2">
            <button type="button" class="h-9 rounded-lg border border-line px-3.5 lm-t-sm text-ink-soft hover:bg-hover" :disabled="folderInline.busy" data-testid="folder-inline-cancel" @click="folderInline.open = false">{{ t('common.cancel', {}, 'Cancel') }}</button>
            <button type="button" class="h-9 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink hover:bg-accent-strong disabled:opacity-50" :disabled="folderInline.busy" data-testid="folder-inline-confirm" @click="submitFolderInline">{{ folderInline.busy ? 'Working…' : (folderInline.mode === 'rename' ? t('common.actions.save', {}, 'Save') : t('settings.directoryPicker.create', {}, 'Create')) }}</button>
          </div>
        </div>
      </div>
    </Teleport>
  </aside>
</template>

<style scoped>
.folder-tree-scroll {
  scrollbar-gutter: stable;
}
.folder-rail {
  min-height: 0;
}

.folder-rail [data-drop-folder-rel] {
  transition: box-shadow 120ms ease, background-color 120ms ease;
}

.folder-rail .is-drop-target {
  box-shadow: inset 0 0 0 1.5px var(--lm-accent);
}

@media (max-width: 1119px) {
  .folder-rail {
    display: none;
  }
}
</style>
