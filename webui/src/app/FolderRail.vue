<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import { useTriggerFocusRestore } from '@/lib/triggerFocus'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  FolderPlus,
  FolderInput,
  House,
  Folder,
  FolderOpen,
  LoaderCircle,
  Pencil,
  RefreshCw,
  SlidersHorizontal,
  TriangleAlert,
  X,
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
} from 'reka-ui'
import { createModelApi } from '@/api/modelApi'
import { modelFolderTreeKey } from '@/api/queryKeys'
import { pageStorageKeys } from '@/lib/storageKeys'
import { getModelLibraryProfile, rootLabelText } from '@/features/library/modelLibraryProfile'
import AppContextMenu from '@/components/AppContextMenu.vue'
import type { FolderNode } from '@/api/types'
import { formatCompactCount, formatCount, formatCountTitle } from '@/lib/format'
import { clearNativeTextSelection } from '@/lib/nativeSelection'
import { t } from '@/i18n'
import { buildLibraryQuery, useLibraryRouteState } from '@/features/library/libraryQuery'
import { readBooleanPreference } from '@/runtime/storage'
import { useUiStore } from '@/stores/ui'
import { useSidebarStore } from '@/stores/sidebar'
import { useRoute, useRouter } from 'vue-router'
import { useFolderTree, type FlatFolder } from './folderRail/useFolderTree'
import { useFolderInlineEdit } from './folderRail/useFolderInlineEdit'
import { useFolderMenuActions } from './folderRail/useFolderMenuActions'
import { useFolderDragMove } from './folderRail/useFolderDragMove'

const DeleteFolderDialog = defineAsyncComponent(
  () => import('@/features/library/components/DeleteFolderDialog.vue'),
)

const emit = defineEmits<{
  'apply-template': [folderPaths: string[]]
}>()

const route = useRoute()
const router = useRouter()
const props = withDefaults(
  defineProps<{
    apiPrefix?: string
  }>(),
  { apiPrefix: 'loras' },
)
const apiPrefix = props.apiPrefix || 'loras'
const profile = getModelLibraryProfile(apiPrefix)
const modelApi = createModelApi(apiPrefix)
const storageKeys = pageStorageKeys(apiPrefix)
const folderTreeKey = modelFolderTreeKey(apiPrefix)
const rootLabel = rootLabelText(apiPrefix)
const { filters, update, setFolder, setRecursive } = useLibraryRouteState(apiPrefix)
const sidebar = useSidebarStore()
const ui = useUiStore()

const viewMode = computed(() => sidebar.viewMode)
const selectedFolder = computed(() => filters.value.folder)

const tree = useFolderTree({
  modelApi,
  profile,
  storageKeys,
  folderTreeKey,
  selectedFolder,
  viewMode,
})
const {
  folderQuery,
  expanded,
  showEmptyFolders,
  rootCount,
  flatFolders,
  expandAncestors,
  toggleExpanded,
  collapseAll,
  toggleShowEmptyFolders,
} = tree

const {
  folderInline,
  closeFolderInline,
  openNewFolderInline,
  openRenameFolderInline,
  onInlineFocusin,
  onInlineFocusout,
  onInlineEnter,
  cancelInlineFromKeyboard,
  submitFolderInline,
} = useFolderInlineEdit({
  apiPrefix,
  modelApi,
  folderTreeKey,
  filters,
  update,
  tree,
})

const viewOptionsOpen = ref(false)
const viewOptionItemClass =
  'flex h-8 cursor-pointer items-center gap-2 rounded-[8px] px-[10px] text-left lm-t-menu text-ink outline-none data-[highlighted]:bg-[var(--lm-menu-hover)] data-[highlighted]:text-ink disabled:cursor-default disabled:opacity-40'
const {
  triggerEl: viewOptionsTriggerEl,
  onTriggerKeydown: onViewOptionsTriggerKeydown,
  onTriggerPointerdown: onViewOptionsTriggerPointerdown,
  onCloseAutoFocus: onViewOptionsCloseAutoFocus,
} = useTriggerFocusRestore()

function setRouteRecursiveWithoutPersist(recursive: boolean): void {
  const query = buildLibraryQuery(route.query, { recursive })
  void router.replace({ path: route.path, query, hash: route.hash }).catch(() => {})
}

