<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import { t } from '@/i18n'
import { saveAppSettings } from '@/api/lora'
import { validateDirectoryPath } from '@/api/settingsExtras'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ open: boolean; standalone: boolean }>()
const emit = defineEmits<{ close: []; saved: [key: string, value: Record<string, string[]>] }>()
const ui = useUiStore()

type RootGroupKey = 'loras' | 'checkpoints' | 'unet' | 'embeddings'
const groups: { key: RootGroupKey; label: string }[] = [
  { key: 'loras', label: 'LoRA' },
  { key: 'checkpoints', label: 'Checkpoint' },
  { key: 'unet', label: 'Diffusion' },
  { key: 'embeddings', label: 'Embedding' },
]

const dialogEl = ref<HTMLElement | null>(null)
const activeGroup = ref<RootGroupKey>('loras')
const draft = reactive<Record<RootGroupKey, string[]>>({ loras: [], checkpoints: [], unet: [], embeddings: [] })
const addPathText = ref('')
const busy = ref(false)
const validating = ref(false)
const savedNotice = ref(false)
const errorText = ref('')
const fieldFeedback = ref('')

const targetKey = computed(() => (props.standalone ? 'folder_paths' : 'extra_folder_paths'))

function close(): void {
  if (busy.value || validating.value) return
  emit('close')
}

function onKeydown(e: KeyboardEvent): void {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.stopPropagation()
    e.preventDefault()
    close()
    return
  }
  if (e.key === 'Tab' && dialogEl.value) {
    const focusables = Array.from(dialogEl.value.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled'))
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement as HTMLElement | null
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
  }
}

function cloneGroupLists(src: Record<string, unknown>): void {
  for (const g of groups) {
    const list = src[g.key]
    draft[g.key] = Array.isArray(list) ? list.map((x) => String(x).trim()).filter(Boolean) : []
  }
}

function initDraft(): void {
  const raw = props.standalone
    ? (ui.settings.folder_paths || {})
    : ((ui.settings as Record<string, unknown>).extra_folder_paths as Record<string, unknown> || {})
  cloneGroupLists(raw as Record<string, unknown>)
  addPathText.value = ''
  errorText.value = ''
  fieldFeedback.value = ''
  savedNotice.value = false
}

function removeFolder(idx: number): void {
  draft[activeGroup.value] = draft[activeGroup.value].filter((_, i) => i !== idx)
  savedNotice.value = false
}

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '')
}

async function addValidatedFolder(): Promise<void> {
  const path = addPathText.value.trim()
  errorText.value = ''
  fieldFeedback.value = ''
  if (!path) return
  const existing = draft[activeGroup.value].map(normPath)
  if (existing.includes(normPath(path))) {
    errorText.value = t('webui.settings.rootManagerDuplicate', {})
    return
  }
  validating.value = true
  try {
    const res = await validateDirectoryPath(path)
    if (!res || res.exists !== true || res.is_directory !== true) {
      errorText.value = res?.error || t('webui.settings.rootManagerInvalidDir', {})
      return
    }
    draft[activeGroup.value] = [...draft[activeGroup.value], path]
    addPathText.value = ''
    savedNotice.value = false
    fieldFeedback.value = '✓'
  } catch (e) {
    errorText.value = (e as Error)?.message || t('webui.settings.rootManagerInvalidDir', {})
  } finally {
    validating.value = false
  }
}

const overlapError = computed(() => {
  const ck = new Set(draft.checkpoints.map(normPath).filter(Boolean))
  const un = draft.unet.map(normPath).filter(Boolean)
  return un.some((p) => ck.has(p))
})

async function saveFolders(): Promise<void> {
  if (busy.value || overlapError.value) return
  busy.value = true
  errorText.value = ''
  try {
    const out: Record<string, string[]> = { loras: [...draft.loras], checkpoints: [...draft.checkpoints], unet: [...draft.unet], embeddings: [...draft.embeddings] }
    await saveAppSettings({ [targetKey.value]: out })
    ui.setSettings({ ...ui.settings, [targetKey.value]: out })
    emit('saved', targetKey.value, out)
    savedNotice.value = true
  } catch (e) {
    errorText.value = (e as Error)?.message || t('webui.settings.saveFailed', {})
  } finally {
    busy.value = false
  }
}

