<script setup lang="ts">
import { Check } from '@lucide/vue'
import { t } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import { THEME_PRESETS, type ThemePresetId, type ThemePresetMeta } from '@/runtime/themePresets'

withDefaults(
  defineProps<{
    compact?: boolean
  }>(),
  { compact: false },
)

const ui = useUiStore()

function paletteFor(preset: ThemePresetMeta) {
  return ui.resolvedTheme === 'dark' ? preset.dark : preset.light
}

function selectPreset(id: ThemePresetId): void {
  ui.setThemePreset(id)
}
</script>

<template>
  <div
    role="group"
    :aria-label="t('header.theme.presets', {})"
    data-testid="theme-preset-picker"
    class="grid grid-cols-3"
    :class="compact ? 'gap-1.5' : 'gap-3'"
  >
    <button
      v-for="preset in THEME_PRESETS"
      :key="preset.id"
      type="button"
      :data-testid="`theme-preset-${preset.id}`"
      :aria-pressed="ui.themePreset === preset.id ? 'true' : 'false'"
      class="flex flex-col items-stretch outline-none focus-visible:ring-2 focus-visible:ring-accent"
      :class="[
        compact ? 'gap-1 rounded-lg border p-1.5' : 'gap-2 rounded-[12px] border-[1.5px] bg-surface p-2.5 transition-shadow',
        ui.themePreset === preset.id
          ? compact
            ? 'border-accent bg-accent-soft'
            : 'border-accent bg-surface shadow-[0_0_0_3px_var(--lm-accent-soft)]'
          : compact
            ? 'border-line bg-surface-2 hover:border-line-strong hover:bg-hover'
            : 'border-line-strong bg-surface hover:border-accent/60 hover:bg-surface-2',
      ]"
      @click.stop="selectPreset(preset.id)"
    >
      <!-- Compact header swatch (used in AppHeader theme menu) -->
      <template v-if="compact">
        <span
          class="flex h-7 w-full items-center overflow-hidden rounded-[5px] border border-black/15 px-1.5"
          :style="{ background: paletteFor(preset).ground }"
          aria-hidden="true"
        >
          <span
            class="block h-3.5 w-7 shrink-0 rounded-[3px]"
            :style="{ background: paletteFor(preset).surface, border: `1px solid ${paletteFor(preset).accent}33` }"
          />
          <span
            class="ml-1.5 block size-2.5 shrink-0 rounded-full"
            :style="{ background: paletteFor(preset).accent }"
          />
          <Check
            v-if="ui.themePreset === preset.id"
            :size="12"
            :stroke-width="2.6"
            class="ml-auto shrink-0"
            :style="{ color: paletteFor(preset).accent }"
          />
        </span>
        <span
          class="truncate text-center lm-t-xs font-medium"
          :class="ui.themePreset === preset.id ? 'text-accent' : 'text-ink'"
        >{{ t(preset.labelKey, {}) }}</span>
      </template>

      <!-- Rich mini-window preview card (used in Settings Interface) -->
      <template v-else>
        <span
          class="flex h-[54px] w-full flex-col overflow-hidden rounded-[8px] border border-black/15"
          :style="{ background: paletteFor(preset).ground }"
          aria-hidden="true"
        >
          <span
            class="flex h-[13px] shrink-0 items-center gap-1 border-b border-black/10 px-2"
            :style="{ background: paletteFor(preset).surface }"
          >
            <span class="size-1.5 rounded-full" :style="{ background: paletteFor(preset).accent }" />
            <span class="h-[3px] w-6 rounded-full bg-current opacity-15" :style="{ color: paletteFor(preset).surface }" />
          </span>
          <span class="flex min-h-0 flex-1">
            <span
              class="flex w-[38px] shrink-0 flex-col gap-1 border-r border-black/10 p-1.5"
              :style="{ background: paletteFor(preset).surface }"
            >
              <span class="h-[4px] w-full rounded-[2px]" :style="{ background: paletteFor(preset).accent, opacity: 0.85 }" />
              <span class="h-[4px] w-4/5 rounded-[2px] bg-current opacity-15" :style="{ color: paletteFor(preset).ground }" />
              <span class="h-[4px] w-3/4 rounded-[2px] bg-current opacity-15" :style="{ color: paletteFor(preset).ground }" />
            </span>
            <span class="relative flex-1 p-2">
              <span class="flex gap-1.5">
                <span class="h-[26px] w-[26px] rounded-[4px]" :style="{ background: paletteFor(preset).surface }" />
                <span class="h-[26px] w-[26px] rounded-[4px]" :style="{ background: paletteFor(preset).surface }" />
                <span class="h-[26px] w-[26px] rounded-[4px]" :style="{ background: paletteFor(preset).surface }" />
              </span>
              <span
                class="absolute bottom-1.5 right-2 h-[8px] w-[26px] rounded-full"
                :style="{ background: paletteFor(preset).accent }"
              />
            </span>
          </span>
        </span>
        <span class="flex w-full items-center justify-between px-0.5 pt-0.5">
          <span
            class="truncate lm-t-sm font-medium"
            :class="ui.themePreset === preset.id ? 'font-semibold text-accent' : 'text-ink'"
          >{{ t(preset.labelKey, {}) }}</span>
          <span
            v-if="ui.themePreset === preset.id"
            class="grid size-[18px] shrink-0 place-items-center rounded-full bg-accent text-accent-ink"
            aria-hidden="true"
          >
            <Check :size="11" :stroke-width="2.8" />
          </span>
          <span v-else class="size-3.5 shrink-0 rounded-full border-[1.5px] border-line-strong" aria-hidden="true" />
        </span>
      </template>
    </button>
  </div>
</template>