function setViewMode(mode: 'tree' | 'list'): void {
  if (folderInline.open && !folderInline.busy) closeFolderInline(false)
  sidebar.setViewMode(mode)
  // List view uses a flat (non-recursive) route filter without clobbering the
  // persisted recursive preference; Tree restores that saved preference.
  const target = mode === 'list' ? false : readBooleanPreference(storageKeys.recursive, true)
  if (filters.value.recursive !== target) setRouteRecursiveWithoutPersist(target)
}

onMounted(() => {
  if (viewMode.value === 'list' && filters.value.recursive !== false) setRouteRecursiveWithoutPersist(false)
})

function toggleViewRecursive(): void {
  if (viewMode.value === 'list') return
  void setRecursive(filters.value.recursive === false)
}

type RailRow =
  | ({ kind: 'folder' } & FlatFolder)
  | { kind: 'edit'; depth: number }

/** Folder rows with the inline edit row spliced into its exact creation/rename slot. */
const railRows = computed<RailRow[]>(() => {
  const base: RailRow[] = flatFolders.value.map((item) => ({ kind: 'folder', ...item }))
  if (!folderInline.open) return base
  if (folderInline.mode === 'rename') {
    const idx = base.findIndex((r) => r.kind === 'folder' && r.node.path === folderInline.oldRel)
    const depth = idx >= 0 ? base[idx]!.depth : 0
    const editRow: RailRow = { kind: 'edit', depth }
    if (idx >= 0) base.splice(idx, 1, editRow)
    else base.unshift(editRow)
    return base
  }
  if (!folderInline.parentRel) return [{ kind: 'edit', depth: 0 }, ...base]
  const parentIdx = base.findIndex((r) => r.kind === 'folder' && r.node.path === folderInline.parentRel)
  if (parentIdx < 0) return [{ kind: 'edit', depth: 0 }, ...base]
  const parentRow = base[parentIdx]!
  const depth = viewMode.value === 'list' ? 0 : parentRow.depth + 1
  base.splice(parentIdx + 1, 0, { kind: 'edit', depth })
  return base
})

const {
  folderMenu,
  folderMenuItems,
  onFolderRowContextMenu,
  closeFolderMenu,
  onFolderMenuSelect,
  deleteFolderOpen,
  deleteFolderMounted,
  deleteFolderRel,
  onFolderDeleted,
} = useFolderMenuActions({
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
  onApplyTemplate: (folderPaths) => emit('apply-template', folderPaths),
})

function handleFolderRowContextMenu(event: MouseEvent, rel: string): void {
  viewOptionsOpen.value = false
  onFolderRowContextMenu(event, rel)
}

function handleRootContextMenu(event: MouseEvent): void {
  handleFolderRowContextMenu(event, '')
}

const {
  railRootEl,
  folderScrollEl,
  dropTargetRel,
  dragActive,
  dragPathCount,
  onRailDragEnter,
  onRailDragOver,
  onRailDragLeave,
  onRailDrop,
} = useFolderDragMove({
  apiPrefix,
  modelApi,
  folderTreeKey,
  viewMode,
  flatFolders,
  expanded,
})

