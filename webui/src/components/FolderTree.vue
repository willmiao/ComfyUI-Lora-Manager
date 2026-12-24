<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronDown, ChevronRight, Folder, FolderPlus, LoaderCircle, X } from '@lucide/vue'
import type { FolderNode } from '@/api/types'
import { t } from '@/i18n'

interface NodeRow {
  kind: 'node'
  key: string
  node: FolderNode
  depth: number
  hasChildren: boolean
  isExpanded: boolean
}

interface NewRow {
  kind: 'new'
  key: string
  parent: string
  depth: number
}

type TreeRow = NodeRow | NewRow

const props = withDefaults(
  defineProps<{
    nodes: FolderNode[]
    selectedPath?: string
    expanded?: Set<string>
    disabled?: boolean
    maxHeight?: string
    rootLabel?: string
    showCounts?: boolean
    /** Render without outer border/rounded frame so parent supplies a shared container. */
    bare?: boolean
    rootTestId?: string
    nodeTestId?: string
    expandTestId?: string
    newRowOpen?: boolean
    newRowParent?: string
    newRowValue?: string
    newRowBusy?: boolean
    newRowInputTestId?: string
    newRowCreateTestId?: string
    emptyLabel?: string
  }>(),
  {
    selectedPath: '',
    expanded: () => new Set<string>(),
    disabled: false,
    maxHeight: '240px',
    rootLabel: '',
    bare: false,
    showCounts: false,
    rootTestId: 'folder-tree-root',
    nodeTestId: 'folder-tree-node',
    expandTestId: 'folder-tree-expand',
    newRowOpen: false,
    newRowParent: '',
    newRowValue: '',
    newRowBusy: false,
    newRowInputTestId: 'folder-tree-new-input',
    newRowCreateTestId: 'folder-tree-new-create',
    emptyLabel: '',
  },
)

const emit = defineEmits<{
  'update:expanded': [value: Set<string>]
  select: [path: string]
  'update:newRowValue': [value: string]
  'submit-new-row': []
  'cancel-new-row': []
}>()

const rootEl = ref<HTMLElement | null>(null)

function findNewInput(): HTMLInputElement | null {
  return rootEl.value?.querySelector<HTMLInputElement>('[data-folder-tree-new-input]') || null
}

