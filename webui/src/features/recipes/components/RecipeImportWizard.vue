<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { routerKey } from 'vue-router'
import { useQueryClient } from '@tanstack/vue-query'
import {
  Check,
  Film,
  FolderPlus,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Upload,
  X,
} from '@lucide/vue'
import FolderTree from '@/components/FolderTree.vue'
import { fetchLoraRoots, fetchUnifiedFolderNodes } from '@/api/lora'
import type { FolderNode } from '@/api/types'
import { t } from '@/i18n'
import { runtime } from '@/runtime/adapter'
import { readStorage, writeStorage } from '@/runtime/theme'
import { useUiStore } from '@/stores/ui'
import { NSFW_BLUR_PX, shouldBlurPreview } from '@/lib/nsfw'
import { restoreDialogTriggerFocus, trapDialogTab } from '@/lib/dialogFocus'
import { downloadPathTemplateFor, findDownloadRootOption, insertPastedUrls } from '@/features/download/downloadWizard'
import {
  analyzeImageFromUrl,
  analyzeLocalImagePath,
  analyzeUploadedImageFile,
  createRecipeSubfolder,
  listImageFilesInDirectory,
} from '../recipeApi'
import { runRecipeImportWithTasks } from '../recipeImportController'
import { importWizardState } from '../recipeImportState'
import { parseImportSourceLines } from '../recipeImportRunner'
import {
  aggregateMissingLoraRows,
  cleanRel,
  deriveRecipeTitleFromAnalysis,
  formatStrength,
  insertFolderNodeIntoTree,
  isLoraDownloadableMissing,
  loraDisplayName,
  isLoraInLibrary,
  joinLoRaRootAndRelative,
  loraDedupeKey,
  loraStrength,
  mergeTagLists,
} from '../recipeFormat'
import type {
  RecipeImportAnalysis,
  RecipeImportCandidate,
  RecipeImportJobSpec,
  RecipeLoraEntry,
  RecipeMatchingRecipe,
} from '../recipeTypes'
import RecipeDirectoryDialog from './RecipeDirectoryDialog.vue'

type StepKey = 'source' | 'review' | 'missing'

interface UploadedEntry {
  id: string
  file: File
}

const queryClient = useQueryClient()
const router = inject(routerKey, null)
const ui = useUiStore()
const previousActiveEl = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
  ? document.activeElement
  : null

const step = ref<StepKey>('source')
const visited = reactive(new Set<StepKey>(['source']))

const sourceText = ref(importWizardState.initialSourceText || '')
const sharedTags = ref('')
const skipNoMetadata = ref(false)
const skippedNoMetadataCount = ref(0)
const uploaded = ref<UploadedEntry[]>([])
const sourceErrors = ref<string[]>([])
const analyzing = ref(false)
const analyzedDone = ref(0)
const analyzeTotal = ref(0)
const submitBusy = ref(false)

const candidates = ref<RecipeImportCandidate[]>([])
const reviewAttempted = ref(false)
const downloadMissing = ref(false)

/* Missing LoRA selection (Step 3) */
const selectedMissingKeys = ref<Set<string>>(new Set())

/* LoRA location on Step 3 */
const loraRoots = ref<string[]>([])
const loraRoot = ref('')
const loraSubfolder = ref('')
const LORA_USE_DEFAULT_PATH_KEY = 'use_default_path_loras'
const loraUseDefaultPath = ref(readStoredLoraUseDefaultPath())
const loraFolderNodes = ref<FolderNode[]>([])
const loraExpanded = ref<Set<string>>(new Set())
const loraFolderTreeRef = ref<InstanceType<typeof FolderTree> | null>(null)
const loraNewFolderOpen = ref(false)
const loraNewFolderName = ref('')
const loraNewFolderBusy = ref(false)
const loraFolderError = ref('')

const dirDialogOpen = ref(false)
const dirDialogInitial = ref('')

const uploadInputEl = ref<HTMLInputElement | null>(null)
const sourceTextareaEl = ref<HTMLTextAreaElement | null>(null)
const initialFolder = importWizardState.initialFolder || ''

const analysisCache = new Map<string, RecipeImportAnalysis>()
const fileCache = new Map<string, RecipeImportAnalysis>()

function sharedTagList(): string[] {
  return sharedTags.value.split(',').map((s) => s.trim()).filter(Boolean)
}

const enabledCandidates = computed(() => candidates.value.filter((c) => c.enabled))
const missingRows = computed(() => aggregateMissingLoraRows(enabledCandidates.value))
const downloadableRows = computed(() => missingRows.value.filter((r) => !r.deleted && r.downloadable))
const uniqueMissingCount = computed(() => downloadableRows.value.length)

const showMissingStep = computed(() => downloadMissing.value && uniqueMissingCount.value > 0)

const visibleSteps = computed<Array<{ key: StepKey; label: string; testId: string }>>(() => {
  const list = [
    { key: 'source' as StepKey, label: t('webui.recipes.importWizard.stepSource', {}), testId: 'import-step-source' },
    { key: 'review' as StepKey, label: t('webui.recipes.importWizard.stepReview', {}), testId: 'import-step-review' },
  ]
  if (showMissingStep.value) {
    list.push({ key: 'missing' as StepKey, label: t('webui.recipes.importWizard.stepMissing', {}), testId: 'import-step-missing' })
  }
  return list
})

const currentStepIndex = computed(() => Math.max(0, visibleSteps.value.findIndex((s) => s.key === step.value)))

watch(downloadMissing, (on) => {
  if (!on && step.value === 'missing') step.value = 'review'
})

const allLoRAChecked = computed(() => {
  if (!downloadableRows.value.length) return false
  return downloadableRows.value.every((r) => selectedMissingKeys.value.has(r.key))
})

const selectedLoraCount = computed(() => downloadableRows.value.filter((r) => selectedMissingKeys.value.has(r.key)).length)

watch(downloadableRows, (rows, prev) => {
  const prevKeys = new Set((prev || []).map((r) => r.key))
  const next = new Set<string>()
  for (const row of rows) {
    if (row.deleted) continue
    if (!prevKeys.has(row.key) || selectedMissingKeys.value.has(row.key)) next.add(row.key)
  }
  selectedMissingKeys.value = next
})

const reviewHasEmptyTitle = computed(() => enabledCandidates.value.some((c) => !c.title.trim()))

const sourceParsed = computed(() => parseImportSourceLines(sourceText.value))
const hasSourceSyntaxError = computed(() => sourceParsed.value.some((entry) => entry.type === null))
const hasAnySource = computed(() => sourceParsed.value.some((entry) => entry.type !== null) || uploaded.value.length > 0)
const sourceNextDisabled = computed(() => analyzing.value || (!sourceText.value.trim() && !uploaded.value.length))

