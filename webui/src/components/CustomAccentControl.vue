<script setup lang="ts">
import { computed } from 'vue'
import { RotateCcw } from '@lucide/vue'
import { t } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { THEME_PRESETS } from '@/runtime/themePresets'
import { CUSTOM_ACCENT_SEEDS, deriveCustomAccent } from '@/runtime/customAccent'

const ui = useUiStore()

const presetMeta = computed(() => THEME_PRESETS.find((item) => item.id === ui.themePreset) ?? THEME_PRESETS[0])

const effective = computed(() => {
  if (!ui.customAccent) return null
  return {
    light: deriveCustomAccent(ui.customAccent, 'light', presetMeta.value.light),
    dark: deriveCustomAccent(ui.customAccent, 'dark', presetMeta.value.dark),
  }
})

const effectiveItems = computed(() => {
  if (!effective.value) return []
  return [
    { mode: 'light' as const, derivation: effective.value.light },
    { mode: 'dark' as const, derivation: effective.value.dark },
  ]
})

const pickerValue = computed(() => {
  if (ui.customAccent) return ui.customAccent
  return ui.resolvedTheme === 'dark' ? presetMeta.value.dark.accent : presetMeta.value.light.accent
})

function onColorInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  if (value.toLowerCase() !== ui.customAccent) ui.setCustomAccent(value)
}
</script>

<template>
  <div class="border-t border-line pt-2" data-testid="custom-accent-control">
    <div class="flex items-center justify-between gap-2">
      <span
        class="lm-t-label font-medium text-ink"
        :title="t('header.theme.customAccentHint', {})"
      >{{ t('header.theme.customAccent', {}) }}</span>
      <button
        v-if="ui.customAccent"
        type="button"
        data-testid="custom-accent-reset"
        class="inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 lm-t-label font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
        @click.stop="ui.setCustomAccent(null)"
      >
        <RotateCcw :size="12" :stroke-width="2" aria-hidden="true" />
        <span>{{ t('header.theme.customAccentReset', {}) }}</span>
      </button>
    </div>

    <p class="mb-2 mt-1 lm-t-note leading-relaxed text-muted">
      {{ t('header.theme.customAccentHint', {}) }}
    </p>

    <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
      <label
        class="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[7px] border border-line-strong bg-surface-2"
        :title="t('header.theme.customAccentPicker', {})"
      >
        <input
          type="color"
          data-testid="custom-accent-input"
          class="h-5 w-7 cursor-pointer rounded-[3px] border-0 bg-transparent p-0"
          :aria-label="t('header.theme.customAccentPicker', {})"
          :value="pickerValue"
          @click.stop
          @input.stop="onColorInput"
          @change.stop="onColorInput"
        >
      </label>

      <button
        v-for="seed in CUSTOM_ACCENT_SEEDS"
        :key="seed"
        type="button"
        :data-testid="`custom-accent-seed-${seed.slice(1)}`"
        :aria-label="t('header.theme.customAccentSeed', { color: seed })"
        :aria-pressed="ui.customAccent === seed ? 'true' : 'false'"
        :title="seed"
        class="grid size-6 shrink-0 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        :class="ui.customAccent === seed ? 'ring-2 ring-accent' : ''"
        @click.stop="ui.setCustomAccent(seed)"
      >
        <span
          class="size-4 rounded-full border border-black/20"
          :style="{ backgroundColor: seed }"
          aria-hidden="true"
        />
      </button>
    </div>

    <div
      v-if="effectiveItems.length"
      class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 lm-t-micro text-muted"
      data-testid="custom-accent-effective"
    >
      <span v-for="item in effectiveItems" :key="item.mode" class="inline-flex items-center gap-1 whitespace-nowrap">
        <span
          class="size-2.5 rounded-full border border-black/15"
          :style="{ backgroundColor: item.derivation.accent }"
          aria-hidden="true"
        />
        <span>{{ item.mode === 'dark' ? t('header.theme.dark', {}) : t('header.theme.light', {}) }}</span>
        <span class="font-mono text-ink-soft">{{ item.derivation.accent }}</span>
        <span class="tabular-nums">({{ item.derivation.surfaceContrast.toFixed(1) }}:1)</span>
      </span>
    </div>
  </div>
</template>
