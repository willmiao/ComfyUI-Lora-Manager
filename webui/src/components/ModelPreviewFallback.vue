<script setup lang="ts">
import { computed } from 'vue'
import { Image as ImageIcon } from '@lucide/vue'
import { t } from '@/i18n'

/**
 * Theme-aware inline SVG fallback shown when a model/recipe has no preview image
 * or its preview fails to load.
 *
 * Uses semantic --lm-* tokens only so dark/light themes and palette presets
 * (Nord, Solarized, Dracula, ...) recolor it automatically. Label text comes from
 * the existing translated key `modals.model.versions.media.placeholder` via t().
 */
const props = defineProps<{
  label?: string
}>()

const text = computed(() => props.label ?? t('modals.model.versions.media.placeholder', {}))
</script>

<template>
  <div class="mpf-root" role="img" :aria-label="text" data-fallback="true">
    <div class="mpf-halo" aria-hidden="true"></div>
    <div class="mpf-content">
      <div class="mpf-tile">
        <ImageIcon :size="24" class="mpf-icon" :stroke-width="1.8" aria-hidden="true" />
        <span class="mpf-dot" aria-hidden="true"></span>
      </div>
      <span class="mpf-label">{{ text }}</span>
    </div>
  </div>
</template>

<style scoped>
.mpf-root {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  container-type: inline-size;
  background: var(--lm-media-bg);
  font-family: 'Inter Variable', 'Inter', 'Segoe UI', system-ui, sans-serif;
  user-select: none;
}

.mpf-root.is-blurred {
  filter: blur(var(--lm-blur-px, 12px));
  transform: scale(1.06);
}

.mpf-halo {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 40%, var(--lm-accent-soft) 0%, transparent 64%);
  pointer-events: none;
}

.mpf-content {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding-bottom: 13%;
}

.mpf-tile {
  position: relative;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  width: clamp(54px, 29cqw, 92px);
  height: clamp(54px, 29cqw, 92px);
  border-radius: 24%;
  background: var(--lm-surface-2);
  border: 1.5px solid var(--lm-line-strong);
  box-shadow: 0 0 0 6px var(--lm-accent-softer);
}

.mpf-icon {
  width: 46%;
  height: 46%;
  color: var(--lm-muted);
}

.mpf-dot {
  position: absolute;
  top: -5px;
  right: -5px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--lm-accent);
  border: 3px solid var(--lm-media-bg);
}

.mpf-label {
  margin-top: clamp(10px, 3.6cqw, 15px);
  max-width: 88%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: clamp(11px, 5.5cqw, 14px);
  font-weight: 500;
  line-height: 1;
  letter-spacing: -0.005em;
  color: var(--lm-ink-soft);
}

/* Tiny filmstrip thumbs (<96px wide): icon only, no label. */
@container (max-width: 96px) {
  .mpf-tile {
    width: 48%;
    height: 48%;
    min-width: 28px;
    min-height: 28px;
    border-radius: 22%;
    box-shadow: none;
  }

  .mpf-label,
  .mpf-dot {
    display: none;
  }
}
</style>
