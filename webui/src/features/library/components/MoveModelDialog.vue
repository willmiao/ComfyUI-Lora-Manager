<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FolderPlus, LoaderCircle, X } from '@lucide/vue'
import type { FolderNode } from '@/api/types'
import { type ResolveFolderCandidate } from '@/api/lora'
import { createModelApi } from '@/api/modelApi'
import { t } from '@/i18n'
import { readStorage, writeStorage } from '@/runtime/theme'
import FolderTree from '@/components/FolderTree.vue'
import { libraryPluralNoun } from '../libraryNounCopy'

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(',')

const INVALID_FOLDER_CHARS = /[\\/:*?"<>|]/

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
    apiPrefix?: string
    itemLabel?: string
  }>(),
  {
    apiPrefix: 'loras',
    itemLabel: '',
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

const modelApi = createModelApi(props.apiPrefix)
const dialogEl = ref<HTMLElement | null>(null)
const rootSelectEl = ref<HTMLSelectElement | null>(null)
const folderTreeRef = ref<InstanceType<typeof FolderTree> | null>(null)
const pendingNewRel = ref('')

const selectedRoot = ref('')
const selectedRel = ref('')
const resolvedAbsTarget = ref('')
const resolvedRel = ref('')
const resolvingTarget = ref(false)
let resolveSeq = 0
let internalRootChange: string | null = null
const useDefaultPath = ref(false)
const USE_DEFAULT_PATH_KEY_PREFIX = 'use_default_path_'

/** Read the classic UI preference (`lora_manager_use_default_path_<pageType>`). */
function readStoredUseDefaultPath(prefix: string): boolean | null {
  const raw = readStorage(`${USE_DEFAULT_PATH_KEY_PREFIX}${prefix}`)
  if (raw === null) return null
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1') return true
  if (normalized === 'false' || normalized === '0') return false
  return null
}
const expanded = ref<Set<string>>(new Set())
const showNewFolder = ref(false)
const newFolderDraft = ref('')
const newFolderError = ref('')

const cleanBase = computed(() => normalizeSlashes(selectedRoot.value).replace(/\/+$/, ''))
const selectedRootName = computed(() => {
  const clean = cleanBase.value
  return clean.split('/').pop() || clean
})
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

const typeLabel = computed(() => props.itemLabel || libraryPluralNoun(props.apiPrefix))
const titleText = computed(() => {
  return props.count > 1
    ? t('webui.library.moveTitleManyItems', { count: props.count, type: typeLabel.value })
    : t('loras.contextMenu.moveToFolder', {})
})

watch(
  [() => props.roots, () => props.defaultRoot, () => props.tree],
  ([roots, defaultRoot]) => {
    if (!props.open) return
    if (!selectedRoot.value || !roots.includes(selectedRoot.value)) {
      selectedRoot.value = defaultRoot && roots.includes(defaultRoot) ? defaultRoot : roots[0] || ''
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
    const storedUseDefaultPath =
      props.apiPrefix === 'recipes' ? null : readStoredUseDefaultPath(props.apiPrefix)
    useDefaultPath.value =
      props.apiPrefix === 'recipes' ? false : (storedUseDefaultPath ?? props.useDefaultPathInitial)
    expanded.value = new Set()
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

function toggleUseDefaultPath(): void {
  if (props.busy) return
  const next = !useDefaultPath.value
  useDefaultPath.value = next
  if (props.apiPrefix !== 'recipes') {
    writeStorage(`${USE_DEFAULT_PATH_KEY_PREFIX}${props.apiPrefix}`, String(next))
  }
}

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
    const response = await modelApi.resolveFolder(rel)
    if (seq !== resolveSeq || !props.open || cleanRel.value !== rel || useDefaultPath.value) return
    const candidates = (Array.isArray(response?.candidates) ? response.candidates : []).filter(
      (candidate): candidate is ResolveFolderCandidate =>
        Boolean(candidate && candidate.is_symlink !== true && candidate.folder_path),
    )
    const underCurrentRoot = candidates.find((candidate) => candidateUnderRoot(candidate, selectedRoot.value))
    if (!underCurrentRoot && props.roots.length === 1) return
    const chosen = underCurrentRoot || candidates[0]
    if (!chosen) return
    resolvedAbsTarget.value = stripTrailingSlashes(normalizeSlashes(chosen.folder_path))
    resolvedRel.value = rel
    if (!underCurrentRoot) {
      const nextRoot = rootForCandidate(chosen, rel)
      if (nextRoot && nextRoot !== selectedRoot.value && props.roots.includes(nextRoot)) {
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

function selectFolder(path: string): void {
  if (props.busy || useDefaultPath.value) return
  selectedRel.value = path
  void resolveSelectedFolder()
}

function closeNewFolder(): void {
  showNewFolder.value = false
  newFolderDraft.value = ''
  newFolderError.value = ''
}

function toggleNewFolder(): void {
  if (props.busy || useDefaultPath.value || !selectedRoot.value) return
  if (showNewFolder.value) closeNewFolder()
  else {
    newFolderError.value = ''
    showNewFolder.value = true
  }
}

function onCreateFolder(): void {
  if (props.busy || props.createBusy || useDefaultPath.value) return
  const name = newFolderDraft.value.trim()
  if (!name) {
    newFolderError.value = t('settings.directoryPicker.nameRequired', {})
    return
  }
  if (INVALID_FOLDER_CHARS.test(name) || name === '.' || name === '..') {
    newFolderError.value = t('webui.library.moveFolderNameInvalid', {})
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
  async ([busy, err]) => {
    if (busy || !pendingNewRel.value) return
    if (err) {
      newFolderError.value = err
      return
    }
    const createdRel = pendingNewRel.value
    resolvedAbsTarget.value = ''
    resolvedRel.value = ''
    selectedRel.value = createdRel
    pendingNewRel.value = ''
    showNewFolder.value = false
    newFolderDraft.value = ''
    newFolderError.value = ''
    await nextTick()
    folderTreeRef.value?.reveal(createdRel)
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
            :aria-label="t('common.actions.close', {})"
            :disabled="busy"
            data-testid="move-close"
            @click="onCancel"
          >
            <X :size="16" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>

        <div v-if="apiPrefix !== 'recipes'" class="mt-4 flex items-center justify-between gap-3 py-0.5">
          <span class="lm-t-label font-medium text-ink-soft">
            {{ t('modals.download.useDefaultPath', {}) }}
          </span>
          <button
            type="button"
            role="switch"
            :aria-checked="useDefaultPath ? 'true' : 'false'"
            :aria-label="t('modals.download.useDefaultPath', {})"
            :disabled="busy"
            class="relative h-[17px] w-[30px] flex-none rounded-full transition-colors disabled:opacity-45"
            :class="useDefaultPath ? 'bg-accent' : 'border border-line-strong bg-surface-3'"
            data-testid="move-use-default"
            @click="toggleUseDefaultPath"
          >
            <span
              class="absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform"
              :class="useDefaultPath ? 'translate-x-[13px]' : 'translate-x-0'"
            />
          </button>
        </div>

        <div class="mt-4">
          <label for="move-root-select-el" class="mb-1.5 block lm-t-label font-medium text-ink-soft">
            {{ t('webui.library.moveRootLabel', {}) }}
          </label>
          <select
            id="move-root-select-el"
            ref="rootSelectEl"
            v-model="selectedRoot"
            class="h-9 w-full rounded-lg border border-line-strong bg-surface-2 px-2.5 lm-t-label text-ink disabled:opacity-50"
            :disabled="busy"
            data-testid="move-root-select"
          >
            <option v-for="root in roots" :key="root" :value="root">{{ root }}</option>
          </select>
        </div>

        <div class="mt-3">
          <div class="mb-1.5 flex items-center justify-between">
            <span class="lm-t-label font-medium text-ink-soft">
              {{ t('webui.library.moveFolderLabel', {}) }}
            </span>
            <button
              type="button"
              class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
              :aria-label="t('sidebar.createFolder', {})"
              :title="t('sidebar.createFolder', {})"
              :disabled="useDefaultPath || busy || !selectedRoot"
              data-testid="move-new-folder-toggle"
              @click="toggleNewFolder"
            >
              <FolderPlus :size="14" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>

          <div data-testid="move-folder-tree" :class="{ 'opacity-50': useDefaultPath }">
            <FolderTree
              ref="folderTreeRef"
              :nodes="tree"
              :selected-path="selectedRel"
              :expanded="expanded"
              :disabled="useDefaultPath || busy"
              :root-label="selectedRootName"
              root-test-id="move-tree-root"
              node-test-id="move-tree-node"
              expand-test-id="move-tree-expand"
              show-counts
              :new-row-open="showNewFolder"
              :new-row-parent="cleanRel"
              :new-row-value="newFolderDraft"
              :new-row-busy="createBusy"
              new-row-input-test-id="move-new-folder-input"
              new-row-create-test-id="move-new-folder-create"
              :empty-label="t('webui.library.moveNoSubfolders', {})"
              @update:expanded="expanded = $event"
              @select="selectFolder"
              @update:new-row-value="newFolderDraft = $event"
              @submit-new-row="onCreateFolder"
              @cancel-new-row="closeNewFolder"
            />
          </div>
          <p
            v-if="newFolderError"
            role="alert"
            class="mt-1.5 lm-t-label text-danger"
            data-testid="move-new-folder-error"
          >
            {{ newFolderError }}
          </p>
        </div>

        <div class="mt-4 rounded-lg border border-line bg-surface px-3 py-2.5">
          <span class="mb-0.5 block lm-t-label text-ink-soft">{{ t('webui.library.moveTarget', {}) }}</span>
          <code class="block break-words font-mono lm-t-label leading-relaxed text-ink-soft" data-testid="move-target-preview"><template v-for="(seg, i) in destPathSegments" :key="i"><span v-if="i > 0">/<wbr></span>{{ seg }}</template></code>
        </div>

        <div class="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            class="inline-flex h-[34px] items-center rounded-lg border border-line-strong px-3.5 lm-t-label font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy"
            data-testid="move-cancel"
            @click="onCancel"
          >
            {{ t('common.actions.cancel', {}) }}
          </button>
          <button
            type="button"
            class="inline-flex h-[34px] items-center gap-1.5 rounded-lg bg-accent px-3.5 lm-t-label font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
            :disabled="busy || resolvingTarget || !targetPath"
            data-testid="move-submit"
            @click="onSubmit"
          >
            <LoaderCircle v-if="busy || resolvingTarget" :size="14" :stroke-width="1.8" class="animate-spin" aria-hidden="true" />
            {{ count > 1 ? t('webui.library.moveSubmitMany', { count, type: typeLabel }) : t('common.actions.move', {}) }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
