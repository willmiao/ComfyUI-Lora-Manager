<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ChevronRight, Folder, FolderPlus, LoaderCircle, X } from '@lucide/vue'
import type { FolderNode } from '@/api/types'
import { resolveFolderOnDisk, type ResolveFolderCandidate } from '@/api/lora'
import { t } from '@/i18n'

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(',')

const INVALID_FOLDER_CHARS = /[\\/:*?"<>|]/

interface FlatFolder {
  node: FolderNode
  depth: number
  hasChildren: boolean
  isExpanded: boolean
}

const props = withDefaults(
  defineProps<{
    open: boolean
    count?: number
    busy?: boolean
    roots?: string[]
    tree?: FolderNode[]
    defaultRoot?: string
    useDefaultPathInitial?: boolean
    createBusy?: boolean
    createError?: string
  }>(),
  {
    count: 1,
    busy: false,
    roots: () => [],
    tree: () => [],
    defaultRoot: '',
    useDefaultPathInitial: false,
    createBusy: false,
    createError: '',
  },
)

const emit = defineEmits<{
  move: [payload: { targetPath: string; useDefaultPaths: boolean }]
  'create-folder': [absFolderPath: string]
  close: []

}>()

const dialogEl = ref<HTMLElement | null>(null)
const rootSelectEl = ref<HTMLSelectElement | null>(null)
const newFolderInputEl = ref<HTMLInputElement | null>(null)
const pendingNewRel = ref('')

const selectedRoot = ref('')
const selectedRel = ref('')
const resolvedAbsTarget = ref('')
const resolvedRel = ref('')
const resolvingTarget = ref(false)
let resolveSeq = 0
let internalRootChange: string | null = null
const useDefaultPath = ref(false)
const expanded = ref<Set<string>>(new Set())
const showNewFolder = ref(false)
const newFolderDraft = ref('')
const newFolderError = ref('')

const cleanBase = computed(() => normalizeSlashes(selectedRoot.value).replace(/\/+$/, ''))
const cleanRel = computed(() => normalizeSlashes(selectedRel.value).replace(/^\/+|\/+$/g, ''))
const targetPath = computed(() => {
  const base = cleanBase.value
  if (!base) return ''
  if (useDefaultPath.value) return base
  const rel = cleanRel.value
  if (!rel) return base
  if (resolvedRel.value === rel && resolvedAbsTarget.value) return resolvedAbsTarget.value
  return `${base}/${rel}`
})
const destPathSegments = computed(() => (targetPath.value || '—').split('/'))

const flatFolders = computed<FlatFolder[]>(() => {
  const result: FlatFolder[] = []
  const walk = (nodes: FolderNode[], depth: number): void => {
    for (const node of nodes) {
      const hasChildren = Boolean(node.children && node.children.length)
      const isExpanded = hasChildren && expanded.value.has(node.path)
      result.push({ node, depth, hasChildren, isExpanded })
      if (isExpanded) walk(node.children, depth + 1)
    }
  }
  walk(props.tree, 0)
  return result
})

const titleText = computed(() =>
  props.count > 1
    ? t('webui.library.moveTitleMany', { count: props.count }, `Move ${props.count} LoRAs to folder`)
    : t('loras.contextMenu.moveToFolder', {}, 'Move to folder'),
)

watch(
  [() => props.roots, () => props.defaultRoot, () => props.tree],
  ([roots, defaultRoot, tree]) => {
    if (!props.open) return
    if (!selectedRoot.value || !roots.includes(selectedRoot.value)) {
      selectedRoot.value = defaultRoot && roots.includes(defaultRoot) ? defaultRoot : roots[0] || ''
    }
    if (tree.length) {
      const next = new Set(expanded.value)
      for (const node of tree) next.add(node.path)
      expanded.value = next
    }
  },
)

watch(
  () => props.open,
  (open, wasOpen) => {
    if (!open || wasOpen) return
    selectedRoot.value =
      props.defaultRoot && props.roots.includes(props.defaultRoot)
        ? props.defaultRoot
        : props.roots[0] || ''
    selectedRel.value = ''
    resetResolution()
    useDefaultPath.value = props.useDefaultPathInitial
    expanded.value = new Set(props.tree.map((node) => node.path))
    showNewFolder.value = false
    newFolderDraft.value = ''
    newFolderError.value = ''
    void nextTick(() => {
      if (!props.open) return
      if (rootSelectEl.value && !useDefaultPath.value) rootSelectEl.value.focus()
      else dialogEl.value?.focus()
    })
  },
  { immediate: true },
)

watch(useDefaultPath, (enabled) => {
  if (enabled) {
    resetResolution()
  } else if (cleanRel.value) {
    void resolveSelectedFolder()
  }
})

watch(selectedRoot, (root) => {
  if (internalRootChange !== null) {
    const isInternal = root === internalRootChange
    internalRootChange = null
    if (isInternal) return
  }
  if (props.open && cleanRel.value && !useDefaultPath.value) void resolveSelectedFolder()
})

function normalizeSlashes(path: string): string {
  return path.replace(/\\/g, '/')
}

function stripTrailingSlashes(path: string): string {
  return path.replace(/\/+$/, '')
}

function resetResolution(): void {
  resolveSeq += 1
  resolvedAbsTarget.value = ''
  resolvedRel.value = ''
  resolvingTarget.value = false
}

function candidateUnderRoot(candidate: ResolveFolderCandidate, root: string): boolean {
  const cleanRoot = stripTrailingSlashes(normalizeSlashes(root))
  if (!cleanRoot) return false
  const candidateRoot = candidate.root ? stripTrailingSlashes(normalizeSlashes(candidate.root)) : ''
  if (candidateRoot && candidateRoot === cleanRoot) return true
  const folderPath = stripTrailingSlashes(normalizeSlashes(candidate.folder_path || ''))
  return folderPath === cleanRoot || folderPath.startsWith(`${cleanRoot}/`)
}

function rootForCandidate(candidate: ResolveFolderCandidate, rel: string): string {
  if (candidate.root) return stripTrailingSlashes(normalizeSlashes(candidate.root))
  const folderPath = stripTrailingSlashes(normalizeSlashes(candidate.folder_path || ''))
  const suffix = `/${rel}`
  return folderPath.endsWith(suffix) ? folderPath.slice(0, -suffix.length) : ''
}

async function resolveSelectedFolder(): Promise<void> {
  const rel = cleanRel.value
  if (!props.open || !rel || useDefaultPath.value || !selectedRoot.value) {
    resetResolution()
    return
  }
  const seq = ++resolveSeq
  resolvedAbsTarget.value = ''
  resolvedRel.value = ''
  resolvingTarget.value = true
  try {
    const response = await resolveFolderOnDisk(rel)
    if (seq !== resolveSeq || !props.open || cleanRel.value !== rel || useDefaultPath.value) return
    const candidates = (Array.isArray(response?.candidates) ? response.candidates : []).filter(
      (candidate): candidate is ResolveFolderCandidate =>
        Boolean(candidate && candidate.is_symlink !== true && candidate.folder_path),
    )
    const underCurrentRoot = candidates.find((candidate) => candidateUnderRoot(candidate, selectedRoot.value))
    const chosen = underCurrentRoot || candidates[0]
    if (!chosen) return
    resolvedAbsTarget.value = stripTrailingSlashes(normalizeSlashes(chosen.folder_path))
    resolvedRel.value = rel
    if (!underCurrentRoot) {
      const nextRoot = rootForCandidate(chosen, rel)
      if (nextRoot && nextRoot !== selectedRoot.value) {
        internalRootChange = nextRoot
        selectedRoot.value = nextRoot
      }
    }
  } catch {
    // Keep the <selectedRoot>/<rel> fallback when resolution fails.
  } finally {
    if (seq === resolveSeq) resolvingTarget.value = false
  }
}

function toggleExpand(path: string): void {
  const next = new Set(expanded.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  expanded.value = next
}

function selectFolder(path: string): void {
  if (props.busy || useDefaultPath.value) return
  selectedRel.value = path
  void resolveSelectedFolder()
}

function toggleNewFolder(): void {
  if (props.busy || useDefaultPath.value || !selectedRoot.value) return
  showNewFolder.value = !showNewFolder.value
  newFolderError.value = ''
  if (showNewFolder.value) {
    void nextTick(() => newFolderInputEl.value?.focus())
  } else {
    newFolderDraft.value = ''
  }
}

function onCreateFolder(): void {
  if (props.busy || props.createBusy || useDefaultPath.value) return
  const name = newFolderDraft.value.trim()
  if (!name) {
    newFolderError.value = t('settings.directoryPicker.nameRequired', {}, 'Enter a folder name')
    return
  }
  if (INVALID_FOLDER_CHARS.test(name) || name === '.' || name === '..') {
    newFolderError.value = t(
      'webui.library.moveFolderNameInvalid',
      {},
      'Folder name cannot contain \\ / : * ? " < > |',
    )
    return
  }
  const base = cleanBase.value
  const parentRel = cleanRel.value ? `/${cleanRel.value}` : ''
  const absFolderPath = `${base}${parentRel}/${name}`
  newFolderError.value = ''
  pendingNewRel.value = cleanRel.value ? `${cleanRel.value}/${name}` : name
  emit('create-folder', absFolderPath)
}

watch(
  () => [props.createBusy, props.createError] as const,
  ([busy, err]) => {
    if (busy || !pendingNewRel.value) return
    if (err) {
      newFolderError.value = err
      return
    }
    resolvedAbsTarget.value = ''
    resolvedRel.value = ''
    selectedRel.value = pendingNewRel.value
    pendingNewRel.value = ''
    showNewFolder.value = false
    newFolderDraft.value = ''
    newFolderError.value = ''
  },
)

function onCancel(): void {
  if (props.busy) return
  emit('close')
}

let lastOverlayPointerDownAt = 0

function onOverlayPointerDown(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  lastOverlayPointerDownAt = Date.now()
  onCancel()
}

function onOverlayClick(event: MouseEvent): void {
  if (event.target !== event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  if (Date.now() - lastOverlayPointerDownAt < 400) return
  onCancel()
}

function onSubmit(): void {
  if (props.busy || resolvingTarget.value || !targetPath.value) return
  emit('move', {
    targetPath: targetPath.value,
    useDefaultPaths: useDefaultPath.value,
  })
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (!props.busy) emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const root = dialogEl.value
  if (!root) return
  const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !(el as HTMLButtonElement | HTMLInputElement | HTMLSelectElement).disabled,
  )
  if (!focusables.length) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const current = focusables.indexOf(document.activeElement as HTMLElement)
  const delta = event.shiftKey ? -1 : 1
  const next =
    current < 0
      ? event.shiftKey
        ? focusables.length - 1
        : 0
      : (current + delta + focusables.length) % focusables.length
  focusables[next]?.focus()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
})

onBeforeUnmount(() => {
  resolveSeq += 1
  window.removeEventListener('keydown', onKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[90] flex items-center justify-center bg-[var(--lm-overlay)] p-3 backdrop-blur-[3px]"
      data-testid="move-model-overlay"
      @pointerdown="onOverlayPointerDown"
      @click="onOverlayClick"
    >
      <div
        ref="dialogEl"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-model-title"
        :aria-busy="busy ? 'true' : undefined"
        class="w-[min(500px,calc(100vw-24px))] max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl border border-line-strong bg-surface p-5 shadow-[var(--lm-shadow)] focus:outline-none"
        data-testid="move-model-dialog"
        @pointerdown.stop
        @click.stop
      >
        <div class="flex items-center justify-between gap-3">
          <h2 id="move-model-title" class="lm-t-h2 font-semibold text-ink-strong">{{ titleText }}</h2>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :aria-label="t('common.actions.close', {}, 'Close')"
            :disabled="busy"
            data-testid="move-close"
            @click="onCancel"
          >
            <X :size="15" aria-hidden="true" />
          </button>
        </div>

        <div class="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5">
          <div>
            <p class="lm-t-xs font-medium text-ink-strong">
              {{ t('modals.download.useDefaultPath', {}, 'Use default path') }}
            </p>
            <p class="lm-t-xs text-muted">
              {{ t('webui.library.moveUseDefaultPathHint', {}, 'Move into the folder template under the selected root') }}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            :aria-checked="useDefaultPath ? 'true' : 'false'"
            :disabled="busy"
            class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-45"
            :class="useDefaultPath ? 'bg-accent' : 'bg-line-strong'"
            data-testid="move-use-default"
            @click="useDefaultPath = !useDefaultPath"
          >
            <span
              class="size-4 rounded-full bg-white shadow transition-transform"
              :class="useDefaultPath ? 'translate-x-[18px]' : 'translate-x-[2px]'"
            />
          </button>
        </div>

        <div class="mt-4">
          <label for="move-root-select-el" class="mb-1.5 block lm-t-meta font-medium text-muted">
            {{ t('webui.library.moveRootLabel', {}, 'Root folder') }}
          </label>
          <select
            id="move-root-select-el"
            ref="rootSelectEl"
            v-model="selectedRoot"
            class="h-9 w-full rounded-lg border border-line-strong bg-surface-2 px-2.5 lm-t-xs text-ink disabled:opacity-50"
            :disabled="busy"
            data-testid="move-root-select"
          >
            <option v-for="root in roots" :key="root" :value="root">{{ root }}</option>
          </select>
        </div>

        <div class="mt-3">
          <div class="mb-1.5 flex items-center justify-between">
            <span class="lm-t-meta font-medium text-muted">
              {{ t('webui.library.moveFolderLabel', {}, 'Destination subfolder') }}
            </span>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-md border border-line-strong px-2 py-0.5 lm-t-meta text-ink-soft transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-45"
              :disabled="useDefaultPath || busy || !selectedRoot"
              data-testid="move-new-folder-toggle"
              @click="toggleNewFolder"
            >
              <FolderPlus :size="12" aria-hidden="true" />
              {{ t('sidebar.createFolder', {}, 'New folder') }}
            </button>
          </div>

          <div
            class="max-h-[240px] overflow-y-auto rounded-xl border border-line bg-surface-2 p-1.5"
            :class="{ 'opacity-50': useDefaultPath }"
            data-testid="move-folder-tree"
          >
            <button
              type="button"
              class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left lm-t-xs transition-colors disabled:pointer-events-none"
              :class="selectedRel === '' ? 'bg-accent-soft text-accent ring-1 ring-accent-border' : 'text-ink-soft hover:bg-hover'"
              :disabled="useDefaultPath || busy"
              data-testid="move-tree-root"
              @click="selectFolder('')"
            >
              <Folder :size="13" aria-hidden="true" />
              <span>{{ t('webui.library.moveTreeRoot', {}, 'Root (no subfolder)') }}</span>
            </button>

            <div
              v-for="entry in flatFolders"
              :key="entry.node.path"
              class="mt-0.5 flex items-center gap-1"
              :style="{ paddingLeft: `${entry.depth * 16 + 4}px` }"
            >
              <button
                v-if="entry.hasChildren"
                type="button"
                class="grid size-5 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-ink disabled:opacity-40"
                :disabled="useDefaultPath || busy"
                :aria-label="entry.isExpanded ? t('webui.library.moveCollapseFolder', {}, 'Collapse folder') : t('webui.library.moveExpandFolder', {}, 'Expand folder')"
                :aria-expanded="entry.isExpanded ? 'true' : 'false'"
                data-testid="move-tree-expand"
                :data-path="entry.node.path"
                @click.stop="toggleExpand(entry.node.path)"
              >
                <ChevronDown v-if="entry.isExpanded" :size="13" aria-hidden="true" />
                <ChevronRight v-else :size="13" aria-hidden="true" />
              </button>
              <span v-else class="size-5 shrink-0" aria-hidden="true" />

              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left lm-t-xs transition-colors disabled:pointer-events-none"
                :class="selectedRel === entry.node.path
                  ? 'bg-accent-soft text-accent ring-1 ring-accent-border'
                  : 'text-ink-soft hover:bg-hover'"
                :disabled="useDefaultPath || busy"
                :aria-pressed="selectedRel === entry.node.path ? 'true' : 'false'"
                data-testid="move-tree-node"
                :data-path="entry.node.path"
                @click="selectFolder(entry.node.path)"
              >
                <Folder :size="13" class="shrink-0" aria-hidden="true" />
                <span class="truncate">{{ entry.node.name }}</span>
                <span v-if="entry.node.count > 0" class="ml-auto shrink-0 font-mono text-[10px] text-muted">{{ entry.node.count }}</span>
              </button>
            </div>

            <p v-if="!tree.length" class="px-2 py-2 lm-t-meta text-muted">
              {{ t('webui.library.moveNoSubfolders', {}, 'No subfolders yet') }}
            </p>
          </div>

          <div v-if="showNewFolder" class="mt-2 rounded-lg border border-line bg-surface-2 p-2.5">
            <div class="flex items-center gap-2">
              <input
                ref="newFolderInputEl"
                v-model="newFolderDraft"
                type="text"
                class="h-8 min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 font-mono lm-t-sm text-ink focus:border-accent-border focus:outline-none"
                :placeholder="t('settings.directoryPicker.newFolderPlaceholder', {}, 'Folder name')"
                :disabled="busy || createBusy"
                data-testid="move-new-folder-input"
                @keydown.enter.prevent="onCreateFolder"
              >
              <button
                type="button"
                class="inline-flex h-9 items-center gap-1 rounded-md bg-accent px-3 lm-t-xs font-semibold text-accent-ink disabled:opacity-45"
                :disabled="busy || createBusy"
                data-testid="move-new-folder-create"
                @click="onCreateFolder"
              >
                <LoaderCircle v-if="createBusy" :size="12" class="animate-spin" aria-hidden="true" />
                {{ t('settings.directoryPicker.create', {}, 'Create') }}
              </button>
            </div>
            <p
              v-if="newFolderError"
              role="alert"
              class="mt-1.5 lm-t-meta text-danger"
              data-testid="move-new-folder-error"
            >
              {{ newFolderError }}
            </p>
          </div>
        </div>

        <div class="mt-4 rounded-lg bg-surface-2 px-3 py-2">
          <span class="mb-0.5 block lm-t-xs text-muted">{{ t('webui.library.moveTarget', {}, 'Destination') }}</span>
          <code class="block break-words font-mono lm-t-xs leading-relaxed text-ink-soft" data-testid="move-target-preview"><template v-for="(seg, i) in destPathSegments" :key="i"><span v-if="i > 0">/<wbr></span>{{ seg }}</template></code>
        </div>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            class="inline-flex h-[34px] items-center rounded-lg border border-line-strong px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy"
            data-testid="move-cancel"
            @click="onCancel"
          >
            {{ t('common.actions.cancel', {}, 'Cancel') }}
          </button>
          <button
            type="button"
            class="inline-flex h-[34px] items-center gap-1.5 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy || resolvingTarget || !targetPath"
            data-testid="move-submit"
            @click="onSubmit"
          >
            <LoaderCircle v-if="busy || resolvingTarget" :size="13" class="animate-spin" aria-hidden="true" />
            {{ count > 1 ? t('webui.library.moveSubmitMany', { count }, `Move ${count} items`) : t('common.actions.move', {}, 'Move') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
