<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@/i18n'
import { useStartupGateStore } from '@/stores/startupGate'

const gate = useStartupGateStore()
const busy = ref(false)
const failed = ref(false)

async function onStart(): Promise<void> {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    failed.value = !(await gate.resumeInitialScan())
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex flex-1 items-center justify-center bg-ground px-4 py-8" data-testid="startup-deferred-prompt">
    <section class="w-full max-w-[520px] rounded-2xl border border-line bg-sheet px-6 py-8 text-center">
      <span class="mx-auto grid size-12 place-items-center rounded-xl border border-line-strong bg-surface text-accent">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6" /><path d="M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" /></svg>
      </span>
      <h2 class="mt-4 mb-0 text-base font-semibold text-ink-strong">{{ t('initialization.message', {}) }}</h2>
      <p class="mx-auto mt-2.5 mb-0 max-w-[420px] text-xs leading-relaxed text-muted">{{ t('firstRun.description', {}) }}</p>
      <p v-if="failed" class="mt-2 text-xs text-danger">{{ gate.startError || t('firstRun.errors.startFailed', {}) }}</p>
      <button
        type="button"
        class="mt-5 inline-flex h-9 items-center justify-center rounded-lg bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 max-[640px]:min-h-[44px]"
        :disabled="busy"
        data-testid="startup-resume-scan"
        @click="onStart"
      >{{ t('firstRun.actions.start', {}) }}</button>
    </section>
  </div>
</template>
