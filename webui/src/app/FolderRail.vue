<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  House,
  Folder,
  FolderOpen,
  HeartPulse,
  LoaderCircle,
  RefreshCw,
  SlidersHorizontal,
  TriangleAlert,
} from '@lucide/vue'
import {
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
  findFolder,
  folderAncestors,
  refreshLoraUpdates,
  renameModelFolder,
  resolveFolderOnDisk,
  scanLoras,
} from '@/api/lora'
import AppContextMenu from '@/components/AppContextMenu.vue'
import {
  buildFolderMenuItems,
  joinRelativeSubfolder,
  mergeExtraFoldersIntoTree,
  rekeyExpandedFolders,
  rekeyFolderPath,
  validateFolderLeafName,
} from '@/features/library/folderActions'
import { formatGateEventsText, summarizeGateEvents } from '@/features/library/updateChecks'
import type { FolderNode } from '@/api/types'
import { runtime } from '@/runtime/adapter'
import { formatCount, formatFileSize } from '@/lib/format'
import { t } from '@/i18n'
import { useLibraryRouteState } from '@/features/library/libraryQuery'
import type { ContextMenuActionItem } from '@/components/contextMenuTypes'
import { readStorage, writeStorage } from '@/runtime/theme'
import { useToastStore } from '@/stores/toasts'
import { useUiStore } from '@/stores/ui'

const { filters, update, setFolder, setRecursive } = useLibraryRouteState()
const toast = useToastStore()
const ui = useUiStore()
const queryClient = useQueryClient()

const folderQuery = useQuery({
  queryKey: ['loras', 'folder-index'],
  queryFn: () => fetchFolderIndex(),
  staleTime: 60_000,
})

const overviewQuery = useQuery({
  queryKey: ['stats', 'collection-overview'],
  queryFn: () => fetchCollectionOverview(),
  staleTime: 120_000,
  retry: 1,
})

const sessionValidFolders = new Set<string>()
const localExtraFolders = ref<string[]>([])
const tree = computed<FolderNode[]>(() => mergeExtraFoldersIntoTree(buildFolderTree(folderQuery.data.value?.root), localExtraFolders.value))
const rootCount = computed(() => Number(folderQuery.data.value?.root?.count) || 0)
const overview = computed(() => overviewQuery.data.value?.data)

const EXPANDED_STORAGE_KEY = 'loras_expandedNodes'
const DISPLAY_MODE_STORAGE_KEY = 'loras_displayMode'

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

watch(
  expanded,
  (value) => writeStorage(EXPANDED_STORAGE_KEY, JSON.stringify([...value])),
  { deep: true },
)

function setViewMode(mode: 'tree' | 'list'): void {
  viewMode.value = mode
  writeStorage(DISPLAY_MODE_STORAGE_KEY, mode)
  // Classic list view forces non-recursive folder filtering.
  if (mode === 'list' && filters.value.recursive !== false) void setRecursive(false)
}

function toggleViewRecursive(): void {
  if (viewMode.value === 'list') return
  void setRecursive(filters.value.recursive === false)
}

interface FlatFolder {
  node: FolderNode
  depth: number
  hasChildren: boolean
  isExpanded: boolean
}

