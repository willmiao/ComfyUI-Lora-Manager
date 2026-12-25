<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Upload, X, AlertTriangle, ImagePlus } from '@lucide/vue'
import {
  analyzeLocalRecipeImage,
  analyzeRecipeImageFile,
  analyzeRecipeImageUrl,
  saveRecipe,
  type RecipeAnalysis,
  type RecipeSaveMetadata,
} from '@/api/recipes'
import { runtime } from '@/runtime/adapter'
import { t } from '@/i18n'
import { useToastStore } from '@/stores/toasts'
import {
  base64ToDataUrl,
  errorMessageOf,
  isLoraInLibrary,
  loraDisplayName,
} from '../utils'

const emit = defineEmits<{
  close: []
  saved: [payload: Record<string, unknown>]
}>()

const toasts = useToastStore()

const step = ref<'input' | 'confirm'>('input')
const urlInput = ref('')
const analyzing = ref(false)
const errorText = ref('')
const analysis = ref<RecipeAnalysis | null>(null)
const selectedFile = ref<File | null>(null)
const localPreviewUrl = ref('')
const nameInput = ref('')
const tagsText = ref('')
const saving = ref(false)
const saveError = ref('')
const dragOver = ref(false)

function revokeLocalPreview(): void {
  if (localPreviewUrl.value && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(localPreviewUrl.value)
  }
  localPreviewUrl.value = ''
}

onBeforeUnmount(() => {
  revokeLocalPreview()
})

function defaultNameFromResult(res: RecipeAnalysis): string {
  const prompt = typeof res.gen_params?.prompt === 'string' ? res.gen_params.prompt.trim() : ''
  if (prompt) {
    const words = prompt.split(/\s+/).filter(Boolean).slice(0, 8)
    if (words.length) return words.join(' ')
  }
  if (selectedFile.value?.name) {
    return selectedFile.value.name.replace(/\.[^.]+$/, '') || 'Recipe'
  }
  const raw = urlInput.value.trim()
  if (raw) {
    try {
      const clean = raw.split('?')[0].split('#')[0]
      const base = clean.split(/[\\/]/).pop() || ''
      const decoded = decodeURIComponent(base).replace(/\.[^.]+$/, '')
      if (decoded) return decoded.slice(0, 80)
    } catch {
      // Ignore malformed URI components.
    }
  }
  return 'Recipe'
}

async function runAnalyze(factory: () => Promise<RecipeAnalysis>): Promise<void> {
  analyzing.value = true
  errorText.value = ''
  try {
    const res = await factory()
    if (!res || typeof res !== 'object') {
      errorText.value = t('toast.recipes.createMissingData', {})
      return
    }
    analysis.value = res
    nameInput.value = defaultNameFromResult(res)
    tagsText.value = ''
    saveError.value = ''
    step.value = 'confirm'
  } catch (error) {
    errorText.value = errorMessageOf(error)
  } finally {
    analyzing.value = false
  }
}

async function handleFile(file: File): Promise<void> {
  selectedFile.value = file
  urlInput.value = ''
  revokeLocalPreview()
  if (typeof URL.createObjectURL === 'function') {
    try {
      localPreviewUrl.value = URL.createObjectURL(file)
    } catch {
      localPreviewUrl.value = ''
    }
  }
  await runAnalyze(() => analyzeRecipeImageFile(file, file.name))
}

function onFileChange(ev: Event): void {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) void handleFile(file)
}

function onDrop(ev: DragEvent): void {
  dragOver.value = false
  const file = ev.dataTransfer?.files?.[0]
  if (file) void handleFile(file)
}

async function onFetch(): Promise<void> {
  const raw = urlInput.value.trim()
  if (!raw || analyzing.value) return
  selectedFile.value = null
  revokeLocalPreview()
  if (/^https?:\/\//i.test(raw)) {
    await runAnalyze(() => analyzeRecipeImageUrl(raw))
  } else {
    await runAnalyze(() => analyzeLocalRecipeImage(raw))
  }
}

function backToInput(): void {
  step.value = 'input'
  analysis.value = null
  errorText.value = ''
  saveError.value = ''
}

