<script setup lang="ts">
import { t } from '@/i18n'
import AppConfirmDialog from './AppConfirmDialog.vue'

withDefaults(
  defineProps<{
    open: boolean
    testids?: Partial<Record<'overlay' | 'dialog' | 'body' | 'error' | 'cancel' | 'accept', string>>
  }>(),
  { testids: undefined },
)

const emit = defineEmits<{
  cancel: []
  confirm: []
}>()
</script>

<template>
  <AppConfirmDialog
    :open="open"
    :title="t('webui.detail.discardInlineTitle', {})"
    :body="t('webui.detail.metaModal.discardBody', {})"
    :cancel-label="t('webui.detail.metaModal.keepEditing', {})"
    :confirm-label="t('webui.detail.metaModal.discardChanges', {})"
    :danger="true"
    role="alertdialog"
    test-id-prefix="discard-changes"
    :testids="testids"
    @cancel="emit('cancel')"
    @confirm="emit('confirm')"
  />
</template>
