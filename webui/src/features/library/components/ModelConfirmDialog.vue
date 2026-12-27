<script setup lang="ts">
import { computed } from 'vue'
import { EyeOff, RotateCcw, Trash2 } from '@lucide/vue'
import { t } from '@/i18n'
import AppConfirmDialog from '@/components/AppConfirmDialog.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    kind: 'delete' | 'bulk-delete' | 'exclude' | 'restore-workflow'
    count?: number
    modelName?: string
    filePath?: string
    sizeBytes?: number | null
    previewUrl?: string
    busy?: boolean
    error?: string
    titleOverride?: string
    messageOverride?: string
    warningOverride?: string
    acceptLabelOverride?: string
  }>(),
  {
    count: 1,
    modelName: '',
    filePath: '',
    sizeBytes: null,
    previewUrl: '',
    busy: false,
    error: '',
    titleOverride: '',
    messageOverride: '',
    warningOverride: '',
    acceptLabelOverride: '',
  },
)

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const isExclude = computed(() => props.kind === 'exclude')
const isBulk = computed(() => props.kind === 'bulk-delete')
const isRestore = computed(() => props.kind === 'restore-workflow')

const titleText = computed(() => {
  if (props.titleOverride) return props.titleOverride
  if (isRestore.value) return t('workflows.restoreDownloaded.title', {})
  if (isBulk.value) return t('webui.library.confirmBulkDeleteTitle', {})
  if (isExclude.value) return t('webui.library.confirmExcludeTitle', {})
  return t('webui.library.confirmDeleteTitle', {})
})

const bodyText = computed(() => {
  if (props.messageOverride) return props.messageOverride
  if (isRestore.value) return t('workflows.restoreDownloaded.message', {})
  if (isBulk.value) return t('modals.bulkDelete.message', {})
  if (isExclude.value) return t('modals.excludeModel.message', {})
  return t('modals.deleteModel.message', {})
})

const warningText = computed(() => {
  if (props.warningOverride) return props.warningOverride
  if (isRestore.value) return t('workflows.restoreDownloaded.message', {})
  if (isExclude.value) return t('webui.confirm.excludeNonDestructiveHint', {})
  return t('modals.deleteModel.recoverableWarning', {})
})

const acceptLabel = computed(() => {
  if (props.acceptLabelOverride) return props.acceptLabelOverride
  if (isRestore.value) return t('workflows.restoreDownloaded.confirmButton', {})
  if (isBulk.value) return props.count === 1 ? t('common.actions.delete', {}) : t('webui.library.bulkDeleteConfirmCta', { count: props.count })
  if (isExclude.value) return t('modals.exclude.confirm', {})
  return t('common.actions.delete', {})
})

const icon = computed(() => (isExclude.value ? EyeOff : isRestore.value ? RotateCcw : Trash2))
const tone = computed<'accent' | 'danger' | 'warning'>(() => (isExclude.value || isRestore.value ? 'warning' : 'danger'))
const showInfo = computed(() => !isBulk.value && Boolean(props.modelName || props.filePath || sizeLabel.value))

const sizeLabel = computed(() => {
  if (props.sizeBytes === null || props.sizeBytes === undefined || !Number.isFinite(props.sizeBytes)) return ''
  return `${(props.sizeBytes / 1048576).toFixed(1)} MB`
})

const sizeFreedText = computed(() =>
  sizeLabel.value && props.kind === 'delete' ? t('modals.deleteModel.freesSpace', { size: sizeLabel.value }) : '',
)

const pathSegments = computed(() => (props.filePath ? props.filePath.split('/') : []))
</script>

<template>
  <AppConfirmDialog
    :open="open"
    :title="titleText"
    :body="bodyText"
    :note="warningText"
    :confirm-label="acceptLabel"
    :busy="busy"
    :busy-label="t('webui.library.confirmWorking', {})"
    :error="error"
    :icon="icon"
    :danger="tone === 'danger'"
    :accept-tone="tone"
    :icon-tone="isExclude ? 'warning' : 'danger'"
    role="alertdialog"
    test-id-prefix="model-confirm"
    :testids="{ body: 'model-confirm-body' }"
    @confirm="emit('confirm')"
    @cancel="emit('cancel')"
  >
    <div
      v-if="showInfo"
      class="mt-4 flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-3"
      data-testid="model-confirm-info"
    >
      <img
        v-if="previewUrl"
        :src="previewUrl"
        alt=""
        class="h-16 w-[52px] shrink-0 rounded-lg border border-line object-cover object-top"
      >
      <div class="min-w-0 flex-1">
        <p v-if="modelName" class="break-words lm-t-sm font-semibold text-ink">{{ modelName }}</p>
        <p v-if="filePath" class="mt-1 break-words font-mono text-[11.5px] leading-relaxed text-muted" :title="filePath">
          <template v-for="(segment, index) in pathSegments" :key="index"><span v-if="index > 0">/<wbr></span>{{ segment }}</template>
        </p>
        <p v-if="sizeFreedText" class="lm-num-unit mt-1 font-mono text-[11.5px] tabular-nums text-muted">{{ sizeFreedText }}</p>
      </div>
    </div>
  </AppConfirmDialog>
</template>
