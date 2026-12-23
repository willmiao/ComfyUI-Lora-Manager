<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Plus, X } from '@lucide/vue'
import { t } from '@/i18n'
import {
  computeMetadataDiff,
  hasValidationErrors,
  normalizeTags,
  normalizeTriggerWords,
  stripModelExtension,
  validateFileStem,
  validateMetadataDraft,
  type MetadataEditorState,
} from '../editMetadata'

/**
 * Non-modal docked metadata editor for ModelDetailSheet (canvas board 22).
 *
 * Sits on top of the sheet's right-hand inspector without covering the whole
 * sheet in a backdrop. Edits stay local until Save emits a diff patch; file
 * renames run separately via `/rename` and never mutate `draft.fileName` early.
 */

type DirtyField =
  | 'modelName'
  | 'versionName'
  | 'baseModel'
  | 'triggerWords'
  | 'usageStrength'
  | 'usageClipStrength'
  | 'usageRange'
  | 'usageClipSkip'
  | 'tags'
  | 'notes'
  | 'creator'
  | 'quant'
  | 'rating'

const props = withDefaults(
  defineProps<{
    open: boolean
    busy?: boolean
    renameBusy?: boolean
    serverError?: string
    initial: MetadataEditorState | null
    baseModels?: string[]
  }>(),
  {
    busy: false,
    renameBusy: false,
    serverError: '',
    baseModels: () => [],
  },
)

const emit = defineEmits<{
  save: [patch: Record<string, unknown>]
  rename: [newStem: string]
  close: []
  'open-link': [kind: 'civitai' | 'source']
}>()

const RATING_OPTIONS = [
  { value: 0, label: 'Unrated' },
  { value: 1, label: 'PG' },
  { value: 2, label: 'PG-13' },
  { value: 4, label: 'R' },
  { value: 8, label: 'X' },
  { value: 16, label: 'XXX' },
] as const

const inputClass =
  'w-full rounded-[8px] border border-line-strong bg-ground px-3 py-2 lm-t-sm text-ink placeholder:text-subtle/70 focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'
const labelClass = 'flex items-center lm-t-xs font-medium text-ink-soft'

// Non-modal menus / popovers that sit above the drawer and handle their own Escape.
const NON_MODAL_OVERLAY_SELECTOR =
  '[data-testid="example-actions-menu"], [data-testid="detail-more-menu"], [role="menu"], [data-reka-popper-content-wrapper], [data-radix-popper-content-wrapper]'

function cloneState(state: MetadataEditorState): MetadataEditorState {
  return {
    ...state,
    tags: [...state.tags],
    triggerWords: [...state.triggerWords],
  }
}

const draft = ref<MetadataEditorState>(
  props.initial
    ? cloneState(props.initial)
    : {
        modelName: '',
        versionName: '',
        baseModel: '',
        fileName: '',
        tags: [],
        notes: '',
        triggerWords: [],
        usageStrength: '',
        usageClipStrength: '',
        usageRange: '',
        usageClipSkip: '',
        creator: '',
        creatorImage: '',
        quant: '',
        rating: 0,
      },
)

const renameOpen = ref(false)
const renameDraft = ref('')
const tagInput = ref('')
const triggerInput = ref('')

watch(
  () => [props.open, props.initial?.fileName] as const,
  ([isOpen]) => {
    renameOpen.value = false
    renameDraft.value = ''
    tagInput.value = ''
    triggerInput.value = ''
    if (isOpen && props.initial) {
      draft.value = cloneState(props.initial)
      void nextTick(() => {
        const el = document.querySelector<HTMLInputElement>('[data-testid="meta-input-model-name"]')
        el?.focus()
      })
    }
  },
  { immediate: true },
)

const diff = computed(() =>
  props.initial
    ? computeMetadataDiff(props.initial, draft.value)
    : { patch: {} as Record<string, unknown>, dirtyCount: 0, hasChanges: false },
)
const errors = computed(() => validateMetadataDraft(draft.value))
const canSave = computed(
  () =>
    diff.value.hasChanges &&
    !hasValidationErrors(errors.value) &&
    !props.busy &&
    !props.renameBusy,
)