function goToVisitedStep(key: StepKey): void {
  if (step.value === key) return
  if (!visited.has(key) || submitBusy.value) return
  step.value = key
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  const runners = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift()!
      await worker(item)
    }
  })
  await Promise.all(runners)
}

function normalizeMatchingRecipes(raw: unknown): RecipeMatchingRecipe[] {
  if (!Array.isArray(raw)) return []
  const out: RecipeMatchingRecipe[] = []
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) out.push({ title: item.trim() })
    else if (item && typeof item === 'object') out.push(item as RecipeMatchingRecipe)
  }
  return out
}

function analysisHasMeta(analysis: RecipeImportAnalysis): boolean {
  return Boolean(analysis.loras?.length) || Object.keys(analysis.gen_params || {}).length > 0
}

function buildCandidate(
  key: string,
  sourceKey: string,
  sourceType: 'url' | 'path' | 'upload',
  source: string,
  analysis: RecipeImportAnalysis,
  uploadFile?: File,
  uploadName = '',
): RecipeImportCandidate {
  const tags = mergeTagLists(analysis.tags)
  const matchingRecipes = normalizeMatchingRecipes(analysis.matching_recipes)
  const baseModel = typeof analysis.base_model === 'string' ? analysis.base_model : ''
  const hasMeta = analysisHasMeta(analysis)

  return {
    key,
    sourceKey,
    sourceType,
    source,
    uploadFile,
    previewUrl: '',
    analysis,
    title: deriveRecipeTitleFromAnalysis(analysis as Record<string, unknown>, source, uploadName),
    tags,
    baseModel,
    enabled: !(skipNoMetadata.value && !hasMeta),
    duplicate: Array.isArray(analysis.matching_recipes) && analysis.matching_recipes.length > 0,
    matchingRecipes,
  }
}

/* Local blob previews for uploads: backend intentionally omits image_base64 on upload analysis. */
const objectUrlCache = new Map<File, string>()

function objectUrlFor(file: File): string {
  let url = objectUrlCache.get(file)
  if (!url && typeof URL.createObjectURL === 'function') {
    url = URL.createObjectURL(file)
    objectUrlCache.set(file, url)
  }
  return url || ''
}

function revokeObjectUrls(): void {
  if (typeof URL.revokeObjectURL === 'function') {
    for (const url of objectUrlCache.values()) URL.revokeObjectURL(url)
  }
  objectUrlCache.clear()
}

function candidateThumb(c: RecipeImportCandidate): string {
  if (c.analysis.is_video) return ''
  if (c.uploadFile) return objectUrlFor(c.uploadFile)
  const b64 = c.analysis.image_base64
  if (b64) {
    if (b64.startsWith('data:')) return b64
    return `data:image/jpeg;base64,${b64}`
  }
  if (c.sourceType === 'path') return `${runtime.url('/api/lm/previews')}?path=${encodeURIComponent(c.source)}`
  return ''
}

function candidateMediaStyle(c: RecipeImportCandidate): { filter: string; transform: string } | undefined {
  return shouldBlurPreview(c.analysis.preview_nsfw_level, ui.settings)
    ? { filter: `blur(${NSFW_BLUR_PX.thumb}px)`, transform: 'scale(1.1)' }
    : undefined
}

function hasResourcePanel(c: RecipeImportCandidate): boolean {
  return (c.analysis.loras || []).length > 0
}

function candidateTotalLoras(c: RecipeImportCandidate): number {
  return (c.analysis.loras || []).length
}

function candidateInLibraryLoras(c: RecipeImportCandidate): number {
  return (c.analysis.loras || []).filter((l) => isLoraInLibrary(l)).length
}

function resourceStatusText(entry: { inLibrary?: boolean; isDeleted?: boolean; existsLocally?: boolean }): string {
  if (entry.isDeleted) return t('recipes.resources.deleted', {})
  if (isLoraInLibrary(entry)) return t('recipes.resources.inLibrary', {})
  return t('recipes.resources.notInLibrary', {})
}

function resourceStatusBadgeClass(entry: { inLibrary?: boolean; existsLocally?: boolean; isDeleted?: boolean }): string {
  if (entry.isDeleted) return 'lm-badge lm-badge-muted shrink-0'
  if (isLoraInLibrary(entry)) return 'lm-badge lm-badge-library shrink-0'
  return 'lm-badge shrink-0 border-amber/40 bg-amber/15 text-amber'
}

function resourceStatusIsLibrary(entry: { inLibrary?: boolean; existsLocally?: boolean; isDeleted?: boolean }): boolean {
  return !entry.isDeleted && isLoraInLibrary(entry)
}

function resourceLocalPathTitle(entry: { localPath?: string }): string | undefined {
  return entry.localPath ? entry.localPath : undefined
}

function candidateVideoUrl(c: RecipeImportCandidate): string {
  if (!c.analysis.is_video) return ''
  if (c.uploadFile) return objectUrlFor(c.uploadFile)
  const b64 = c.analysis.image_base64
  if (!b64) return ''
  if (b64.startsWith('data:')) return b64
  const mime = String(c.analysis.extension || '').toLowerCase() === '.webm' ? 'video/webm' : 'video/mp4'
  return `data:${mime};base64,${b64}`
}

const openDuplicateKeys = reactive(new Set<string>())

function toggleDuplicateList(key: string): void {
  if (openDuplicateKeys.has(key)) openDuplicateKeys.delete(key)
  else openDuplicateKeys.add(key)
}

function duplicateMetaText(m: RecipeMatchingRecipe): string {
  const parts: string[] = []
  const ts = m.modified || m.created_date
  if (ts) parts.push(new Date(ts * 1000).toLocaleDateString())
  if (m.lora_count) parts.push(t('recipes.controls.import.loraCount', { count: m.lora_count }))
  return parts.join(' · ')
}

function openExistingRecipe(id?: string): void {
  if (!id) return
  importWizardState.close()
  if (router) void router.push({ name: 'recipes', query: { model: id } }).catch(() => {})
}

function analysisPayloadError(analysis: RecipeImportAnalysis): string {
  const raw = (analysis as Record<string, unknown>).error
  return typeof raw === 'string' && raw.trim() ? raw.trim() : ''
}