const flatFolders = computed<FlatFolder[]>(() => {
  if (viewMode.value === 'list') {
    const all: FlatFolder[] = []
    const walkAll = (nodes: FolderNode[]) => {
      for (const node of nodes) {
        all.push({ node, depth: 0, hasChildren: false, isExpanded: false })
        if (node.children.length) walkAll(node.children)
      }
    }
    walkAll(tree.value)
    return all.sort((a, b) => a.node.path.localeCompare(b.node.path))
  }
  const out: FlatFolder[] = []
  const walk = (nodes: FolderNode[], depth: number) => {
    for (const node of nodes) {
      const isExpanded = expanded.value.has(node.path)
      out.push({ node, depth, hasChildren: node.children.length > 0, isExpanded })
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
  [() => filters.value.folder, tree, () => folderQuery.data.value],
  ([folder, nodes, response]) => {
    if (folder) expandAncestors(folder)
    // Freshly created (empty) folders may not yet be in model-count folder-index;
    // keep their URL selection valid until the tree confirms them.
    if (folder && sessionValidFolders.has(folder)) {
      if (findFolder(nodes, folder)) sessionValidFolders.delete(folder)
      return
    }
    // Validate a folder restored from localStorage / a shared link once the
    // real tree is known, then fall back to the root instead of showing an
    // empty grid with no visible selection.
    if (response && folder && nodes.length > 0 && !findFolder(nodes, folder)) {
      void setFolder('')
    }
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

const folderInline = reactive({
  open: false,
  mode: 'new-sub' as 'new-sub' | 'rename',
  parentRel: '',
  oldRel: '',
  value: '',
  busy: false,
  error: '',
})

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
    const focusables = Array.from(root.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])'))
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


function openNewFolderInline(parentRel: string): void {
  closeFolderMenu()
  Object.assign(folderInline, { open: true, mode: 'new-sub', parentRel, oldRel: '', value: '', busy: false, error: '' })
}

function onFolderMenuSelect(id: string): void {
  const rel = folderMenu.value?.rel || ''
  closeFolderMenu()
  switch (id) {
    case 'folder-open':
      selectFolder(rel)
      break
    case 'folder-new-sub':
      openNewFolderInline(rel)
      break
    case 'folder-rename':
      if (!rel) return
      Object.assign(folderInline, {
        open: true, mode: 'rename', parentRel: '', oldRel: rel,
        value: rel.split('/').pop() || rel, busy: false, error: '',
      })
      break
    case 'folder-scan':
      void runFolderScan(rel)
      break
    case 'folder-check-updates':
      void runFolderCheckUpdates(rel)
      break
  }
}

function closeFolderMenu(): void {
  folderMenu.value = null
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
      if (parentRel) {
        const resolved = await resolveFolderOnDisk(parentRel)
        const cand = resolved.candidates?.[0]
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
      const resolved = await resolveFolderOnDisk(oldRel)
      const cand = resolved.candidates?.[0]
      if (!resolved.success || !cand?.folder_path) throw new Error(resolved.error || 'Folder path not found on disk')
      const res = await renameModelFolder(cand.folder_path, leaf)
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

async function runFolderScan(rel: string): Promise<void> {
  try {
    await scanLoras({ fullRebuild: false, folder: rel || null })
    await queryClient.invalidateQueries({ queryKey: ['loras'] })
    toast.success(t('webui.folder.scanned', { name: rel || 'root' }, `Scanned folder: ${rel || 'root'}`))
  } catch (error) {
    toast.error((error as Error)?.message || 'Could not scan folder')
  }
}

async function runFolderCheckUpdates(rel: string): Promise<void> {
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
  }
}

function collapseAll(): void {
  expanded.value = new Set()
}

function selectFolder(path: string): void {
  if (path) expandAncestors(path)
  void setFolder(path)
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

const statusHref = computed(() => runtime.legacyUrl('/loras?open=doctor'))
const formatCountLocalized = (value: number) => formatCount(value, ui.settings.language === 'en' ? 'en-US' : undefined)
</script>

<template>
  <aside class="folder-rail flex h-full min-h-0 w-[232px] flex-none flex-col border-r border-line bg-rail px-3 pb-4 pt-[18px]" aria-label="Folders">
    <div class="flex flex-none items-center justify-between px-1.5 pb-3">
      <span class="font-mono lm-t-micro font-medium uppercase tracking-[0.12em] text-subtle">
        {{ t('sidebar.foldersTitle', {}, 'FOLDERS') }}
      </span>
      <div class="flex items-center gap-1">
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
          :aria-label="t('webui.folder.newRootFolder', {}, 'New folder')"
          :title="t('webui.folder.newRootFolder', {}, 'New folder')"
          data-testid="folder-new-root"
          @click="openNewFolderInline('')"
        >
          <FolderOpen :size="14" :stroke-width="1.7" aria-hidden="true" />
        </button>
        <div class="relative">
          <button
            type="button"
            class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
            :class="viewOptionsOpen ? 'bg-hover text-ink' : ''"
            :aria-label="t('webui.sidebar.viewOptions', {}, 'Folder view options')"
            :title="t('webui.sidebar.viewOptions', {}, 'Folder view options')"
            aria-haspopup="menu"
            :aria-expanded="viewOptionsOpen ? 'true' : 'false'"
            data-testid="sidebar-view-options"
            @click="viewOptionsOpen = !viewOptionsOpen"
          >
            <SlidersHorizontal :size="13" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <div
            v-if="viewOptionsOpen"
            class="absolute right-0 top-[30px] z-[60] w-[224px] rounded-xl border border-line-strong bg-surface p-1.5 shadow-[var(--lm-menu-shadow)]"
            role="menu"
            data-testid="sidebar-view-options-menu"
            @keydown.esc.stop="viewOptionsOpen = false"
          >
            <button
              type="button"
              role="menuitemradio"
              :aria-checked="viewMode === 'tree'"
              class="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left lm-t-sm text-ink-soft hover:bg-hover"
              data-testid="view-mode-tree"
              @click="setViewMode('tree')"
            >
              <span class="w-3 text-accent">{{ viewMode === 'tree' ? '●' : '' }}</span>
              {{ t('webui.sidebar.treeView', {}, 'Tree view') }}
            </button>
            <button
              type="button"
              role="menuitemradio"
              :aria-checked="viewMode === 'list'"
              class="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left lm-t-sm text-ink-soft hover:bg-hover"
              data-testid="view-mode-list"
              @click="setViewMode('list')"
            >
              <span class="w-3 text-accent">{{ viewMode === 'list' ? '●' : '' }}</span>
              {{ t('webui.sidebar.listView', {}, 'List view (flat paths)') }}
            </button>
            <div class="my-1 h-px bg-line" role="separator" aria-hidden="true" />
            <button
              type="button"
              role="menuitemcheckbox"
              :aria-checked="filters.recursive ? 'true' : 'false'"
              :disabled="viewMode === 'list'"
              class="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left lm-t-sm text-ink-soft hover:bg-hover disabled:opacity-40"
              data-testid="toggle-recursive"
              @click="toggleViewRecursive"
            >
              <input type="checkbox" class="pointer-events-none size-3 accent-[var(--lm-accent)]" :checked="filters.recursive && viewMode !== 'list'" tabindex="-1" aria-hidden="true" />
              {{ t('webui.sidebar.includeSubfolders', {}, 'Include subfolders') }}
            </button>
          </div>
        </div>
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
      <div v-if="viewOptionsOpen" class="fixed inset-0 z-40" aria-hidden="true" @click="viewOptionsOpen = false" />
    </div>

    <!-- Root -->
    <button
      type="button"
      class="flex h-[34px] flex-none items-center gap-2 rounded-lg px-2 text-left lm-t-rail-root font-semibold transition-colors"
      :class="
        filters.folder === ''
          ? 'bg-accent-soft text-ink-strong'
          : 'text-muted hover:bg-hover hover:text-ink'
      "
      :aria-current="filters.folder === '' ? 'page' : undefined"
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
    <div class="folder-tree-scroll mt-2 min-h-0 flex-1 overflow-y-auto pr-0.5">
      <div v-if="folderQuery.isPending.value" class="flex flex-col gap-1.5 px-2 py-1" aria-hidden="true">
        <div v-for="index in 9" :key="index" class="lm-skeleton h-[22px] rounded-md" :style="{ width: `${78 - (index % 3) * 12}%` }" />
      </div>

      <div v-else-if="folderQuery.isError.value" class="mx-1 mt-1 rounded-lg border border-line px-3 py-3">
        <div class="flex items-center gap-1.5 lm-t-xs text-danger">
          <TriangleAlert :size="12" :stroke-width="1.8" aria-hidden="true" />
          {{ t('sidebar.foldersFailed', {}, 'Folders unavailable') }}
        </div>
        <button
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
          :class="filters.folder === item.node.path ? 'bg-accent-soft' : 'hover:bg-hover'"
          role="treeitem"
          :data-folder-rel="item.node.path"
          :aria-expanded="item.hasChildren ? item.isExpanded : undefined"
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
              class="flex-none"
              :class="filters.folder === item.node.path ? 'text-accent' : 'text-faint group-hover:text-subtle'"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate">{{ viewMode === 'list' ? item.node.path : item.node.name }}</span>
            <span
              class="flex-none pr-1 font-mono lm-t-micro tabular-nums"
              :class="filters.folder === item.node.path ? 'text-accent' : 'text-faint'"
            >{{ formatCountLocalized(item.node.count) }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Status + details -->
    <div class="mt-3 flex-none border-t border-line pt-2.5">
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
        <a
          :href="statusHref"
          class="flex h-6 flex-none items-center gap-1 rounded-[5px] px-1.5 lm-t-meta text-muted transition-colors hover:bg-hover hover:text-ink"
          :title="`${t('doctor.title', {}, 'Doctor')} — classic UI`"
        >
          <HeartPulse :size="12" :stroke-width="1.7" class="text-accent" aria-hidden="true" />
          {{ t('doctor.title', {}, 'Doctor') }}
        </a>
      </div>

      <PopoverRoot>
        <PopoverTrigger as-child>
          <button
            type="button"
            class="mt-1 flex h-8 w-full items-center justify-between gap-2 rounded-md px-1 text-left text-muted transition-colors hover:bg-hover hover:text-ink"
            :aria-label="t('sidebar.libraryDetails.open', {}, 'Open library details')"
          >
            <span class="min-w-0 flex-1 truncate font-mono lm-t-micro tracking-[0.02em]">
              <template v-if="overview">
                {{ formatCountLocalized(overview.total_models) }} {{ t('sidebar.libraryDetails.models', {}, 'models') }} · {{ formatFileSize(overview.total_size) }}
              </template>
              <template v-else>
                {{ formatCountLocalized(rootCount) }} {{ t('sidebar.libraryDetails.models', {}, 'models') }}
              </template>
            </span>
            <ChevronRight :size="12" :stroke-width="2" class="flex-none text-subtle" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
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
              <span class="font-mono lm-t-meta text-ink-soft">{{ overview ? formatFileSize(overview.total_size) : '—' }}</span>
            </div>
            <p class="mt-1.5 lm-t-meta leading-relaxed text-subtle">
              {{ t('sidebar.libraryDetails.sizeNote', {}, 'Disk size counts model weights across all library roots; previews and sidecars are excluded.') }}
            </p>

            <div class="mt-3 flex items-center gap-1.5 border-t border-line pt-2.5">
              <button
                type="button"
                class="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-transparent lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
                :disabled="rescanMutation.isPending.value"
                @click="rescanMutation.mutate()"
              >
                <LoaderCircle v-if="rescanMutation.isPending.value" :size="12" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
                <RefreshCw v-else :size="12" :stroke-width="1.8" aria-hidden="true" />
                {{ rescanMutation.isPending.value ? t('sidebar.libraryDetails.rescanning', {}, 'Rescanning…') : t('sidebar.libraryDetails.rescan', {}, 'Rescan') }}
              </button>
              <a
                :href="statusHref"
                class="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-transparent lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink"
              >
                <HeartPulse :size="12" :stroke-width="1.8" class="text-accent" aria-hidden="true" />
                {{ t('doctor.title', {}, 'Doctor') }}
              </a>
            </div>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </div>

    <AppContextMenu
      :open="Boolean(folderMenu)"
      :x="folderMenu?.x ?? 0"
      :y="folderMenu?.y ?? 0"
      :items="folderMenuItems"
      menu-test-id="folder-context-menu"
      test-id-prefix="folder-menu"
      :width="216"
      @select="onFolderMenuSelect"
      @close="closeFolderMenu"
    />
    <Teleport to="body">
      <div
        v-if="folderInline.open"
        class="fixed inset-0 z-[115] grid place-items-center bg-black/50 p-4"
        data-testid="folder-inline-overlay"
        @pointerdown.self="!folderInline.busy && (folderInline.open = false)"
      >
        <div
          role="dialog"
          aria-modal="true"
          class="w-[380px] max-w-full rounded-2xl border border-line-strong bg-surface p-5 text-ink shadow-[var(--lm-menu-shadow)]"
          data-testid="folder-inline-dialog"
        >
          <h3 class="text-sm font-semibold">{{ folderInline.mode === 'rename' ? t('webui.folder.renameTitle', {}, 'Rename folder') : t('webui.folder.newTitle', {}, 'New folder') }}</h3>
          <p v-if="folderInline.parentRel || folderInline.oldRel" class="mt-1 font-mono text-[11px] text-muted break-all">{{ folderInline.mode === 'rename' ? folderInline.oldRel : folderInline.parentRel }}</p>
          <input
            v-model="folderInline.value"
            type="text"
            class="mt-3 h-9 w-full rounded-lg border border-line-strong bg-ground px-2.5 text-xs text-ink outline-none focus:border-accent"
            data-testid="folder-inline-input"
            :placeholder="t('webui.folder.namePlaceholder', {}, 'Folder name')"
            @keydown.enter.prevent="submitFolderInline"
          />
          <p v-if="folderInline.error" class="mt-2 text-xs text-danger" data-testid="folder-inline-error">{{ folderInline.error }}</p>
          <div class="mt-4 flex justify-end gap-2">
            <button type="button" class="h-8 rounded-lg border border-line px-3 text-xs text-ink-soft hover:bg-hover" :disabled="folderInline.busy" data-testid="folder-inline-cancel" @click="folderInline.open = false">{{ t('common.cancel', {}, 'Cancel') }}</button>
            <button type="button" class="h-8 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink hover:bg-accent-strong disabled:opacity-50" :disabled="folderInline.busy" data-testid="folder-inline-confirm" @click="submitFolderInline">{{ folderInline.busy ? 'Working…' : (folderInline.mode === 'rename' ? t('common.save', {}, 'Save') : t('webui.folder.createBtn', {}, 'Create')) }}</button>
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

@media (max-width: 1119px) {
  .folder-rail {
    display: none;
  }
}
</style>