const previewSrc = computed(() => {
  if (localPreviewUrl.value) return localPreviewUrl.value
  const b64 = base64ToDataUrl(analysis.value?.image_base64)
  if (b64) return b64
  const remoteUrl = analysis.value?.preview_url
  if (typeof remoteUrl === 'string' && remoteUrl) return runtime.mediaUrl(remoteUrl)
  return ''
})

const loras = computed(() => (Array.isArray(analysis.value?.loras) ? analysis.value!.loras! : []))
const existingLoraCount = computed(() => loras.value.filter((l) => isLoraInLibrary(l)).length)

const loraCountText = computed(() => {
  const params = { existing: existingLoraCount.value, total: loras.value.length }
  return t('recipes.controls.import.loraCountInfo', params)
})

const duplicateCount = computed(() =>
  Array.isArray(analysis.value?.matching_recipes) ? analysis.value!.matching_recipes!.length : 0,
)

const duplicateText = computed(() => {
  const params = { count: duplicateCount.value }
  return t('recipes.controls.import.duplicateRecipesFound', params)
})

function parseTagList(text: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of text.split(',')) {
    const trimmed = part.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      result.push(trimmed)
    }
  }
  return result
}

async function onSave(): Promise<void> {
  const a = analysis.value
  if (!a || saving.value) return
  const name = nameInput.value.trim()
  if (!name) {
    saveError.value = t('toast.recipes.enterRecipeName', {})
    return
  }

  const metadata: RecipeSaveMetadata = {
    base_model: a.base_model || '',
    loras: Array.isArray(a.loras) ? a.loras : [],
    gen_params: a.gen_params || {},
  }
  if (a.checkpoint !== undefined && a.checkpoint !== null) metadata.checkpoint = a.checkpoint
  if (a.workflow !== undefined && a.workflow !== null) metadata.workflow = a.workflow
  if (typeof a.preview_nsfw_level === 'number') metadata.preview_nsfw_level = a.preview_nsfw_level

  let extension: string | undefined =
    typeof a.extension === 'string' && a.extension.trim() ? a.extension.trim() : undefined
  if (extension && !extension.startsWith('.')) extension = `.${extension}`
  if (!extension && selectedFile.value?.name) {
    const match = selectedFile.value.name.match(/\.[a-z0-9]+$/i)
    if (match) extension = match[0]
  }

  saving.value = true
  saveError.value = ''
  try {
    const res = await saveRecipe({
      image: selectedFile.value || undefined,
      imageBase64: selectedFile.value ? undefined : a.image_base64 || '',
      name,
      metadata,
      tags: parseTagList(tagsText.value),
      extension,
    })
    if (res && res.success === false) {
      throw new Error(typeof res.error === 'string' ? res.error : 'Save failed')
    }
    toasts.success(t('toast.recipes.created', {}))
    emit('saved', (res || {}) as Record<string, unknown>)
    emit('close')
  } catch (error) {
    saveError.value = errorMessageOf(error)
    const params = { message: errorMessageOf(error) }
    toasts.error(t('toast.recipes.createError', params))
  } finally {
    saving.value = false
  }
}