watch(() => props.open, (open) => {
  if (open) {
    initDraft()
    window.addEventListener('keydown', onKeydown, true)
  } else {
    window.removeEventListener('keydown', onKeydown, true)
  }
}, { immediate: true })

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-[260] grid place-items-center bg-[var(--lm-overlay)] p-4" data-testid="root-manager-backdrop" @pointerdown.self="close">
      <div
        ref="dialogEl"
        role="dialog"
        aria-modal="true"
        :aria-label="t('webui.settings.rootManagerTitle', {})"
        data-testid="root-manager-dialog"
        class="flex max-h-[min(740px,calc(100vh-48px))] w-[min(760px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-line-strong bg-[var(--lm-menu-bg)] shadow-[var(--lm-menu-shadow)]"
        @keydown.stop
      >
        <div class="flex items-center justify-between border-b border-[var(--lm-menu-sep)] px-5 py-3.5">
          <div>
            <h3 class="text-[16px] font-semibold text-ink-strong">{{ t('webui.settings.rootManagerTitle', {}) }}</h3>
            <span class="font-mono text-[11px] text-subtle">{{ targetKey }}</span>
          </div>
          <button type="button" class="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-ink" :aria-label="t('common.actions.close', {})" data-testid="root-manager-close" @click="close">
            <X :size="16" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <p v-if="!standalone" class="text-[12px] leading-relaxed text-muted">{{ t('webui.settings.rootManagerPluginNote', {}) }}</p>

          <div class="flex flex-wrap items-center gap-2">
            <button
              v-for="g in groups"
              :key="g.key"
              type="button"
              class="h-8 rounded-lg border px-3 text-[12.5px] font-medium transition-colors"
              :class="activeGroup === g.key ? 'border-accent-border bg-accent-soft text-accent' : 'border-line text-muted hover:bg-hover'"
              :aria-pressed="activeGroup === g.key ? 'true' : 'false'"
              :data-testid="`root-manager-tab-${g.key}`"
              @click="activeGroup = g.key"
            >{{ g.label }} ({{ draft[g.key].length }})</button>
          </div>

          <div class="overflow-hidden rounded-[12px] border border-line bg-surface" data-testid="root-manager-list">
            <div v-if="!draft[activeGroup].length" class="px-4 py-4 text-[12.5px] text-subtle">{{ t('settings.downloadSkipBaseModels.summary.none', {}) }}</div>
            <div v-for="(p, idx) in draft[activeGroup]" :key="p" class="flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-b-0">
              <span class="min-w-0 flex-1 truncate font-mono text-[12.5px] text-ink" :title="p" :data-testid="`root-manager-item-${idx}`">{{ p }}</span>
              <button type="button" class="grid size-7 shrink-0 place-items-center rounded-md text-subtle hover:text-danger" :aria-label="t('settings.downloadRootRules.removeRule', {})" :data-testid="`root-manager-remove-${idx}`" @click="removeFolder(idx)">
                <X :size="14" />
              </button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <input
              v-model="addPathText"
              type="text"
              :placeholder="t('webui.settings.rootManagerAddPlaceholder', {})"
              class="h-10 min-w-[240px] flex-1 rounded-[9px] border border-line-strong bg-[var(--lm-input)] px-3 font-mono text-[12.5px] text-ink outline-none focus:border-accent"
              data-testid="root-manager-add-input"
              @keyup.enter="addValidatedFolder"
            />
            <button type="button" class="h-10 rounded-[9px] border border-accent-border bg-accent-soft px-3.5 text-[12.5px] font-semibold text-accent hover:opacity-90 disabled:opacity-50" :disabled="validating || !addPathText.trim()" data-testid="root-manager-validate-add" @click="addValidatedFolder">
              {{ validating ? t('settings.metadataArchive.downloadingButton', {}) : t('webui.settings.rootManagerValidate', {}) }}
            </button>
          </div>

          <p v-if="overlapError" role="alert" class="text-[12px] text-danger" data-testid="root-manager-overlap-error">{{ t('webui.settings.rootManagerOverlap', {}) }}</p>
          <p v-if="errorText" role="alert" class="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger" data-testid="root-manager-error">{{ errorText }}</p>
          <p v-if="savedNotice" role="status" class="rounded-lg border border-amber/30 bg-amber/10 px-3 py-2 text-[12px] leading-relaxed text-amber" data-testid="root-manager-restart-notice">{{ t('webui.settings.rootManagerSavedRestart', {}) }}</p>
        </div>

        <div class="flex items-center justify-end gap-2.5 border-t border-[var(--lm-menu-sep)] px-5 py-3">
          <button type="button" class="h-9 rounded-[9px] border border-line-strong bg-surface px-4 text-[13px] font-medium text-ink hover:bg-hover" data-testid="root-manager-cancel" @click="close">{{ t('common.actions.cancel', {}) }}</button>
          <button type="button" class="h-9 rounded-[9px] bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50" :disabled="busy || overlapError" data-testid="root-manager-save" @click="saveFolders">{{ t('common.actions.save', {}) }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