function onFolderSelectKeydown(event: KeyboardEvent, row: { node: FolderNode; hasChildren: boolean; isExpanded: boolean }): void {
  if (event.key === 'ArrowRight' && row.hasChildren && !row.isExpanded) {
    event.preventDefault()
    toggleExpanded(row.node.path)
    return
  }
  if (event.key === 'ArrowLeft' && row.hasChildren && row.isExpanded) {
    event.preventDefault()
    toggleExpanded(row.node.path)
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const buttons = Array.from(railRootEl.value?.querySelectorAll<HTMLElement>('[data-folder-select]') || [])
    const idx = buttons.indexOf(event.currentTarget as HTMLElement)
    if (idx < 0) return
    const nextIdx = Math.min(buttons.length - 1, Math.max(0, idx + (event.key === 'ArrowDown' ? 1 : -1)))
    buttons[nextIdx]?.focus()
  }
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

const countLocale = () => (ui.settings.language && ui.settings.language !== 'en' ? ui.settings.language : 'en-US')
const formatCountLocalized = (value: number) => formatCount(value, ui.settings.language === 'en' ? 'en-US' : undefined)
const formatCompactCountLocalized = (value: number) => formatCompactCount(value, countLocale())

</script>

<template>
  <aside
    ref="railRootEl"
    class="folder-rail flex h-full min-h-0 w-[var(--folder-rail-w,232px)] flex-none flex-col border-r border-line bg-rail px-3 pb-4 pt-[18px]"
    :class="{ 'is-card-drag-active': dragActive }"
    :aria-label="t('webui.library.folders', {})"
    data-testid="folder-rail"
    @dragenter="onRailDragEnter"
    @dragover="onRailDragOver"
    @dragleave="onRailDragLeave"
    @drop="onRailDrop"
  >
    <div class="flex flex-none items-center justify-between px-1.5 pb-3">
      <span class="lm-t-label font-medium text-subtle">
        {{ t('sidebar.foldersTitle', {}) }}
      </span>
      <div class="flex items-center gap-1">
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
          :aria-label="t('sidebar.createFolder', {})"
          :title="t('sidebar.createFolder', {})"
          data-testid="folder-new-root"
          @click="openNewFolderInline()"
        >
          <FolderPlus :size="14" :stroke-width="1.7" aria-hidden="true" />
        </button>
        <DropdownMenuRoot v-model:open="viewOptionsOpen">
          <DropdownMenuTrigger as-child>
            <button
              ref="viewOptionsTriggerEl"
              type="button"
              class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink"
              :class="viewOptionsOpen ? 'bg-hover text-ink' : ''"
              :aria-label="t('sidebar.viewOptions', {})"
              :title="t('sidebar.viewOptions', {})"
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
                  {{ t('sidebar.treeView', {}) }}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem
                  value="list"
                  :class="viewOptionItemClass"
                  data-testid="view-mode-list"
                  @select="setViewMode('list')"
                >
                  <Check v-if="viewMode === 'list'" :size="13" :stroke-width="2.2" class="w-3.5 flex-none text-accent" aria-hidden="true" />
                  <span v-else class="w-3.5 flex-none" aria-hidden="true" />
                  {{ t('sidebar.listView', {}) }}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator class="my-1 h-px bg-[var(--lm-menu-sep)]" />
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
                {{ t('sidebar.recursiveOn', {}) }}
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
                {{ t('sidebar.showEmptyFolders', {}) }}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
          :disabled="expanded.size === 0 || viewMode === 'list'"
          :aria-label="t('sidebar.collapseAll', {})"
          :title="t('sidebar.collapseAll', {})"
          @click="collapseAll"
        >
          <ChevronsDownUp :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink"
          :aria-label="sidebar.isNarrow ? t('common.actions.close', {}) : t('sidebar.hideOnThisPage', {})"
          :title="sidebar.isNarrow ? t('common.actions.close', {}) : t('sidebar.hideOnThisPage', {})"
          data-testid="sidebar-hide-toggle"
          @click="sidebar.isNarrow ? sidebar.closeDrawer() : sidebar.setHidden(true)"
        >
          <ChevronLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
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
      @contextmenu="handleRootContextMenu"
      @click="selectFolder('')"
    >
      <House :size="15" :stroke-width="1.7" :class="filters.folder === '' ? 'text-accent' : 'text-subtle'" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate">{{ rootLabel }}</span>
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
        <div class="flex items-center gap-1.5 lm-t-label text-danger">
          <TriangleAlert :size="12" :stroke-width="1.8" aria-hidden="true" />
          {{ t('sidebar.foldersFailed', {}) }}
        </div>
        <button :disabled="folderQuery.isFetching.value"
          type="button"
          class="mt-2 flex items-center gap-1.5 lm-t-label font-medium text-accent hover:text-accent-strong"
          @click="folderQuery.refetch()"
        >
          <RefreshCw :size="11" :stroke-width="1.8" aria-hidden="true" />
          {{ t('common.actions.retry', {}) }}
        </button>
      </div>

      <div v-else-if="railRows.length === 0" class="flex flex-col items-start gap-2.5 px-2 pt-2 lm-t-label leading-relaxed text-subtle">
        <span>{{ t('sidebar.noFolders', {}) }}</span>
        <button
          type="button"
          class="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong px-2.5 lm-t-label font-medium text-accent hover:bg-accent-soft"
          data-testid="folder-empty-new-button"
          @click="openNewFolderInline('')"
        >
          <FolderPlus :size="12" :stroke-width="1.8" aria-hidden="true" />
          {{ t('sidebar.createFolder', {}) }}
        </button>
      </div>

      <div v-else class="flex flex-col gap-px" role="group" :aria-label="t('webui.library.folders', {})" data-testid="folder-tree-list">
        <template v-for="row in railRows" :key="row.kind === 'edit' ? '__folder_inline_edit__' : row.node.path">
          <div
            v-if="row.kind === 'edit'"
            class="flex flex-col rounded-[7px] border border-accent-border bg-accent-soft/40 py-1 pr-1"
            :style="{ paddingLeft: `${Math.min(row.depth, 4) * 13 + 4}px` }"
            data-testid="folder-inline-row"
            @contextmenu.prevent
            @focusin="onInlineFocusin"
            @focusout="onInlineFocusout"
          >
            <div class="flex min-h-[30px] items-center gap-1.5 pr-1">
              <span class="size-5 flex-none" aria-hidden="true" />
              <LoaderCircle v-if="folderInline.busy" :size="14" :stroke-width="1.8" class="flex-none animate-spin text-accent" aria-hidden="true" />
              <component
                v-else
                :is="folderInline.mode === 'new-sub' ? FolderPlus : Pencil"
                :size="14"
                :stroke-width="1.7"
                class="flex-none text-accent"
                aria-hidden="true"
              />
              <input
                v-model="folderInline.value"
                type="text"
                class="h-7 min-w-0 flex-1 rounded-md border bg-ground px-2 lm-t-label text-ink outline-none placeholder:text-subtle disabled:opacity-60"
                :class="folderInline.error ? 'border-danger' : 'border-accent'"
                data-testid="folder-inline-input"
                :aria-label="folderInline.mode === 'rename' ? t('sidebar.renameFolder', {}) : t('sidebar.createFolder', {})"
                :placeholder="t('settings.directoryPicker.newFolderPlaceholder', {})"
                :disabled="folderInline.busy"
                autocomplete="off"
                spellcheck="false"
                @keydown.enter.prevent="onInlineEnter"
                @keydown.escape.stop.prevent="cancelInlineFromKeyboard"
              />
            </div>
            <div class="mt-1 flex items-center justify-end gap-1.5 pr-1">
              <button
                type="button"
                class="inline-flex h-7 shrink-0 items-center rounded-md bg-accent px-2.5 lm-t-label font-semibold text-accent-ink transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
                data-testid="folder-inline-submit"
                :disabled="folderInline.busy"
                @mousedown.prevent
                @click.stop="submitFolderInline()"
              >{{ folderInline.mode === 'rename' ? t('common.actions.save', {}) : t('settings.directoryPicker.create', {}) }}</button>
              <button
                type="button"
                class="grid size-7 shrink-0 place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"
                data-testid="folder-inline-cancel"
                :aria-label="t('common.actions.cancel', {})"
                :title="t('common.actions.cancel', {})"
                :disabled="folderInline.busy"
                @mousedown.prevent
                @click.stop="closeFolderInline(true)"
              >
                <X :size="13" :stroke-width="2" aria-hidden="true" />
              </button>
            </div>
            <div
              v-if="folderInline.mode === 'rename' && folderInline.candidates.length > 1"
              class="mt-1 flex items-center pl-[46px] pr-1"
            >
              <select
                v-model="folderInline.selectedCandidatePath"
                class="h-7 w-full min-w-0 rounded-md border border-line-strong bg-ground px-1.5 lm-t-label font-mono text-ink outline-none focus:border-accent disabled:opacity-60"
                data-testid="folder-inline-root-select"
                :aria-label="t('sidebar.folderRoot.chooseTitle', {})"
                :title="t('sidebar.folderRoot.chooseTitle', {})"
                :disabled="folderInline.busy"
                @keydown.escape.stop.prevent="cancelInlineFromKeyboard"
                @keydown.enter.stop
              >
                <option
                  v-for="c in folderInline.candidates"
                  :key="c.folder_path"
                  :value="c.folder_path"
                  :disabled="Boolean(c.is_symlink)"
                >{{ c.folder_path }}{{ c.is_symlink ? ` (${t('sidebar.folderRoot.symlinkOption', {})})` : '' }}</option>
              </select>
            </div>
            <p
              v-if="folderInline.error"
              class="mt-1 break-words pl-[46px] pr-1 lm-t-label leading-snug text-danger"
              data-testid="folder-inline-error"
            >{{ folderInline.error }}</p>

          </div>

          <div
            v-else
            class="group flex h-[29px] items-center rounded-[7px] pr-1 transition-colors"
            :class="[
              filters.folder === row.node.path ? 'bg-accent-soft' : 'hover:bg-hover',
              dropTargetRel === row.node.path ? 'is-drop-target bg-accent-soft' : '',
            ]"
            :data-folder-rel="row.node.path"
            :data-empty="row.isEmpty ? 'true' : 'false'"
            :data-drop-folder-rel="row.node.path"
            :data-drop-target="dropTargetRel === row.node.path ? 'true' : undefined"
            @mousedown="onFolderRowMouseDown"
            @contextmenu="handleFolderRowContextMenu($event, row.node.path)"
            :style="{ paddingLeft: `${Math.min(row.depth, 4) * 13 + 4}px` }"
          >
            <button
              v-if="row.hasChildren"
              type="button"
              tabindex="-1"
              class="grid size-5 flex-none place-items-center rounded text-subtle transition-colors hover:bg-active hover:text-ink"
              :aria-label="row.isExpanded ? t('webui.folder.collapseAria', { name: row.node.name }) : t('webui.folder.expandAria', { name: row.node.name })"
              @click.stop="toggleExpanded(row.node.path)"
            >
              <component :is="row.isExpanded ? ChevronDown : ChevronRight" :size="12" :stroke-width="2" aria-hidden="true" />
            </button>
            <span v-else class="size-5 flex-none" aria-hidden="true" />
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-2 py-1 text-left lm-t-rail transition-colors"
              :class="filters.folder === row.node.path ? 'font-medium text-ink-strong' : 'text-muted group-hover:text-ink'"
              :title="row.node.path"
              data-folder-select="true"
              :aria-expanded="row.hasChildren ? row.isExpanded : undefined"
              :aria-current="filters.folder === row.node.path ? 'page' : undefined"
              @click="selectFolder(row.node.path)"
              @keydown="onFolderSelectKeydown($event, row)"
            >
              <component
                :is="row.isExpanded && row.hasChildren ? FolderOpen : Folder"
                :size="14"
                :stroke-width="1.6"
                class="folder-icon flex-none"
                :class="[
                  filters.folder === row.node.path ? 'text-accent' : 'text-faint group-hover:text-subtle',
                  row.isEmpty && filters.folder !== row.node.path ? 'opacity-45' : '',
                ]"
                aria-hidden="true"
              />
              <span
                class="folder-name min-w-0 flex-1 truncate"
                :class="row.isEmpty && filters.folder !== row.node.path ? 'opacity-55 italic' : ''"
              >{{ viewMode === 'list' ? row.node.path : row.node.name }}</span>
              <span
                v-if="viewMode !== 'list'"
                class="flex-none pr-1 font-mono lm-t-micro tabular-nums"
                :class="filters.folder === row.node.path ? 'text-accent' : 'text-faint'"
                :title="formatCountTitle(row.node.path, row.node.count, countLocale())"
              >{{ formatCompactCountLocalized(row.node.count) }}</span>
            </button>
          </div>
        </template>
      </div>
    </div>

    <div
      v-if="dragActive"
      class="mt-2 flex flex-none items-center gap-1.5 rounded-lg border border-accent-border bg-surface px-2 py-1.5 lm-t-label font-medium text-accent shadow-sm"
      data-testid="folder-drag-hint"
    >
      <FolderInput :size="13" :stroke-width="1.9" class="flex-none" aria-hidden="true" />
      <span class="min-w-0 flex-1 leading-snug">
        {{ t('webui.folder.dropToMoveHint', { count: dragPathCount }) }}
      </span>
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
    <DeleteFolderDialog
      v-if="deleteFolderMounted"
      :open="deleteFolderOpen"
      :folder-rel="deleteFolderRel"
      @close="deleteFolderOpen = false"
      :api-prefix="apiPrefix"
      @deleted="onFolderDeleted"
    />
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
</style>