async function onSourceNext(): Promise<void> {
  sourceErrors.value = []
  skippedNoMetadataCount.value = 0
  if (!hasAnySource.value) {
    sourceErrors.value = [t('recipes.controls.import.errors.enterUrlOrPath', {})]
    return
  }
  const parsed = sourceParsed.value
  if (hasSourceSyntaxError.value) {
    const errorText = t('recipes.controls.import.errors.invalidInputFormat', {})
    sourceErrors.value = parsed
      .filter((entry) => entry.type === null)
      .map((entry) => {
        const params = { line: entry.line, error: errorText }
        return t('webui.recipes.importWizard.analyzeLineError', params)
      })
    return
  }

  const validLines = parsed.filter((entry) => entry.type !== null)
  const uploadItems = uploaded.value.map((u) => ({ id: u.id, file: u.file }))
  analyzeTotal.value = validLines.length + uploadItems.length
  analyzedDone.value = 0
  analyzing.value = true

  const prevBySourceKey = new Map(candidates.value.map((c) => [c.sourceKey, c]))
  const built: Array<{ candidate?: RecipeImportCandidate; error?: string; skipped?: boolean }> = new Array(analyzeTotal.value)
  const failures: Array<{ source: string; error: string }> = []

  const work: Array<() => Promise<void>> = []
  const lineKeyCounts = new Map<string, number>()
  validLines.forEach((entry, i) => {
    const seenCount = lineKeyCounts.get(entry.text) || 0
    lineKeyCounts.set(entry.text, seenCount + 1)
    const sourceKey = seenCount === 0 ? entry.text : `${entry.text}#${seenCount + 1}`
    work.push(async () => {
      try {
        let analysis = analysisCache.get(entry.text)
        if (!analysis) {
          analysis = entry.type === 'url'
            ? await analyzeImageFromUrl(entry.text)
            : await analyzeLocalImagePath(entry.text)
          analysisCache.set(entry.text, analysis)
        }
        const analysisError = analysisPayloadError(analysis)
        if (analysisError) {
          failures.push({ source: entry.text, error: analysisError })
          built[i] = { error: analysisError }
        } else {
          const hasMeta = analysisHasMeta(analysis)
          if (skipNoMetadata.value && !hasMeta) {
            built[i] = { skipped: true }
            skippedNoMetadataCount.value++
          } else {
            built[i] = {
              candidate: buildCandidate(
                `src-${i}-${entry.text}`,
                sourceKey,
                entry.type || 'path',
                entry.text,
                analysis,
              ),
            }
          }
        }
      } catch (error) {
        const msg = (error as Error)?.message || ''
        failures.push({ source: entry.text, error: msg })
        built[i] = { error: msg }
      } finally {
        analyzedDone.value++
      }
    })
  })
  uploadItems.forEach((item, idx) => {
    const file = item.file
    const pos = validLines.length + idx
    work.push(async () => {
      try {
        const fKey = `${file.name}:${file.size}:${file.lastModified}`
        let analysis = fileCache.get(fKey)
        if (!analysis) {
          analysis = await analyzeUploadedImageFile(file)
          fileCache.set(fKey, analysis)
        }
        const analysisError = analysisPayloadError(analysis)
        if (analysisError) {
          failures.push({ source: file.name, error: analysisError })
          built[pos] = { error: analysisError }
        } else {
          const hasMeta = analysisHasMeta(analysis)
          if (skipNoMetadata.value && !hasMeta) {
            built[pos] = { skipped: true }
            skippedNoMetadataCount.value++
          } else {
            built[pos] = {
              candidate: buildCandidate(`upload-${pos}-${file.name}`, item.id, 'upload', file.name, analysis, file, file.name),
            }
          }
        }
      } catch (error) {
        const msg = (error as Error)?.message || ''
        failures.push({ source: file.name, error: msg })
        built[pos] = { error: msg }
      } finally {
        analyzedDone.value++
      }
    })
  })

  try {
    await runPool(work, 4, async (fn) => fn())
  } finally {
    analyzing.value = false
  }

  if (failures.length) {
    sourceErrors.value = failures.map(({ source, error }) =>
      t('webui.recipes.importWizard.sourceAnalyzeFailed', { source, error }),
    )
  }
  const freshCandidates = built
    .map((b) => b?.candidate)
    .filter((c): c is RecipeImportCandidate => Boolean(c))
  // Re-analyzing after Back keeps user edits (title, tags, Include) for sources still present.
  candidates.value = freshCandidates.map((fresh) => {
    const prev = prevBySourceKey.get(fresh.sourceKey)
    if (!prev) return fresh
    return { ...fresh, title: prev.title, enabled: prev.enabled }
  })

  if (!candidates.value.length) {
    if (!sourceErrors.value.length) sourceErrors.value = [t('recipes.controls.import.errors.invalidInputFormat', {})]
    return
  }
  downloadMissing.value = false
  reviewAttempted.value = false
  step.value = 'review'
  visited.add('review')
}