const renameError = computed(() => validateFileStem(renameDraft.value))
const canConfirmRename = computed(
  () => !props.renameBusy && !props.busy && !renameError.value,
)

function isFieldDirty(key: DirtyField): boolean {
  if (!props.initial) return false
  const current = draft.value
  const initial = props.initial
  if (key === 'tags') {
    return JSON.stringify(normalizeTags(current.tags)) !== JSON.stringify(normalizeTags(initial.tags))
  }
  if (key === 'triggerWords') {
    return (
      JSON.stringify(normalizeTriggerWords(current.triggerWords)) !==
      JSON.stringify(normalizeTriggerWords(initial.triggerWords))
    )
  }
  return current[key] !== initial[key]
}

/* Trigger words */
function addTriggerWord(): void {
  const word = triggerInput.value.trim()
  if (!word) return
  draft.value.triggerWords = normalizeTriggerWords([...draft.value.triggerWords, word])
  triggerInput.value = ''
}

function removeTriggerWord(index: number): void {
  draft.value.triggerWords = draft.value.triggerWords.filter((_, i) => i !== index)
}

function moveTriggerWord(index: number, delta: -1 | 1): void {
  const nextIndex = index + delta
  const list = [...draft.value.triggerWords]
  if (nextIndex < 0 || nextIndex >= list.length) return
  const current = list[index]
  const neighbor = list[nextIndex]
  if (current === undefined || neighbor === undefined) return
  list[index] = neighbor
  list[nextIndex] = current
  draft.value.triggerWords = list
}

/* Tags */
function addTag(): void {
  const parts = tagInput.value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  if (!parts.length) return
  draft.value.tags = normalizeTags([...draft.value.tags, ...parts])
  tagInput.value = ''
}

function onTagKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault()
    event.stopPropagation()
    addTag()
  }
}

function removeTag(tag: string): void {
  draft.value.tags = draft.value.tags.filter((item) => item !== tag)
}

/* Rename */
function openRename(): void {
  renameDraft.value = stripModelExtension(draft.value.fileName)
  renameOpen.value = true
}

function cancelRename(): void {
  renameOpen.value = false
  renameDraft.value = ''
}

function confirmRename(): void {
  if (!canConfirmRename.value) return
  const stem = stripModelExtension(renameDraft.value.trim())
  renameDraft.value = stem
  emit('rename', stem)
}

function onSave(): void {
  if (!canSave.value) return
  emit('save', { ...diff.value.patch })
}

function onClose(): void {
  if (props.busy || props.renameBusy) return
  emit('close')
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!props.open || event.key !== 'Escape' || event.defaultPrevented) return
  if (document.querySelector('[role="dialog"][aria-modal="true"]:not(.lm-detail-dialog), [role="alertdialog"]')) return
  if (document.querySelector(NON_MODAL_OVERLAY_SELECTOR)) return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (renameOpen.value) {
    cancelRename()
    return
  }
  onClose()
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
})
</script>