function cleanRel(value: string): string {
  return (value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function ancestorPaths(relPath: string): string[] {
  const clean = cleanRel(relPath)
  if (!clean) return []
  const parts = clean.split('/').filter(Boolean)
  const result: string[] = []
  for (let i = 1; i < parts.length; i += 1) {
    result.push(parts.slice(0, i).join('/'))
  }
  return result
}

const flatNodeRows = computed<NodeRow[]>(() => {
  const rows: NodeRow[] = []
  const walk = (nodes: FolderNode[], depth: number): void => {
    for (const node of nodes || []) {
      const hasChildren = Boolean(node.children && node.children.length)
      const isExpanded = hasChildren && props.expanded.has(node.path)
      rows.push({ kind: 'node', key: node.path, node, depth, hasChildren, isExpanded })
      if (isExpanded) walk(node.children || [], depth + 1)
    }
  }
  walk(props.nodes, 0)
  return rows
})

const rows = computed<TreeRow[]>(() => {
  const list: TreeRow[] = [...flatNodeRows.value]
  if (!props.newRowOpen) return list
  const parent = cleanRel(props.newRowParent)
  if (!parent) {
    list.unshift({ kind: 'new', key: '__new-root__', parent: '', depth: 0 })
    return list
  }
  // Insert immediately after the target parent row as its first child so parent-child relation is obvious.
  let insertAt = -1
  let parentDepth = 0
  for (let i = 0; i < list.length; i += 1) {
    const row = list[i]!
    if (row.kind !== 'node') continue
    if (row.node.path === parent) {
      parentDepth = row.depth
      insertAt = i + 1
      break
    }
  }
  const entry: NewRow = {
    kind: 'new',
    key: `__new-${parent}`,
    parent,
    depth: insertAt >= 0 ? parentDepth + 1 : 0,
  }
  if (insertAt >= 0) list.splice(insertAt, 0, entry)
  else list.push(entry)
  return list
})

const newRowHintText = computed(() => {
  const clean = cleanRel(props.newRowParent)
  const parentText = clean || props.rootLabel || 'Root folder'
  return t('webui.library.newFolderIn', { parent: parentText }, `New in: ${parentText}`)
})

function toggleExpand(path: string): void {
  if (props.disabled) return
  const next = new Set(props.expanded)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  emit('update:expanded', next)
}

function selectRow(path: string): void {
  if (props.disabled) return
  emit('select', path)
}

/** Expand ancestors of `path` and scroll the matching row (or inline row) into view. */
function reveal(path: string): void {
  const clean = cleanRel(path)
  const prefixes = ancestorPaths(clean)
  if (prefixes.length) {
    const next = new Set(props.expanded)
    let changed = false
    for (const p of prefixes) {
      if (!next.has(p)) {
        next.add(p)
        changed = true
      }
    }
    if (changed) emit('update:expanded', next)
  }
  void nextTick(() => {
    const scope = rootEl.value
    if (!scope) return
    if (clean && props.newRowOpen && cleanRel(props.newRowParent) === clean) {
      findNewInput()?.scrollIntoView?.({ block: 'nearest' })
      return
    }
    const buttons = Array.from(scope.querySelectorAll<HTMLElement>('[data-path]'))
    const target = buttons.find((el) => el.dataset.path === clean)
    target?.scrollIntoView?.({ block: 'nearest' })
  })
}

defineExpose({ reveal })

watch(
  () => props.selectedPath,
  (path) => {
    const prefixes = ancestorPaths(path)
    if (!prefixes.length) return
    const next = new Set(props.expanded)
    let changed = false
    for (const p of prefixes) {
      if (!next.has(p)) {
        next.add(p)
        changed = true
      }
    }
    if (changed) emit('update:expanded', next)
  },
)

watch(
  () => props.newRowOpen,
  (open) => {
    if (!open) return
    const parent = cleanRel(props.newRowParent)
    if (parent) {
      const prefixes = [...ancestorPaths(parent), parent]
      const next = new Set(props.expanded)
      let changed = false
      for (const p of prefixes) {
        if (!next.has(p)) {
          next.add(p)
          changed = true
        }
      }
      if (changed) emit('update:expanded', next)
    }
    void nextTick(() => findNewInput()?.focus())
  },
)
</script>

<template>
  <div
    ref="rootEl"
    class="overflow-y-auto"
    :class="[
      bare ? 'bg-surface px-1 pb-1 pt-0.5' : 'rounded-xl border border-line bg-surface-2 p-1.5',
      { 'opacity-60': disabled },
    ]"
    :style="{ maxHeight }"
    data-testid="shared-folder-tree"
  >
    <button
      v-if="rootLabel"
      type="button"
      class="sticky top-0 z-10 flex h-[29px] w-full items-center gap-2 rounded-lg px-2 text-left font-sans lm-t-xs transition-colors disabled:pointer-events-none"
      :class="selectedPath === '' ? 'bg-accent-soft text-accent ring-1 ring-accent-border' : bare ? 'bg-surface text-ink-soft hover:bg-hover' : 'bg-surface-2 text-ink-soft hover:bg-hover'"
      :disabled="disabled"
      :aria-pressed="selectedPath === '' ? 'true' : 'false'"
      :data-testid="rootTestId"
      data-path=""
      data-rel=""
      @click="selectRow('')"
    >
      <Folder :size="13" class="shrink-0" aria-hidden="true" />
      <span class="truncate">{{ rootLabel }}</span>
    </button>

    <template v-for="entry in rows" :key="entry.key">
      <div
        v-if="entry.kind === 'node'"
        class="flex h-[29px] items-center gap-1"
        :style="{ paddingLeft: `${entry.depth * 16 + 4}px` }"
      >
        <button
          v-if="entry.hasChildren"
          type="button"
          class="grid size-5 shrink-0 place-items-center rounded text-muted transition-colors hover:bg-hover hover:text-ink disabled:opacity-40"
          :disabled="disabled"
          :aria-label="entry.isExpanded ? t('webui.library.moveCollapseFolder', {}, 'Collapse folder') : t('webui.library.moveExpandFolder', {}, 'Expand folder')"
          :aria-expanded="entry.isExpanded ? 'true' : 'false'"
          :data-testid="expandTestId"
          :data-path="entry.node.path"
          @click.stop="toggleExpand(entry.node.path)"
        >
          <ChevronDown v-if="entry.isExpanded" :size="13" aria-hidden="true" />
          <ChevronRight v-else :size="13" aria-hidden="true" />
        </button>
        <span v-else class="size-5 shrink-0" aria-hidden="true" />

        <button
          type="button"
          class="flex h-[29px] min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left font-sans lm-t-xs transition-colors disabled:pointer-events-none"
          :class="selectedPath === entry.node.path ? 'bg-accent-soft text-accent ring-1 ring-accent-border' : 'text-ink-soft hover:bg-hover'"
          :disabled="disabled"
          :title="entry.node.path"
          :aria-pressed="selectedPath === entry.node.path ? 'true' : 'false'"
          :data-testid="nodeTestId"
          :data-path="entry.node.path"
          :data-rel="entry.node.path"
          @click="selectRow(entry.node.path)"
        >
          <Folder :size="13" class="shrink-0" aria-hidden="true" />
          <span class="truncate">{{ entry.node.name }}</span>
          <span v-if="showCounts && entry.node.count > 0" class="ml-auto shrink-0 font-mono text-[10px] text-muted">{{ entry.node.count }}</span>
        </button>
      </div>

      <div
        v-else
        class="flex flex-col gap-1 py-1.5 pr-1"
        :style="{ paddingLeft: `${entry.depth * 16 + 36}px` }"
        data-testid="folder-tree-new-row"
      >
        <span class="truncate lm-t-micro leading-none text-muted" data-testid="folder-tree-new-hint" :title="newRowHintText">{{ newRowHintText }}</span>
        <div class="flex h-7 items-center gap-2">
          <FolderPlus :size="14" class="shrink-0 text-accent" aria-hidden="true" />
          <input
            :value="newRowValue"
            data-folder-tree-new-input
            type="text"
            class="h-7 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 font-sans lm-t-label text-ink focus:border-accent-border focus:outline-none disabled:opacity-60"
            :placeholder="t('settings.directoryPicker.newFolderPlaceholder', {}, 'Folder name')"
            :disabled="disabled || newRowBusy"
            :data-testid="newRowInputTestId"
            @input="emit('update:newRowValue', ($event.target as HTMLInputElement).value)"
            @keydown.enter.prevent="emit('submit-new-row')"
            @keydown.esc.stop.prevent="emit('cancel-new-row')"
          >
          <button
            type="button"
            class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-accent px-2.5 font-sans lm-t-label font-semibold text-accent-ink disabled:opacity-45"
            :disabled="disabled || newRowBusy"
            :data-testid="newRowCreateTestId"
            @click="emit('submit-new-row')"
          >
            <LoaderCircle v-if="newRowBusy" :size="12" class="animate-spin" aria-hidden="true" />
            {{ t('settings.directoryPicker.create', {}, 'Create') }}
          </button>
          <button
            type="button"
            class="grid size-6 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.cancel', {}, 'Cancel')"
            data-testid="folder-tree-new-cancel"
            @click="emit('cancel-new-row')"
          >
            <X :size="13" aria-hidden="true" />
          </button>
        </div>
      </div>
    </template>

    <p v-if="!flatNodeRows.length && !newRowOpen" class="px-2 py-2 lm-t-meta text-muted">
      {{ emptyLabel || t('webui.library.moveNoSubfolders', {}, 'No subfolders yet') }}
    </p>
  </div>
</template>