function onSourcePaste(event: ClipboardEvent): void {
  const pasted = event.clipboardData?.getData('text') || ''
  // Intercept URL pastes only so local paths containing spaces are not split on whitespace.
  if (!/^https?:\/\//i.test(pasted.trim())) return
  const el = sourceTextareaEl.value
  const start = el ? el.selectionStart : sourceText.value.length
  const end = el ? el.selectionEnd : sourceText.value.length
  const next = insertPastedUrls(sourceText.value, start, end, pasted)
  event.preventDefault()
  sourceText.value = next.value
  sourceErrors.value = []
  if (el) {
    el.value = next.value
    el.setSelectionRange(next.caret, next.caret)
  }
  void nextTick(() => {
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(next.caret, next.caret)
  })
}

function onFilesPicked(event: Event): void {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  for (const file of files) {
    uploaded.value.push({ id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`, file })
  }
  input.value = ''
}

function removeUploaded(id: string): void {
  uploaded.value = uploaded.value.filter((u) => u.id !== id)
}

async function onDirectoryChosen(path: string, recursive: boolean): Promise<void> {
  try {
    const files = await listImageFilesInDirectory(path, recursive)
    const existing = new Set(sourceText.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
    const added: string[] = []
    for (const f of files) {
      if (!existing.has(f)) {
        existing.add(f)
        added.push(f)
      }
    }
    sourceText.value = [...Array.from(existing)].join('\n')
  } catch (error) {
    const params = { source: path, error: (error as Error)?.message || '' }
    sourceErrors.value = [t('webui.recipes.importWizard.sourceAnalyzeFailed', params)]
  }
}

/* Missing LoRA selection & LoRA folder location */
function toggleMissingRow(key: string): void {
  const next = new Set(selectedMissingKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selectedMissingKeys.value = next
}

function toggleAllMissing(): void {
  if (allLoRAChecked.value) {
    selectedMissingKeys.value = new Set()
  } else {
    const next = new Set<string>()
    for (const row of downloadableRows.value) next.add(row.key)
    selectedMissingKeys.value = next
  }
}

const loraRootName = computed(() => {
  const clean = loraRoot.value.replace(/\\/g, '/').replace(/\/+$/, '')
  return clean.split('/').pop() || clean
})

function readStoredLoraUseDefaultPath(): boolean {
  const raw = readStorage(LORA_USE_DEFAULT_PATH_KEY)
  if (raw === null) return false
  const normalized = raw.trim().toLowerCase()
  return normalized === 'true' || normalized === '1'
}

function toggleLoraUseDefaultPath(): void {
  loraUseDefaultPath.value = !loraUseDefaultPath.value
  writeStorage(LORA_USE_DEFAULT_PATH_KEY, loraUseDefaultPath.value ? 'true' : 'false')
  if (loraUseDefaultPath.value) {
    loraNewFolderOpen.value = false
    loraNewFolderName.value = ''
  }
}

const loraDefaultTemplate = computed(() => {
  const settings = (ui.settings || {}) as Record<string, unknown>
  return downloadPathTemplateFor('lora', settings.download_path_templates)
})

const targetDirPreview = computed(() => {
  const rel = loraUseDefaultPath.value ? loraDefaultTemplate.value : loraSubfolder.value
  return joinLoRaRootAndRelative(loraRoot.value, rel)
})

async function loadLoraLocationData(): Promise<void> {
  try {
    const [rootsRes, tree] = await Promise.all([fetchLoraRoots(), fetchUnifiedFolderNodes()])
    loraRoots.value = rootsRes.roots || []
    if (!loraRoot.value && loraRoots.value.length) {
      loraRoot.value = findDownloadRootOption(loraRoots.value, ui.settings.default_lora_root) || loraRoots.value[0]!
    }
    loraFolderNodes.value = tree
  } catch {
    loraRoots.value = []
  }
}

watch(loraRoot, () => {
  loraSubfolder.value = ''
})

async function onCreateLoraSubfolder(): Promise<void> {
  const name = loraNewFolderName.value.trim().replace(/^\/+|\/+$/g, '')
  if (!name || !loraRoot.value || loraNewFolderBusy.value) return
  loraNewFolderBusy.value = true
  loraFolderError.value = ''
  try {
    const absParent = joinLoRaRootAndRelative(loraRoot.value, loraSubfolder.value)
    await createRecipeSubfolder(absParent, name)
    const targetRel = loraSubfolder.value ? `${loraSubfolder.value}/${name}` : name
    loraNewFolderName.value = ''
    loraNewFolderOpen.value = false
    loraFolderNodes.value = insertFolderNodeIntoTree(loraFolderNodes.value, targetRel)
    loraSubfolder.value = targetRel
    loraFolderTreeRef.value?.reveal(targetRel)
    fetchUnifiedFolderNodes()
      .then((fresh) => {
        loraFolderNodes.value = insertFolderNodeIntoTree(fresh, targetRel)
        loraFolderTreeRef.value?.reveal(targetRel)
      })
      .catch(() => {})
  } catch (error) {
    loraFolderError.value = (error as Error)?.message || ''
  } finally {
    loraNewFolderBusy.value = false
  }
}

function formatBytesShort(bytes: number): string {
  if (!bytes) return ''
  const mb = bytes / (1024 * 1024)
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(0)} MB`
}

function selectedMissingLorasForCandidate(c: RecipeImportCandidate): RecipeLoraEntry[] {
  return (c.analysis.loras || []).filter(
    (lora) => isLoraDownloadableMissing(lora) && selectedMissingKeys.value.has(loraDedupeKey(lora)),
  )
}

const primaryReviewIsNext = computed(() => showMissingStep.value)

function onReviewPrimary(event?: MouseEvent): void {
  if (event && event.detail > 1) return
  reviewAttempted.value = true
  if (!enabledCandidates.value.length || reviewHasEmptyTitle.value) return
  if (primaryReviewIsNext.value) {
    loraUseDefaultPath.value = readStoredLoraUseDefaultPath()
    step.value = 'missing'
    visited.add('missing')
    if (!loraRoot.value) void loadLoraLocationData()
    return
  }
  submitImport(false)
}

function submitImport(withDownloads: boolean): void {
  reviewAttempted.value = true
  if (!enabledCandidates.value.length || reviewHasEmptyTitle.value || submitBusy.value) return
  if (withDownloads && selectedLoraCount.value > 0 && !loraRoot.value) return
  submitBusy.value = true
  const jobs: RecipeImportJobSpec[] = enabledCandidates.value.map((c) => ({
    candidateKey: c.key,
    sourceType: c.sourceType,
    source: c.source,
    uploadFile: c.uploadFile,
    title: c.title.trim(),
    tags: mergeTagLists(c.tags, sharedTagList()),
    analysis: c.analysis,
    downloadSelectedLoras: withDownloads ? selectedMissingLorasForCandidate(c) : [],
    loraRoot: loraRoot.value,
    loraRelativePath: loraSubfolder.value,
    loraUseDefaultPath: loraUseDefaultPath.value,
  }))
  // Close wizard immediately (single fact per screen; results land in TaskDock / summary).
  importWizardState.close()
  void runRecipeImportWithTasks(jobs, () => {
    void queryClient.invalidateQueries({ queryKey: ['recipes'] })
  }).finally(() => {
    submitBusy.value = false
  })
}

const backLabel = computed(() => t('common.actions.back', {}))

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (event.defaultPrevented || event.isComposing || dirDialogOpen.value) return
    if (loraNewFolderOpen.value) {
      loraNewFolderOpen.value = false
      loraNewFolderName.value = ''
      return
    }
    event.preventDefault()
    event.stopPropagation()
    importWizardState.close()
    return
  }
  if (event.key === 'Tab') {
    trapDialogTab(document.querySelector<HTMLElement>('[data-testid="recipe-import-wizard"]'), event)
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void loadLoraLocationData()
  void nextTick(() => {
    document.querySelector<HTMLTextAreaElement>('[data-testid="import-source-textarea"]')?.focus({ preventScroll: true })
  })
})
watch(
  () => importWizardState.open,
  (isOpen, wasOpen) => {
    if (!isOpen && wasOpen) restoreDialogTriggerFocus(previousActiveEl, '[data-testid="toolbar-import"]')
  },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  revokeObjectUrls()
  restoreDialogTriggerFocus(previousActiveEl, '[data-testid="toolbar-import"]')
})

const hairlineBtnClass = 'inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink-soft transition hover:bg-hover hover:text-ink disabled:opacity-50'
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[122] grid place-items-center p-4 backdrop-blur-[2px]"
      style="background: var(--lm-overlay)"
      data-testid="recipe-import-overlay"
      @pointerdown.self="!submitBusy && importWizardState.close()"
    >
      <div
        role="dialog"
        aria-modal="true"
        data-state="open"
        :aria-label="t('webui.recipes.importWizard.title', {})"
        data-testid="recipe-import-wizard"
        class="flex max-h-[92vh] w-[min(880px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-sheet text-ink shadow-[var(--lm-menu-shadow)]"
      >
        <!-- Header + Stepper -->
        <div class="border-b border-line px-5 pb-4 pt-4">
          <div class="flex items-center justify-between">
            <h2 class="m-0 lm-t-h2 font-semibold text-ink-strong">{{ t('webui.recipes.importWizard.title', {}) }}</h2>
            <button
              type="button"
              class="rounded-md p-1 text-ink-soft hover:bg-hover hover:text-ink"
              :aria-label="t('common.actions.close', {})"
              data-testid="import-wizard-close"
              @click="importWizardState.close()"
            >
              <X :size="16" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>

          <ol class="mt-3 flex items-center gap-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2" data-testid="import-wizard-stepper">
            <template v-for="(s, idx) in visibleSteps" :key="s.key">
              <li :data-testid="s.testId" class="flex min-w-0 items-center gap-1.5">
                <button
                  v-if="idx < currentStepIndex"
                  type="button"
                  class="flex min-w-0 items-center gap-1.5 text-left"
                  @click="goToVisitedStep(s.key)"
                >
                      <span class="flex size-5 flex-none items-center justify-center rounded-full bg-success/15 text-success" aria-hidden="true"><Check :size="12" :stroke-width="2" /></span>
                  <span class="hidden whitespace-nowrap text-xs text-ink-soft sm:inline">{{ s.label }}</span>
                </button>
                <div v-else class="flex min-w-0 items-center gap-1.5">
                  <span
                    v-if="step === s.key"
                    class="flex size-5 flex-none items-center justify-center rounded-full bg-accent lm-t-micro font-semibold text-accent-ink"
                  >{{ idx + 1 }}</span>
                  <span
                    v-else
                    class="flex size-5 flex-none items-center justify-center rounded-full bg-surface-3 lm-t-micro font-medium text-muted"
                  >{{ idx + 1 }}</span>
                  <span
                    class="hidden whitespace-nowrap text-xs sm:inline"
                    :class="step === s.key ? 'font-semibold text-ink' : 'text-muted'"
                  >{{ s.label }}</span>
                </div>
              </li>
              <li v-if="idx < visibleSteps.length - 1" aria-hidden="true" class="h-px min-w-4 flex-1 bg-line" />
            </template>
          </ol>
        </div>

        <!-- Body -->
        <div class="min-h-[260px] flex-1 overflow-y-auto px-5 py-4">
          <!-- Step 1: Source -->
          <div v-if="step === 'source'" class="space-y-4" data-testid="import-source-step">
            <div>
              <div class="mb-2 flex items-center justify-between">
                <label for="import-source-input" class="lm-t-label font-medium text-ink">{{ t('webui.recipes.importWizard.sourceLabel', {}) }}</label>
                <span
                  class="inline-flex items-center text-muted"
                  :title="t('webui.recipes.importWizard.sourceTip', {})"
                  :aria-label="t('webui.recipes.importWizard.sourceInfoAria', {})"
                >
                  <Info :size="14" :stroke-width="1.8" aria-hidden="true" />
                </span>
              </div>
              <textarea
                id="import-source-input"
                ref="sourceTextareaEl"
                v-model="sourceText"
                rows="5"
                class="w-full resize-y rounded-xl border border-line bg-surface px-3 py-2.5 font-mono text-xs leading-relaxed text-ink outline-none transition placeholder:text-muted focus:border-accent-border"
                :class="sourceErrors.length ? 'border-danger/60' : ''"
                :placeholder="t('webui.recipes.importWizard.sourcePlaceholder', {})"
                data-testid="import-source-textarea"
                @input="sourceErrors = []"
                @paste="onSourcePaste"
              />
              <ul v-if="sourceErrors.length" class="mt-2 space-y-1" role="alert" data-testid="import-source-errors">
                <li v-for="(err, i) in sourceErrors" :key="i" class="m-0 list-none break-words text-xs text-danger" data-testid="import-source-error">{{ err }}</li>
              </ul>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <button type="button" :class="hairlineBtnClass" data-testid="import-upload-btn" @click="uploadInputEl?.click()">
                <Upload :size="14" :stroke-width="1.8" aria-hidden="true" />
                <span>{{ t('webui.recipes.importWizard.uploadImages', {}) }}</span>
              </button>
              <button type="button" :class="hairlineBtnClass" data-testid="import-choose-folder-btn" @click="dirDialogInitial = initialFolder; dirDialogOpen = true">
                <FolderOpen :size="14" :stroke-width="1.8" aria-hidden="true" />
                <span>{{ t('webui.recipes.importWizard.chooseFolder', {}) }}</span>
              </button>
              <input ref="uploadInputEl" type="file" multiple accept="image/*,video/*" class="hidden" data-testid="import-upload-input" @change="onFilesPicked" />
            </div>

            <div v-if="uploaded.length" class="flex flex-wrap gap-2" data-testid="import-upload-chips">
              <span
                v-for="u in uploaded"
                :key="u.id"
                class="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-2 font-mono lm-t-micro text-ink"
              >
                <span class="max-w-[220px] truncate">{{ u.file.name }}</span>
                <button type="button" class="text-muted hover:text-ink" :aria-label="t('common.actions.remove', {})" @click="removeUploaded(u.id)">
                  <X :size="12" :stroke-width="2" aria-hidden="true" />
                </button>
              </span>
            </div>

            <!-- Hairline divider then shared Tags + Skip switch -->
            <div class="divide-y divide-line rounded-xl border border-line px-4">
              <div class="py-3">
                <div class="mb-1.5 flex items-center justify-between">
                  <span class="text-xs font-medium text-ink-soft">{{ t('webui.recipes.tagsLabel', {}) }}</span>
                </div>
                <input
                  v-model="sharedTags"
                  type="text"
                  class="h-9 w-full rounded-lg border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent-border"
                  :placeholder="t('webui.recipes.importWizard.sharedTagsPlaceholder', {})"
                  :aria-label="t('webui.recipes.tagsLabel', {})"
                  data-testid="import-shared-tags-input"
                />
              </div>
              <div class="flex items-center justify-between gap-3 py-3">
                <span class="text-xs text-ink">{{ t('recipes.batchImport.skipNoMetadata', {}) }}</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="skipNoMetadata ? 'true' : 'false'"
                  class="relative h-[17px] w-[30px] flex-none rounded-full border transition-colors"
                  :class="skipNoMetadata ? 'border-accent bg-accent' : 'border-line-strong bg-surface-3'"
                  data-testid="import-skip-no-metadata-switch"
                  @click="skipNoMetadata = !skipNoMetadata"
                >
                  <span class="absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform" :class="skipNoMetadata ? 'translate-x-[13px]' : ''" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <!-- Step 2: Review -->
          <div v-else-if="step === 'review'" class="space-y-3" data-testid="import-review-step">
            <div
              v-if="sourceErrors.length"
              class="rounded-xl border border-danger/40 bg-danger/10 p-2.5 text-xs text-danger"
              role="alert"
              data-testid="import-review-errors"
            >
              <p v-for="(err, idx) in sourceErrors" :key="idx" class="m-0 break-words" :class="idx > 0 ? 'mt-0.5' : ''">{{ err }}</p>
            </div>
            <p v-if="skippedNoMetadataCount > 0" class="m-0 px-1 text-xs text-muted" data-testid="import-review-skipped-no-metadata">{{ t('webui.recipes.importWizard.skippedNoMetadataCount', { count: skippedNoMetadataCount }) }}</p>
            <ul class="grid grid-cols-1 gap-2.5" data-testid="import-review-list">
              <li
                v-for="c in candidates"
                :key="c.key"
                class="rounded-xl border p-3.5 transition-opacity"
                :class="c.enabled ? 'border-line bg-surface' : 'border-dashed border-line-strong bg-surface-2/50 opacity-60'"
                data-testid="import-review-card"
                :data-enabled="c.enabled ? 'true' : 'false'"
              >
                <div
                  class="grid grid-cols-1 items-start gap-3"
                  :class="hasResourcePanel(c) ? 'md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] md:gap-4' : ''"
                >
                  <div class="flex items-start gap-3">
                    <!-- Thumb -->
                    <div class="relative h-[96px] w-[74px] flex-none overflow-hidden rounded-lg border border-line bg-surface-2">
                      <img v-if="candidateThumb(c)" :src="candidateThumb(c)" :style="candidateMediaStyle(c)" :alt="c.title" data-testid="import-review-thumb" class="h-full w-full object-cover" />
                      <video v-else-if="candidateVideoUrl(c)" :src="candidateVideoUrl(c)" :style="candidateMediaStyle(c)" muted playsinline preload="metadata" class="h-full w-full object-cover" />
                      <div v-else class="grid h-full w-full place-items-center text-muted">
                        <Film v-if="c.analysis.is_video" :size="20" :stroke-width="1.8" aria-hidden="true" />
                        <ImageIcon v-else :size="20" :stroke-width="1.8" aria-hidden="true" />
                      </div>
                    </div>

                    <!-- Main fields -->
                    <div class="min-w-0 flex-1 space-y-1.5">
                      <div class="flex items-center justify-between gap-2">
                        <label :for="`import-title-${c.key}`" class="lm-t-micro text-ink-soft">{{ t('recipes.controls.import.recipeName', {}) }}</label>
                        <button
                          type="button"
                          role="switch"
                          :aria-checked="c.enabled ? 'true' : 'false'"
                          :aria-label="t('webui.download.wizard.includeLabel', {})"
                          :title="t('webui.download.wizard.includeLabel', {})"
                          class="relative h-[17px] w-[30px] flex-none rounded-full border transition-colors"
                          :class="c.enabled ? 'border-accent bg-accent' : 'border-line-strong bg-surface-3'"
                          :data-testid="`import-include-switch-${c.key}`"
                          @click="c.enabled = !c.enabled"
                        >
                          <span class="absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform" :class="c.enabled ? 'translate-x-[13px]' : ''" aria-hidden="true" />
                        </button>
                      </div>
                      <input
                        :id="`import-title-${c.key}`"
                        v-model="c.title"
                        type="text"
                        :disabled="!c.enabled"
                        :title="c.title"
                        :placeholder="t('recipes.controls.import.recipeNamePlaceholder', {})"
                        :class="reviewAttempted && c.enabled && !c.title.trim() ? 'border-danger' : 'border-line'"
                        class="h-8 w-full min-w-0 rounded-md border bg-ground px-2 text-xs font-medium text-ink outline-none focus:border-accent-border"
                        :data-testid="`import-title-input-${c.key}`"
                      />
                      <p
                        v-if="reviewAttempted && c.enabled && !c.title.trim()"
                        class="m-0 lm-t-micro text-danger"
                        role="alert"
                        :data-testid="`import-title-error-${c.key}`"
                      >{{ t('webui.recipes.importWizard.titleRequired', {}) }}</p>

                      <div v-if="c.baseModel || candidateTotalLoras(c) > 0 || c.duplicate || c.tags.length" class="flex flex-wrap items-center gap-1.5 lm-t-micro text-muted">
                        <span v-if="c.baseModel" class="truncate">{{ c.baseModel }}</span>
                        <template v-if="candidateTotalLoras(c) > 0">
                          <span v-if="c.baseModel" aria-hidden="true">·</span>
                          <span :class="candidateInLibraryLoras(c) < candidateTotalLoras(c) ? 'text-amber' : ''">{{ t('recipes.controls.import.loraCountInfo', { existing: candidateInLibraryLoras(c), total: candidateTotalLoras(c) }) }}</span>
                        </template>
                        <button
                          v-if="c.duplicate"
                          type="button"
                          class="lm-badge lm-badge-muted shrink-0 transition hover:border-line-strong hover:text-ink"
                          :aria-expanded="openDuplicateKeys.has(c.key) ? 'true' : 'false'"
                          :title="t('recipes.controls.import.duplicateRecipesDescription', {})"
                          :data-testid="`import-duplicate-toggle-${c.key}`"
                          @click="toggleDuplicateList(c.key)"
                          >{{ t('webui.recipes.duplicateChip', {}) }}<span v-if="c.matchingRecipes.length" class="ml-1 font-mono">{{ c.matchingRecipes.length }}</span></button>
                        <span v-for="tag in c.tags" :key="tag" class="inline-flex items-center rounded bg-surface-2 px-1.5 py-0.5 text-ink-soft">{{ tag }}</span>
                      </div>
                    </div>
                  </div>

                  <!-- Recipe LoRAs status only; checkpoint/diffusion model stays in metadata like Classic -->
                  <div
                    v-if="hasResourcePanel(c)"
                    class="space-y-1 self-start rounded-lg border border-line bg-surface-2/40 px-2.5 py-2"
                    :data-testid="`import-resource-list-${c.key}`"
                  >
                    <div class="max-h-40 space-y-0.5 overflow-y-auto">
                      <div
                        v-for="(l, lIdx) in (c.analysis.loras || [])"
                        :key="lIdx"
                        class="flex items-center gap-2 rounded px-1.5 py-0.5"
                        :class="l.isDeleted ? 'opacity-55' : ''"
                        :data-testid="`import-lora-row-${c.key}-${lIdx}`"
                      >
                        <span class="min-w-0 flex-1 truncate lm-t-micro text-ink" :title="loraDisplayName(l)">{{ loraDisplayName(l) }}</span>
                        <span class="w-9 shrink-0 text-right font-mono lm-t-micro tabular-nums text-muted">{{ formatStrength(loraStrength(l)) }}</span>
                        <span v-if="l.isEarlyAccess && !resourceStatusIsLibrary(l) && !l.isDeleted" class="lm-badge lm-badge-ea shrink-0">{{ t('recipes.controls.import.earlyAccess', {}) }}</span>
                        <span
                          :class="resourceStatusBadgeClass(l)"
                          :title="resourceStatusIsLibrary(l) ? resourceLocalPathTitle(l) : undefined"
                          :data-testid="`import-lora-status-${c.key}-${lIdx}`"
                        >{{ resourceStatusText(l) }}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Expandable matching existing recipes (Classic duplicate details) -->
                <div
                  v-if="c.duplicate && openDuplicateKeys.has(c.key)"
                  class="mt-3 rounded-lg border border-line bg-surface-2/40 p-2"
                  :data-testid="`import-duplicate-list-${c.key}`"
                >
                  <p class="m-0 px-1 pb-1.5 text-xs text-muted">{{ t('recipes.controls.import.duplicateRecipesDescription', {}) }}</p>
                  <div class="flex flex-col gap-0.5">
                    <a
                      v-for="(m, mIdx) in c.matchingRecipes"
                      :key="m.id || mIdx"
                      :href="m.id ? runtime.url(`/recipes?model=${encodeURIComponent(m.id)}`) : '#'"
                      class="flex items-center gap-2.5 rounded-md px-1.5 py-1 hover:bg-hover"
                      :data-testid="`import-duplicate-item-${c.key}`"
                      @click.prevent="openExistingRecipe(m.id)"
                    >
                      <img v-if="m.file_url" :src="runtime.mediaUrl(m.file_url)" :alt="m.title || ''" class="size-9 flex-none rounded object-cover" />
                      <div class="min-w-0 flex-1">
                        <div class="truncate text-xs font-medium text-ink">{{ m.title || t('webui.recipes.duplicateChip', {}) }}</div>
                        <div v-if="duplicateMetaText(m)" class="text-xs text-muted">{{ duplicateMetaText(m) }}</div>
                      </div>
                    </a>
                  </div>
                </div>
              </li>
            </ul>

            <!-- Download missing LoRAs switch -->
            <div class="flex items-center justify-between gap-3 px-1 pt-1">
              <div class="flex items-center gap-2 text-xs font-medium text-ink">
                <span>{{ t('webui.recipes.downloadMissingLoRAs', {}) }}</span>
                <span class="font-mono text-xs text-muted">({{ uniqueMissingCount }})</span>
              </div>
              <button
                type="button"
                role="switch"
                :aria-checked="downloadMissing ? 'true' : 'false'"
                :aria-label="t('webui.recipes.downloadMissingLoRAs', {})"
                :disabled="!uniqueMissingCount"
                :title="!uniqueMissingCount ? t('webui.recipes.importWizard.downloadMissingNoneTip', {}) : undefined"
                class="relative h-[17px] w-[30px] flex-none rounded-full border transition-colors disabled:opacity-40"
                :class="downloadMissing ? 'border-accent bg-accent' : 'border-line-strong bg-surface-3'"
                data-testid="import-download-missing-switch"
                @click="downloadMissing = !downloadMissing"
              >
                <span class="absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform" :class="downloadMissing ? 'translate-x-[13px]' : ''" aria-hidden="true" />
              </button>
            </div>
          </div>

          <!-- Step 3: Missing LoRAs -->
          <div v-else class="space-y-4" data-testid="import-missing-step">
            <section>
              <div class="mb-2 flex items-center justify-between gap-2">
                <span class="text-xs font-medium text-ink-soft">
                  {{ t('webui.recipes.importWizard.selectedToDownload', { count: selectedLoraCount }) }}
                </span>
                <button type="button" class="text-xs font-medium text-accent hover:underline" data-testid="import-select-all-missing" @click="toggleAllMissing">
                  {{ t('loras.controls.selectAll.action', {}) }}
                </button>
              </div>
              <div class="divide-y divide-line overflow-hidden rounded-xl border border-line" data-testid="import-missing-list">
                <label
                  v-for="row in missingRows"
                  :key="row.key"
                  class="flex items-center gap-3 px-3.5 py-2.5"
                  :class="row.deleted || !row.downloadable ? 'cursor-not-allowed opacity-55' : 'cursor-pointer hover:bg-hover/60'"
                  :title="row.deleted ? t('webui.recipes.importWizard.deletedLoraTip', {}) : (!row.downloadable ? t('recipes.resources.hashInvalidTooltip', {}) : undefined)"
                  data-testid="import-missing-row"
                >
                  <input
                    type="checkbox"
                    class="size-3.5 accent-accent"
                    :disabled="row.deleted || !row.downloadable"
                    :checked="row.downloadable && selectedMissingKeys.has(row.key)"
                    @change="toggleMissingRow(row.key)"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="truncate lm-t-base text-ink">{{ row.name }}</span>
                      <span v-if="row.earlyAccess" class="rounded bg-amber-500/15 px-1.5 py-0.5 lm-t-micro font-medium text-amber">{{ t('recipes.controls.import.earlyAccess', {}) }}</span>
                      <span v-if="row.deleted" class="rounded bg-surface-2 px-1.5 py-0.5 lm-t-micro text-muted" :title="t('webui.recipes.importWizard.deletedLoraTip', {})">{{ t('recipes.resources.deleted', {}) }}</span>
                      <span v-if="!row.deleted && !row.downloadable" class="rounded bg-surface-2 px-1.5 py-0.5 lm-t-micro text-muted" :title="t('recipes.resources.hashInvalidTooltip', {})">{{ t('recipes.resources.hashInvalid', {}) }}</span>
                    </div>
                    <p class="m-0 truncate text-xs text-muted">{{ row.recipeTitles.join(', ') }}</p>
                  </div>
                  <span class="flex-none font-mono text-xs text-muted">{{ row.sizeBytes ? formatBytesShort(row.sizeBytes) : '' }}</span>
                </label>
              </div>
            </section>

            <!-- Location -->
            <section class="space-y-3 rounded-xl border border-line p-4" data-testid="import-location-panel">
              <label for="import-lora-root-select" class="block lm-t-label font-medium text-ink-soft">{{ t('webui.recipes.importWizard.loraRootLabel', {}) }}</label>
              <select
                id="import-lora-root-select"
                v-model="loraRoot"
                class="h-9 w-full rounded-lg border border-line bg-surface px-2.5 lm-t-label text-ink outline-none focus:border-accent-border"
                :aria-label="t('webui.recipes.importWizard.loraRootLabel', {})"
                data-testid="import-lora-root-select"
              >
                <option v-if="!loraRoot" value="">{{ t('recipes.controls.import.selectLoraRoot', {}) }}</option>
                <option v-for="root in loraRoots" :key="root" :value="root">{{ root }}</option>
              </select>

              <div class="flex items-center justify-between gap-3 py-0.5">
                <span class="lm-t-label font-medium text-ink-soft">{{ t('modals.download.useDefaultPath') }}</span>
                <button
                  type="button"
                  role="switch"
                  data-testid="import-use-default-path"
                  :aria-checked="loraUseDefaultPath"
                  :aria-label="t('modals.download.useDefaultPath')"
                  :class="[
                    'relative h-[17px] w-[30px] flex-none rounded-full transition-colors',
                    loraUseDefaultPath ? 'bg-accent' : 'border border-line-strong bg-surface-3',
                  ]"
                  @click="toggleLoraUseDefaultPath"
                >
                  <span :class="['absolute left-[2px] top-1/2 size-[13px] -translate-y-1/2 rounded-full bg-white transition-transform', loraUseDefaultPath ? 'translate-x-[13px]' : 'translate-x-0']" />
                </button>
              </div>

              <div v-show="!loraUseDefaultPath" data-testid="import-lora-folder-browser" class="space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="lm-t-label font-medium text-ink-soft">{{ t('webui.library.folders') }}</span>
                  <button
                    type="button"
                    class="grid size-[26px] place-items-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
                    :aria-label="t('sidebar.createFolder', {})"
                    :title="t('sidebar.createFolder', {})"
                    :disabled="!loraRoot"
                    data-testid="import-lora-new-folder-toggle"
                    @click="loraNewFolderOpen = !loraNewFolderOpen; loraNewFolderName = ''"
                  >
                    <FolderPlus :size="14" :stroke-width="1.8" aria-hidden="true" />
                  </button>
                </div>
                <FolderTree
                  ref="loraFolderTreeRef"
                  v-model:expanded="loraExpanded"
                  :nodes="loraFolderNodes"
                  :selected-path="loraSubfolder"
                  :root-label="loraRootName || t('sidebar.foldersTitle', {})"
                  :max-height="'190px'"
                  :new-row-open="loraNewFolderOpen"
                  :new-row-parent="loraSubfolder"
                  v-model:new-row-value="loraNewFolderName"
                  :new-row-busy="loraNewFolderBusy"
                  root-test-id="import-lora-tree-root"
                  node-test-id="import-lora-tree-node"
                  expand-test-id="import-lora-tree-expand"
                  new-row-input-test-id="import-lora-new-input"
                  new-row-create-test-id="import-lora-new-create"
                  @select="loraSubfolder = $event"
                  @submit-new-row="onCreateLoraSubfolder"
                  @cancel-new-row="loraNewFolderOpen = false; loraNewFolderName = ''"
                />
              </div>
              <p v-if="loraFolderError && !loraUseDefaultPath" class="m-0 text-xs text-danger" role="alert">{{ loraFolderError }}</p>
              <div class="rounded-lg border border-line bg-surface px-3 py-2" :title="targetDirPreview">
                <code class="block break-all font-mono text-xs text-ink" data-testid="import-location-preview">{{ targetDirPreview }}</code>
              </div>
            </section>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <div class="min-w-0 flex-1 font-mono lm-t-micro text-muted">
            <span v-if="step === 'source' && analyzing">{{ t('webui.recipes.importWizard.analyzing', {}) }} {{ analyzedDone }}/{{ analyzeTotal }}</span>
            <span v-else-if="step === 'source' && skippedNoMetadataCount > 0" class="font-sans text-xs">{{ t('webui.recipes.importWizard.skippedNoMetadataCount', { count: skippedNoMetadataCount }) }}</span>
          </div>

          <div class="flex items-center gap-2">
            <!-- Source footer -->
            <template v-if="step === 'source'">
              <button type="button" class="inline-flex h-9 items-center rounded-lg border border-line px-3.5 lm-t-label font-medium text-ink-soft hover:bg-hover hover:text-ink" data-testid="import-source-cancel" @click="importWizardState.close()">
                {{ t('common.actions.cancel', {}) }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center rounded-lg bg-accent px-4 lm-t-label font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-50"
                :disabled="sourceNextDisabled"
                data-testid="import-source-next"
                @click="onSourceNext"
              >
                {{ t('common.actions.next', {}) }}
              </button>
            </template>

            <!-- Review footer -->
            <template v-else-if="step === 'review'">
              <button type="button" class="inline-flex h-9 items-center rounded-lg border border-line px-3.5 lm-t-label font-medium text-ink-soft hover:bg-hover hover:text-ink" data-testid="import-review-back" @click="reviewAttempted = false; step = 'source'">
                {{ backLabel }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center rounded-lg bg-accent px-4 lm-t-label font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-50"
                :disabled="!enabledCandidates.length"
                data-testid="import-review-primary"
                @click="onReviewPrimary"
              >
                {{ primaryReviewIsNext ? t('common.actions.next', {}) : (enabledCandidates.length === 1 ? t('webui.recipes.importWizard.importOne', {}) : t('webui.recipes.importWizard.importMany', { count: enabledCandidates.length })) }}
              </button>
            </template>

            <!-- Missing LoRAs footer -->
            <template v-else>
              <button type="button" class="inline-flex h-9 items-center rounded-lg border border-line px-3.5 lm-t-label font-medium text-ink-soft hover:bg-hover hover:text-ink" data-testid="import-missing-back" @click="step = 'review'">
                {{ backLabel }}
              </button>
              <button
                type="button"
                class="inline-flex h-9 items-center rounded-lg bg-accent px-4 lm-t-label font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-50"
                :disabled="!enabledCandidates.length || (selectedLoraCount > 0 && !loraRoot)"
                data-testid="import-missing-submit"
                @click="submitImport(true)"
              >
                {{
                  selectedLoraCount > 0
                    ? t('webui.recipes.importWizard.importAndDownload', { count: selectedLoraCount })
                    : (enabledCandidates.length === 1 ? t('webui.recipes.importWizard.importOne', {}) : t('webui.recipes.importWizard.importMany', { count: enabledCandidates.length }))
                }}
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <RecipeDirectoryDialog
    :open="dirDialogOpen"
    :initial-path="dirDialogInitial"
    @select="onDirectoryChosen"
    @close="dirDialogOpen = false"
  />
</template>
