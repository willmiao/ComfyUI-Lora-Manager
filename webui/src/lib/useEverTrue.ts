import { ref, watch, type Ref } from 'vue'

/**
 * Mount-once-opened flag for lazy-loaded dialogs: false until `source` first becomes
 * true (so the async component chunk is never fetched until the user opens the
 * dialog), then stays true so subsequent close transitions and internal dialog
 * state behave exactly like a permanently mounted dialog.
 */
export function useEverTrue(source: Readonly<Ref<boolean>>): Ref<boolean> {
  const ever = ref(Boolean(source.value))
  watch(source, (value) => {
    if (value) ever.value = true
  })
  return ever
}
