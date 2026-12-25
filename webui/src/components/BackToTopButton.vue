<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { ArrowUp } from '@lucide/vue'
import { t } from '@/i18n'

const props = withDefaults(
  defineProps<{
    targets: Array<HTMLElement | null>
    threshold?: number | ((el: HTMLElement) => number)
    positionClass?: string
  }>(),
  {
    threshold: 300,
    positionClass: 'bottom-20 right-5 z-[75]',
  },
)

const visible = ref(false)
let boundElements: HTMLElement[] = []
let resizeObserver: ResizeObserver | null = null

function thresholdFor(el: HTMLElement): number {
  return typeof props.threshold === 'function' ? props.threshold(el) : props.threshold
}

function updateVisibility(): void {
  visible.value = boundElements.some((el) => el.scrollTop > thresholdFor(el))
}

function bindTargets(): void {
  const next = props.targets.filter((el): el is HTMLElement => Boolean(el))
  const changed =
    next.length !== boundElements.length || next.some((el, index) => el !== boundElements[index])
  if (changed) {
    for (const el of boundElements) el.removeEventListener('scroll', updateVisibility)
    resizeObserver?.disconnect()
    resizeObserver = null
    boundElements = next
    for (const el of boundElements) el.addEventListener('scroll', updateVisibility, { passive: true })
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(updateVisibility)
      for (const el of boundElements) resizeObserver.observe(el)
    }
  }
  updateVisibility()
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function onClick(): void {
  const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth'
  for (const el of boundElements) {
    if (el.scrollTop <= 0) continue
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: 0, behavior })
    } else {
      el.scrollTop = 0
    }
  }
  updateVisibility()
}

watch(() => [props.targets, props.threshold], bindTargets, { immediate: true, flush: 'post' })

onBeforeUnmount(() => {
  for (const el of boundElements) el.removeEventListener('scroll', updateVisibility)
  resizeObserver?.disconnect()
  resizeObserver = null
  boundElements = []
})
</script>

<template>
  <button
    type="button"
    class="absolute grid size-10 place-items-center rounded-full border border-line-strong bg-surface text-ink-soft shadow-[var(--lm-shadow)] transition-[opacity,transform,background-color,color,border-color] duration-200 hover:border-accent hover:bg-accent hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transform-none motion-reduce:transition-none"
    :class="[
      positionClass,
      visible ? 'visible translate-y-0 opacity-100' : 'pointer-events-none invisible translate-y-2 opacity-0',
    ]"
    :title="t('common.actions.backToTop', {})"
    :aria-label="t('common.actions.backToTop', {})"
    @click="onClick"
  >
    <ArrowUp :size="17" :stroke-width="1.8" aria-hidden="true" />
  </button>
</template>