<template>
  <div
    v-if="open && initial && draft"
    data-testid="edit-metadata-drawer"
    role="region"
    :aria-label="t('webui.detail.editMetadataAria', {}, 'Edit metadata')"
    class="absolute right-0 top-0 bottom-0 z-[75] flex w-[540px] max-w-full flex-col border-l border-line bg-surface text-ink shadow-[-28px_0_80px_rgba(0,0,0,0.35)]"
    @click.stop
    @pointerdown.stop
  >
    <!-- Header -->
    <div class="flex-none border-b border-line px-5 pt-4 pb-3">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="font-mono lm-t-micro uppercase tracking-[0.12em] text-accent">
            {{ t('webui.detail.editMetadataKicker', {}, 'EDIT METADATA · SAVE-METADATA') }}
          </p>
          <h2 class="mt-1 lm-t-h2 font-semibold text-ink">
            {{ t('webui.detail.editMetadataTitle', {}, 'Edit model metadata') }}
          </h2>
          <p class="mt-0.5 lm-t-meta text-subtle">
            {{
              diff.hasChanges
                ? t('webui.detail.editMetadataUnsaved', {}, 'Unsaved changes')
                : t('webui.detail.editMetadataClean', {}, 'All fields match saved metadata')
            }}
          </p>
        </div>
        <button
          type="button"
          data-testid="meta-drawer-close"
          :disabled="busy"
          :aria-label="t('webui.detail.editMetadataClose', {}, 'Close metadata editor')"
          class="grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          @click="onClose"
        >
          <X class="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- Scrollable body -->
    <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-3">
      <div
        v-if="serverError"
        data-testid="meta-drawer-server-error"
        role="alert"
        class="rounded-[10px] border border-red-500/40 bg-red-500/10 px-3 py-2.5 lm-t-xs text-red-300"
      >
        {{ serverError }}
      </div>

      <!-- BASICS -->
      <section class="space-y-3 rounded-xl border border-line bg-surface-2/30 p-3.5">
        <h3 class="font-mono lm-t-micro uppercase tracking-[0.12em] text-subtle">
          {{ t('webui.detail.editMetadataBasics', {}, 'BASICS') }}
        </h3>

        <div>
          <label for="meta-field-model-name" :class="labelClass">
            {{ t('webui.detail.editMetadataModelName', {}, 'Model name') }}
            <span
              v-if="isFieldDirty('modelName')"
              class="ml-1 inline-block size-1.5 rounded-full bg-accent"
              data-testid="meta-dirty-dot"
            />
          </label>
          <input
            id="meta-field-model-name"
            v-model="draft.modelName"
            type="text"
            data-testid="meta-input-model-name"
            :class="[inputClass, 'mt-1.5']"
          />
          <p
            v-if="errors.modelName"
            data-testid="meta-error-model-name"
            class="mt-1 lm-t-xs text-red-300"
          >
            {{ errors.modelName }}
          </p>
        </div>

        <div>
          <label for="meta-field-version" :class="labelClass">
            {{ t('webui.detail.editMetadataVersion', {}, 'Version name') }}
            <span
              v-if="isFieldDirty('versionName')"
              class="ml-1 inline-block size-1.5 rounded-full bg-accent"
              data-testid="meta-dirty-dot"
            />
          </label>
          <input
            id="meta-field-version"
            v-model="draft.versionName"
            type="text"
            data-testid="meta-input-version"
            :class="[inputClass, 'mt-1.5']"
          />
        </div>

        <div>
          <label for="meta-field-base-model" :class="labelClass">
            {{ t('webui.detail.editMetadataBaseModel', {}, 'Base model') }}
            <span
              v-if="isFieldDirty('baseModel')"
              class="ml-1 inline-block size-1.5 rounded-full bg-accent"
              data-testid="meta-dirty-dot"
            />
          </label>
          <input
            id="meta-field-base-model"
            v-model="draft.baseModel"
            type="text"
            list="meta-base-model-datalist"
            data-testid="meta-input-base-model"
            :class="[inputClass, 'mt-1.5']"
          />
          <datalist id="meta-base-model-datalist">
            <option v-for="base in baseModels" :key="base" :value="base" />
          </datalist>
        </div>

        <div>
          <span :class="labelClass">
            {{ t('webui.detail.editMetadataFileName', {}, 'File name') }}
          </span>
          <div class="mt-1.5 flex items-center justify-between gap-3 rounded-[8px] border border-line bg-ground px-3 py-2">
            <code class="min-w-0 truncate font-mono lm-t-meta text-ink-soft">{{ draft.fileName }}.safetensors</code>
            <button
              type="button"
              data-testid="meta-open-rename"
              :disabled="renameBusy || busy"
              class="shrink-0 rounded-md border border-line-strong px-2.5 py-1 lm-t-meta font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              @click="openRename"
            >
              {{ renameBusy ? t('webui.detail.renameBusy', {}, 'Renaming…') : t('webui.detail.renameAction', {}, 'Rename…') }}
            </button>
          </div>

          <div
            v-if="renameOpen"
            data-testid="meta-rename-box"
            class="mt-2 space-y-2 rounded-[10px] border border-accent-border bg-accent-softer p-3"
          >
            <label for="meta-rename-input" :class="labelClass">
              {{ t('webui.detail.renameNewStem', {}, 'New file name (without extension)') }}
            </label>
            <input
              id="meta-rename-input"
              v-model="renameDraft"
              type="text"
              data-testid="meta-rename-input"
              :class="inputClass"
              @keydown.enter.prevent="confirmRename"
            />
            <p
              v-if="renameError"
              data-testid="meta-rename-error"
              class="lm-t-xs text-red-300"
            >
              {{ renameError }}
            </p>
            <p class="lm-t-xs leading-relaxed text-subtle">
              {{
                t(
                  'webui.detail.renameHint',
                  {},
                  'Renames file on disk separately (extension kept automatically). Updates the open detail URL.',
                )
              }}
            </p>
            <div class="flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="meta-rename-cancel"
                class="h-8 rounded-md border border-line-strong px-2.5 lm-t-xs font-medium text-ink-soft hover:bg-hover hover:text-ink"
                @click="cancelRename"
              >
                {{ t('common.actions.cancel', {}, 'Cancel') }}
              </button>
              <button
                type="button"
                data-testid="meta-rename-confirm"
                :disabled="renameBusy || validateFileStem(renameDraft).length > 0 || busy"
                class="h-8 rounded-md bg-accent px-2.5 lm-t-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                @click="confirmRename"
              >
                {{ renameBusy ? t('webui.detail.renameBusy', {}, 'Renaming…') : t('webui.detail.renameConfirm', {}, 'Confirm rename') }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- TRIGGER WORDS -->
      <section class="space-y-2.5 rounded-xl border border-line bg-surface-2/30 p-3.5">
        <h3 class="font-mono lm-t-micro uppercase tracking-[0.12em] text-subtle">
          {{ t('webui.detail.editMetadataTriggers', {}, 'TRIGGER WORDS') }}
          <span
            v-if="isFieldDirty('triggerWords')"
            class="ml-1 inline-block size-1.5 rounded-full bg-accent"
            data-testid="meta-dirty-dot"
          />
        </h3>

        <ul v-if="draft.triggerWords.length" class="space-y-1.5">
          <li
            v-for="(word, idx) in draft.triggerWords"
            :key="`${word}-${idx}`"
            class="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground px-2.5 py-1.5"
          >
            <span class="min-w-0 flex-1 truncate font-mono lm-t-meta text-ink">{{ word }}</span>
            <span class="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                data-testid="meta-trigger-up"
                :data-index="idx"
                :disabled="idx === 0"
                :aria-label="t('webui.detail.triggerMoveUp', {}, 'Move trigger word up')"
                class="grid size-6 place-items-center rounded text-subtle hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
                @click="moveTriggerWord(idx, -1)"
              >
                <ArrowUp class="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="meta-trigger-down"
                :data-index="idx"
                :disabled="idx === draft.triggerWords.length - 1"
                :aria-label="t('webui.detail.triggerMoveDown', {}, 'Move trigger word down')"
                class="grid size-6 place-items-center rounded text-subtle hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
                @click="moveTriggerWord(idx, 1)"
              >
                <ArrowDown class="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="meta-trigger-remove"
                :data-index="idx"
                :aria-label="t('webui.detail.triggerRemove', {}, 'Remove trigger word')"
                class="grid size-6 place-items-center rounded text-subtle hover:bg-red-500/15 hover:text-red-300"
                @click="removeTriggerWord(idx)"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </span>
          </li>
        </ul>

        <div class="flex items-center gap-2">
          <input
            v-model="triggerInput"
            type="text"
            data-testid="meta-trigger-input"
            :placeholder="t('webui.detail.triggerPlaceholder', {}, 'Add trigger word and press Enter')"
            :class="inputClass"
            @keydown.enter.prevent.stop="addTriggerWord"
          />
          <button
            type="button"
            data-testid="meta-trigger-add"
            class="inline-flex h-[34px] shrink-0 items-center gap-1 rounded-[8px] border border-line-strong px-2.5 lm-t-meta font-medium text-ink-soft hover:bg-hover hover:text-ink"
            @click="addTriggerWord"
          >
            <Plus class="size-3.5" aria-hidden="true" />
            {{ t('common.actions.add', {}, 'Add') }}
          </button>
        </div>
      </section>

      <!-- USAGE TIPS -->
      <section class="space-y-2.5 rounded-xl border border-line bg-surface-2/30 p-3.5">
        <h3 class="font-mono lm-t-micro uppercase tracking-[0.12em] text-subtle">
          {{ t('webui.detail.editMetadataUsage', {}, 'USAGE TIPS') }}
        </h3>
        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label for="meta-usage-strength" :class="labelClass">
              {{ t('webui.detail.usageStrength', {}, 'Strength') }}
              <span
                v-if="isFieldDirty('usageStrength')"
                class="ml-1 inline-block size-1.5 rounded-full bg-accent"
                data-testid="meta-dirty-dot"
              />
            </label>
            <input
              id="meta-usage-strength"
              v-model="draft.usageStrength"
              type="text"
              data-testid="meta-usage-strength"
              :class="[inputClass, 'mt-1']"
            />
          </div>
          <div>
            <label for="meta-usage-clip-strength" :class="labelClass">
              {{ t('webui.detail.usageClipStrength', {}, 'Clip strength') }}
              <span
                v-if="isFieldDirty('usageClipStrength')"
                class="ml-1 inline-block size-1.5 rounded-full bg-accent"
                data-testid="meta-dirty-dot"
              />
            </label>
            <input
              id="meta-usage-clip-strength"
              v-model="draft.usageClipStrength"
              type="text"
              data-testid="meta-usage-clip-strength"
              :class="[inputClass, 'mt-1']"
            />
          </div>
          <div>
            <label for="meta-usage-range" :class="labelClass">
              {{ t('webui.detail.usageRange', {}, 'Range (min-max)') }}
              <span
                v-if="isFieldDirty('usageRange')"
                class="ml-1 inline-block size-1.5 rounded-full bg-accent"
                data-testid="meta-dirty-dot"
              />
            </label>
            <input
              id="meta-usage-range"
              v-model="draft.usageRange"
              type="text"
              data-testid="meta-usage-range"
              placeholder="0.6-1.0"
              :class="[inputClass, 'mt-1']"
            />
          </div>
          <div>
            <label for="meta-usage-clip-skip" :class="labelClass">
              {{ t('webui.detail.usageClipSkip', {}, 'Clip skip') }}
              <span
                v-if="isFieldDirty('usageClipSkip')"
                class="ml-1 inline-block size-1.5 rounded-full bg-accent"
                data-testid="meta-dirty-dot"
              />
            </label>
            <input
              id="meta-usage-clip-skip"
              v-model="draft.usageClipSkip"
              type="text"
              data-testid="meta-usage-clip-skip"
              :class="[inputClass, 'mt-1']"
            />
          </div>
        </div>
        <p v-if="errors.usageNumbers" data-testid="meta-usage-error" class="lm-t-xs text-red-300">
          {{ errors.usageNumbers }}
        </p>
        <p v-if="errors.usageRange" data-testid="meta-usage-error" class="lm-t-xs text-red-300">
          {{ errors.usageRange }}
        </p>
        <p class="lm-t-xs text-subtle">
          {{ t('webui.detail.usageSavedNote', {}, 'Saved as usage_tips JSON (empty fields omitted)') }}
        </p>
      </section>

      <!-- TAGS & NOTES -->
      <section class="space-y-3 rounded-xl border border-line bg-surface-2/30 p-3.5">
        <h3 class="font-mono lm-t-micro uppercase tracking-[0.12em] text-subtle">
          {{ t('webui.detail.editMetadataTagsNotes', {}, 'TAGS & NOTES') }}
        </h3>
        <div>
          <label for="meta-tag-input" :class="labelClass">
            {{ t('webui.detail.tagsLabel', {}, 'Tags') }}
            <span
              v-if="isFieldDirty('tags')"
              class="ml-1 inline-block size-1.5 rounded-full bg-accent"
              data-testid="meta-dirty-dot"
            />
          </label>
          <div v-if="draft.tags.length" class="mt-1.5 flex flex-wrap gap-1.5">
            <span
              v-for="tag in draft.tags"
              :key="tag"
              class="inline-flex items-center gap-1 rounded-full border border-line bg-ground py-0.5 pr-1 pl-2.5 font-mono lm-t-meta text-ink-soft"
            >
              {{ tag }}
              <button
                type="button"
                data-testid="meta-tag-remove"
                :data-tag="tag"
                :aria-label="`Remove tag ${tag}`"
                class="grid size-4 place-items-center rounded-full text-subtle hover:text-red-300"
                @click="removeTag(tag)"
              >
                <X class="size-3" aria-hidden="true" />
              </button>
            </span>
          </div>
          <div class="mt-1.5 flex items-center gap-2">
            <input
              id="meta-tag-input"
              v-model="tagInput"
              type="text"
              data-testid="meta-tag-input"
              :placeholder="t('webui.detail.tagPlaceholder', {}, 'Add tag (Enter or comma)')"
              :class="inputClass"
              @keydown="onTagKeydown"
            />
            <button
              type="button"
              data-testid="meta-tag-add"
              class="inline-flex h-[34px] shrink-0 items-center gap-1 rounded-[8px] border border-line-strong px-2.5 lm-t-meta font-medium text-ink-soft hover:bg-hover hover:text-ink"
              @click="addTag"
            >
              <Plus class="size-3.5" aria-hidden="true" />
              {{ t('common.actions.add', {}, 'Add') }}
            </button>
          </div>
          <p class="mt-1 lm-t-xs text-subtle">
            {{ t('webui.detail.tagNormalizeHint', {}, 'Lowercase & deduplicated on save') }}
          </p>
        </div>

        <div>
          <label for="meta-notes-input" :class="labelClass">
            {{ t('webui.detail.notesLabel', {}, 'Notes') }}
            <span
              v-if="isFieldDirty('notes')"
              class="ml-1 inline-block size-1.5 rounded-full bg-accent"
              data-testid="meta-dirty-dot"
            />
          </label>
          <textarea
            id="meta-notes-input"
            v-model="draft.notes"
            rows="3"
            data-testid="meta-notes-input"
            :class="[inputClass, 'mt-1.5 resize-y']"
          />
          <p class="mt-1 lm-t-xs text-subtle">
            {{ t('webui.detail.notesSaveHint', {}, 'Notes are saved together with the main Save button.') }}
          </p>
        </div>
      </section>

      <!-- CREATOR, LINKS & MEDIA -->
      <section class="space-y-3 rounded-xl border border-line bg-surface-2/30 p-3.5">
        <h3 class="font-mono lm-t-micro uppercase tracking-[0.12em] text-subtle">
          {{ t('webui.detail.editMetadataCreatorLinks', {}, 'CREATOR, LINKS & MEDIA') }}
        </h3>

        <div>
          <label for="meta-creator-input" :class="labelClass">
            {{ t('webui.detail.creatorLabel', {}, 'Creator') }}
            <span
              v-if="isFieldDirty('creator')"
              class="ml-1 inline-block size-1.5 rounded-full bg-accent"
              data-testid="meta-dirty-dot"
            />
          </label>
          <input
            id="meta-creator-input"
            v-model="draft.creator"
            type="text"
            data-testid="meta-creator-input"
            placeholder="@username"
            :class="[inputClass, 'mt-1.5']"
          />
          <p class="mt-1 lm-t-xs text-subtle">
            {{ t('webui.detail.creatorClearHint', {}, 'Clear and Save removes creator') }}
          </p>
        </div>

        <div class="space-y-2 rounded-lg border border-line bg-ground px-3 py-2.5">
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <p class="lm-t-xs font-medium text-ink-soft">
                {{ t('webui.detail.civitaiSourceLabel', {}, 'CivitAI source') }}
              </p>
              <p class="lm-t-xs text-subtle">{{ t('modals.model.actions.viewOnCivitai', {}, 'View on CivitAI') }}</p>
            </div>
            <button
              type="button"
              data-testid="meta-open-relink"
              :disabled="busy"
              class="shrink-0 rounded-md border border-line-strong px-2.5 py-1.5 lm-t-meta font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              @click="emit('open-link', 'civitai')"
            >
              {{ t('webui.detail.relinkAction', {}, 'Relink…') }}
            </button>
          </div>
          <div class="flex items-center justify-between gap-3 border-t border-line pt-2">
            <p class="lm-t-xs font-medium text-ink-soft">
              {{ t('webui.detail.modelSourceUrlLabel', {}, 'Model source URL') }}
            </p>
            <button
              type="button"
              data-testid="meta-open-link-source"
              :disabled="busy"
              class="shrink-0 rounded-md border border-line-strong px-2.5 py-1.5 lm-t-meta font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              @click="emit('open-link', 'source')"
            >
              {{ t('webui.detail.linkEditAction', {}, 'Link / Edit…') }}
            </button>
          </div>
        </div>

        <div>
          <label for="meta-quant-input" :class="labelClass">
            {{ t('webui.detail.quantLabel', {}, 'Quantization') }}
            <span
              v-if="isFieldDirty('quant')"
              class="ml-1 inline-block size-1.5 rounded-full bg-accent"
              data-testid="meta-dirty-dot"
            />
          </label>
          <input
            id="meta-quant-input"
            v-model="draft.quant"
            type="text"
            data-testid="meta-quant-input"
            placeholder="Auto / FP8"
            :class="[inputClass, 'mt-1.5']"
          />
          <p class="mt-1 lm-t-xs text-subtle">
            {{ t('webui.detail.quantResetHint', {}, 'Empty + Save resets to Auto') }}
          </p>
        </div>

        <div>
          <span :class="labelClass">
            {{ t('webui.detail.ratingLabel', {}, 'Preview rating') }}
            <span
              v-if="isFieldDirty('rating')"
              class="ml-1 inline-block size-1.5 rounded-full bg-accent"
              data-testid="meta-dirty-dot"
            />
          </span>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <button
              v-for="opt in RATING_OPTIONS"
              :key="opt.value"
              type="button"
              data-testid="meta-rating-option"
              :data-level="opt.value"
              :aria-pressed="draft.rating === opt.value"
              class="rounded-md border px-2.5 py-1.5 lm-t-meta font-medium transition-colors"
              :class="
                draft.rating === opt.value
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-line-strong bg-ground text-ink-soft hover:bg-hover hover:text-ink'
              "
              @click="draft.rating = opt.value"
            >
              {{ opt.value === 0 ? opt.label : `${opt.value} ${opt.label}` }}
            </button>
          </div>
        </div>
      </section>
    </div>

    <!-- Footer -->
    <div class="flex flex-none items-center justify-between border-t border-line bg-surface-2/40 px-5 py-3.5">
      <span data-testid="meta-dirty-count" class="font-mono lm-t-meta text-subtle">
        {{ diff.dirtyCount }} unsaved
      </span>
      <div class="flex items-center gap-2">
        <button
          type="button"
          data-testid="meta-drawer-cancel"
          :disabled="busy"
          class="h-9 rounded-lg border border-line-strong px-3.5 lm-t-sm font-medium text-ink-soft transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          @click="onClose"
        >
          {{ t('common.actions.cancel', {}, 'Cancel') }}
        </button>
        <button
          type="button"
          data-testid="meta-drawer-save"
          :disabled="!canSave"
          class="h-9 rounded-lg bg-accent px-3.5 lm-t-sm font-semibold text-accent-ink transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          @click="onSave"
        >
          {{ busy ? t('webui.detail.savingLabel', {}, 'Saving…') : t('modals.bulkAddTags.saveChanges', {}, 'Save changes') }}
        </button>
      </div>
    </div>
  </div>
</template>