function onWindowKeydown(ev: KeyboardEvent): void {
  if (ev.key === 'Escape') {
    ev.preventDefault()
    ev.stopPropagation()
    ev.stopImmediatePropagation()
    emit('close')
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      data-testid="recipe-import-backdrop"
      @click.self="emit('close')"
    >
      <div
        role="dialog"
        aria-modal="true"
        class="flex max-h-[90vh] w-full max-w-[920px] flex-col overflow-hidden rounded-[14px] border border-line bg-surface text-ink shadow-2xl"
        data-testid="recipe-import-dialog"
      >
        <header class="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 class="text-[15px] font-semibold text-ink">{{ t('recipes.controls.import.action', {}) }}</h2>
          <button
            type="button"
            class="grid size-8 place-items-center rounded-lg border border-line bg-surface text-muted hover:bg-hover hover:text-ink"
            :aria-label="t('common.actions.close', {})"
            data-testid="import-close-btn"
            @click="emit('close')"
          >
            <X :size="16" aria-hidden="true" />
          </button>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto p-5">
          <!-- Step 1: input -->
          <div v-if="step === 'input'" class="flex flex-col gap-4">
            <div
              class="flex flex-col items-center justify-center rounded-[14px] border-2 border-dashed px-6 py-10 text-center transition-colors"
              :class="dragOver ? 'border-accent bg-accent-softer' : 'border-line-strong bg-ground'"
              data-testid="import-dropzone"
              @dragover.prevent="dragOver = true"
              @dragleave.prevent="dragOver = false"
              @drop.prevent="onDrop"
            >
              <ImagePlus :size="28" class="text-accent" aria-hidden="true" />
              <p class="mt-2 text-[13.5px] font-semibold text-ink">{{ t('recipes.controls.import.dropZoneLabel', {}) }}</p>
              <p class="mt-1 max-w-[480px] text-[12px] text-muted">{{ t('recipes.controls.import.dropZoneHint', {}) }}</p>
              <label class="mt-4 inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-accent px-4 text-[12.5px] font-semibold text-accent-ink hover:opacity-90">
                <Upload :size="14" aria-hidden="true" />
                <span>{{ t('recipes.controls.import.dropZoneLabel', {}) }}</span>
                <input
                  type="file"
                  accept="image/*"
                  class="sr-only"
                  data-testid="import-file-input"
                  @change="onFileChange"
                />
              </label>
            </div>

            <div class="rounded-[12px] border border-line bg-ground p-4">
              <label class="block text-[12px] font-medium text-ink-soft">
                {{ t('recipes.controls.import.imageUrlOrPath', {}) }}
                <input
                  v-model="urlInput"
                  type="text"
                  class="mt-1.5 h-9 w-full rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-3 text-[12.5px] text-ink outline-none focus:border-accent-border"
                  :placeholder="t('recipes.controls.import.urlPlaceholder', {})"
                  data-testid="import-url-input"
                  @keydown.enter.prevent="onFetch"
                />
              </label>
              <div class="mt-3 flex justify-end">
                <button
                  type="button"
                  class="h-9 rounded-lg bg-accent px-4 text-[12.5px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
                  :disabled="analyzing || !urlInput.trim()"
                  data-testid="import-fetch-btn"
                  @click="onFetch"
                >
                  {{ t('recipes.controls.import.fetchImage', {}) }}
                </button>
              </div>
            </div>

            <div
              v-if="analyzing"
              class="rounded-[10px] border border-accent-border bg-accent-soft px-3 py-2.5 text-[12.5px] font-medium text-ink"
              data-testid="import-analyzing"
            >
              {{ t('recipes.controls.import.analyzingMetadata', {}) }}
            </div>

            <div
              v-if="errorText"
              class="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-danger/40 bg-danger/10 px-3 py-2.5 text-[12px] text-danger"
              data-testid="import-error"
            >
              <span>{{ errorText }}</span>
              <button
                type="button"
                class="h-7 rounded-lg border border-line-strong bg-surface px-2.5 text-[11.5px] font-medium text-ink"
                data-testid="import-retry-reset"
                @click="errorText = ''"
              >
                {{ t('common.actions.retry', {}) }}
              </button>
            </div>
          </div>

          <!-- Step 2: confirm -->
          <div v-else class="grid grid-cols-1 gap-5 md:grid-cols-12">
            <div class="flex flex-col gap-2 md:col-span-5">
              <div class="overflow-hidden rounded-[12px] border border-line bg-ground">
                <img
                  v-if="previewSrc"
                  :src="previewSrc"
                  :alt="t('recipes.controls.import.recipePreviewAlt', {})"
                  class="max-h-[380px] w-full object-contain"
                  data-testid="import-preview"
                />
                <div v-else class="grid h-56 place-items-center text-[12px] text-muted">—</div>
              </div>
              <button
                type="button"
                class="inline-flex h-8 items-center justify-center rounded-lg border border-line bg-surface text-[11.5px] font-medium text-ink-soft hover:bg-hover"
                data-testid="import-back-btn"
                @click="backToInput"
              >
                {{ t('modulePages.recipesChangeImage', {}) }}
              </button>
            </div>

            <div class="flex flex-col gap-3 md:col-span-7">
              <div
                v-if="analysis?.error"
                class="flex items-start gap-2 rounded-[10px] border border-amber/40 bg-amber/15 px-3 py-2 text-[12px] text-ink"
                data-testid="analyze-warning"
              >
                <AlertTriangle :size="14" class="mt-0.5 shrink-0 text-amber" aria-hidden="true" />
                <span>{{ analysis.error }}</span>
              </div>

              <div
                v-if="duplicateCount > 0"
                class="flex items-start gap-2 rounded-[10px] border border-amber/40 bg-amber/10 px-3 py-2 text-[12px] text-ink"
                data-testid="duplicate-warning"
              >
                <AlertTriangle :size="14" class="mt-0.5 shrink-0 text-amber" aria-hidden="true" />
                <span>{{ duplicateText }}</span>
              </div>

              <label class="block text-[12px] font-medium text-ink-soft">
                {{ t('recipes.controls.import.recipeName', {}) }}
                <input
                  v-model="nameInput"
                  type="text"
                  class="mt-1 h-9 w-full rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-3 text-[12.5px] text-ink outline-none focus:border-accent-border"
                  :placeholder="t('recipes.controls.import.recipeNamePlaceholder', {})"
                  data-testid="import-name-input"
                />
              </label>

              <label class="block text-[12px] font-medium text-ink-soft">
                {{ t('recipes.controls.import.tagsOptional', {}) }}
                <input
                  v-model="tagsText"
                  type="text"
                  class="mt-1 h-9 w-full rounded-lg border border-[var(--lm-input-border)] bg-[var(--lm-input)] px-3 text-[12.5px] text-ink outline-none focus:border-accent-border"
                  :placeholder="t('modulePages.recipesImportTagsPlaceholder', {})"
                  data-testid="import-tags-input"
                />
              </label>

              <div class="rounded-[12px] border border-line bg-ground p-3" data-testid="import-loras-box">
                <div class="flex items-center justify-between gap-2 text-[12px] font-medium text-ink">
                  <span>{{ t('recipes.controls.import.lorasInRecipe', {}) }}</span>
                  <span class="text-[11.5px] font-normal text-muted" data-testid="import-lora-count">{{ loraCountText }}</span>
                </div>
                <ul v-if="loras.length" class="mt-2 flex flex-col gap-1.5">
                  <li
                    v-for="(lora, idx) in loras"
                    :key="idx"
                    class="flex items-center justify-between gap-2 rounded-lg bg-surface px-2.5 py-1.5 text-[11.5px]"
                  >
                    <span class="truncate text-ink">{{ loraDisplayName(lora) }}</span>
                    <span :class="isLoraInLibrary(lora) ? 'text-success' : 'text-amber'">
                      {{ isLoraInLibrary(lora) ? t('recipes.controls.import.inLibrary', {}) : t('recipes.controls.import.notInLibrary', {}) }}
                    </span>
                  </li>
                </ul>
              </div>

              <div
                v-if="saveError"
                class="rounded-[10px] border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger"
                data-testid="import-save-error"
              >
                {{ saveError }}
              </div>
            </div>
          </div>
        </div>

        <footer class="flex items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
          <template v-if="step === 'confirm'">
            <button
              type="button"
              class="h-9 rounded-lg border border-line-strong bg-surface px-4 text-[12.5px] font-medium text-ink hover:bg-hover"
              data-testid="import-cancel-btn"
              @click="emit('close')"
            >
              {{ t('common.actions.cancel', {}) }}
            </button>
            <button
              type="button"
              class="h-9 rounded-lg bg-accent px-4 text-[12.5px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              :disabled="saving || analyzing"
              data-testid="import-save-btn"
              @click="onSave"
            >
              {{ t('recipes.controls.import.saveRecipe', {}) }}
            </button>
          </template>
          <button
            v-else
            type="button"
            class="h-9 rounded-lg border border-line-strong bg-surface px-4 text-[12.5px] font-medium text-ink hover:bg-hover"
            data-testid="import-cancel-btn"
            @click="emit('close')"
          >
            {{ t('common.actions.cancel', {}) }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
