import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import ExampleImportDialog from '@/features/detail/components/ExampleImportDialog.vue'
import { resetI18n } from '../components/fixtures'

const api = vi.hoisted(() => ({
  importExampleImages: vi.fn(),
}))

vi.mock('@/api/lora', () => api)

interface DialogProps {
  open?: boolean
  modelHash?: string | null
  modelPath?: string | null
  exampleImagesPath?: string | null
}

const HASH = 'c660c4c5530123456789abcdef8024f9'
const MODEL_PATH = '/models/loras/flux/elden_style.safetensors'
const DESTINATION = '/models/example_images/elden_ring/'
const ACCEPT = '.jpg,.jpeg,.png,.gif,.webp,.avif,.jxl,.mp4,.webm,image/*,video/mp4,video/webm'

const wrappers: VueWrapper[] = []

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function mountDialog(props: DialogProps = {}): VueWrapper {
  const wrapper = mount(ExampleImportDialog, {
    props: {
      open: true,
      modelHash: HASH,
      modelPath: MODEL_PATH,
      exampleImagesPath: DESTINATION,
      ...props,
    },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

function unmount(wrapper: VueWrapper): void {
  const index = wrappers.indexOf(wrapper)
  if (index >= 0) wrappers.splice(index, 1)
  wrapper.unmount()
}

async function settle(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
}

function q<T extends HTMLElement = HTMLElement>(testId: string): T {
  const element = document.body.querySelector<T>(`[data-testid="${testId}"]`)
  if (!element) {
    throw new Error(
      `Missing [data-testid="${testId}"]. Body excerpt: ${document.body.innerHTML.slice(0, 800)}`,
    )
  }
  return element
}

function qa(testId: string): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`))
}

function qExists(testId: string): boolean {
  return Boolean(document.body.querySelector(`[data-testid="${testId}"]`))
}

function textOf(element: Element): string {
  return (element.textContent || '').replace(/\s+/g, ' ').trim()
}

async function click(element: Element): Promise<void> {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await settle()
}

function makeFile(
  name: string,
  size = 2048,
  lastModified = 1_700_000_000_000,
  type = '',
): File {
  const file = new File([], name, { type, lastModified })
  Object.defineProperty(file, 'size', { value: size, configurable: true })
  return file
}

async function selectFiles(files: File[]): Promise<void> {
  const input = q<HTMLInputElement>('example-import-file-input')
  Object.defineProperty(input, 'files', { value: files, configurable: true })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
}

function dragEvent(type: string, files: File[] = [], relatedTarget?: EventTarget | null): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      files,
      items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
      types: files.length ? ['Files'] : [],
      dropEffect: 'none',
    },
    configurable: true,
  })
  if (relatedTarget !== undefined) {
    Object.defineProperty(event, 'relatedTarget', { value: relatedTarget, configurable: true })
  }
  return event
}

function pressKey(key: string, init: KeyboardEventInit = {}, target: EventTarget = document): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
  )
}

beforeEach(() => {
  resetI18n()
  api.importExampleImages.mockReset()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) {
    try {
      wrapper.unmount()
    } catch {
      /* already detached */
    }
  }
  document.body.innerHTML = ''
})

describe('ExampleImportDialog — blocked states', () => {
  it('blocks when example_images_path is empty, offering Settings and Not now', async () => {
    const wrapper = mountDialog({ exampleImagesPath: '   ' })
    await settle()

    expect(qExists('example-import-dialog')).toBe(true)
    const blocked = q('example-import-blocked')
    expect(textOf(blocked)).toContain('Example images folder not set')
    expect(textOf(blocked)).not.toContain('example_images_path')
    expect(textOf(blocked)).toContain('Select an examples folder in Settings to store custom examples.')
    expect(textOf(blocked)).toContain('Settings')

    // No file input or import affordances in the blocked state.
    for (const testId of [
      'example-import-file-input',
      'example-import-dropzone',
      'example-import-browse',
      'example-import-queue',
      'example-import-destination',
      'example-import-submit',
    ]) {
      expect(qExists(testId)).toBe(false)
    }
    expect(qExists('example-import-close')).toBe(true)

    // Open Settings only emits; it does not close or navigate.
    await click(q('example-import-settings'))
    expect(wrapper.emitted('open-settings')).toHaveLength(1)
    expect(wrapper.emitted('close')).toBeUndefined()

    // Not now closes.
    await click(q('example-import-cancel'))
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('open-settings')).toHaveLength(1)
  })

  it('closes a blocked destination state on Escape', async () => {
    const wrapper = mountDialog({ exampleImagesPath: '' })
    await settle()
    pressKey('Escape')
    await nextTick()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('blocks with close only when neither modelHash nor modelPath is available', async () => {
    const wrapper = mountDialog({ modelHash: null, modelPath: '   ' })
    await settle()

    const blocked = q('example-import-blocked')
    expect(textOf(blocked)).toContain('Model is not ready to import yet')
    expect(qExists('example-import-settings')).toBe(false)
    expect(qExists('example-import-file-input')).toBe(false)
    expect(qExists('example-import-submit')).toBe(false)

    const close = q<HTMLButtonElement>('example-import-cancel')
    expect(close.disabled).toBe(false)
    await click(close)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('open-settings')).toBeUndefined()
  })

  it('accepts either modelHash or modelPath as the import target', async () => {
    const wrapper = mountDialog({ modelPath: null })
    await settle()
    expect(qExists('example-import-blocked')).toBe(false)
    expect(qExists('example-import-file-input')).toBe(true)
    unmount(wrapper)

    const second = mountDialog({ modelHash: null, modelPath: MODEL_PATH })
    await settle()
    expect(qExists('example-import-blocked')).toBe(false)
    expect(qExists('example-import-file-input')).toBe(true)
    unmount(second)
  })
})

describe('ExampleImportDialog — configured state and queue', () => {
  it('renders the configured dialog, destination, formats and initial focus', async () => {
    const wrapper = mountDialog()
    await settle()

    const dialog = q('example-import-dialog')
    const overlay = q('example-import-overlay')
    expect(overlay.className).toContain('z-[94]')
    expect(dialog.className).toContain('z-[95]')
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-labelledby')).toBe('example-import-title')
    expect(dialog.getAttribute('aria-describedby')).toBeNull()
    expect(textOf(document.getElementById('example-import-title')!)).toContain(
      'Import custom examples',
    )
    expect(document.getElementById('example-import-desc')).toBeNull()

    const destination = q('example-import-destination')
    expect(textOf(destination)).toContain(DESTINATION)
    expect(destination.querySelector('[title]')?.getAttribute('title')).toBe(DESTINATION)
    expect(textOf(destination)).toContain('Destination')
    expect(textOf(destination)).toContain('Change in Settings')

    const dropzone = q('example-import-dropzone')
    expect(textOf(dropzone)).toContain('Drop images or videos here')
    expect(textOf(dropzone)).toContain('JPG · PNG · WEBP · GIF · WEBM · MP4')
    expect(textOf(dropzone)).toContain('Browse files')

    const input = q<HTMLInputElement>('example-import-file-input')
    expect(input.getAttribute('accept')).toBe(ACCEPT)
    expect(input.multiple).toBe(true)
    expect(input.className).toContain('hidden')

    expect(qExists('example-import-queue')).toBe(false)
    expect(qExists('example-import-error')).toBe(false)
    expect(q<HTMLButtonElement>('example-import-submit').disabled).toBe(true)
    expect(q<HTMLButtonElement>('example-import-cancel').disabled).toBe(false)
    expect(textOf(q('example-import-dialog'))).toContain('0 files · —')

    // On open, focus lands on the first control (close or browse).
    expect([q('example-import-close'), q('example-import-browse')]).toContain(
      document.activeElement,
    )

    // Browse opens the hidden picker.
    const pickerClick = vi.spyOn(input, 'click').mockImplementation(() => {})
    await click(q('example-import-browse'))
    expect(pickerClick).toHaveBeenCalledTimes(1)

    await click(q('example-import-close'))
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('adds accepted files from the hidden input and reports unsupported formats', async () => {
    mountDialog()
    await settle()

    const png = makeFile('elden_custom_01.png', 2048)
    const webp = makeFile('crimson_oracle_v2.webp', 1024)
    const txt = makeFile('notes.txt', 512)
    await selectFiles([png, webp, txt])

    let rows = qa('example-import-row')
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.getAttribute('data-status'))).toEqual(['ready', 'ready'])
    expect(textOf(rows[0])).toContain('elden_custom_01.png')
    expect(textOf(rows[0])).toContain('PNG · 2.0 KB')
    expect(rows[0].querySelectorAll('svg').length).toBeGreaterThan(0)
    expect(textOf(rows[0])).not.toContain('Ready')
    expect(textOf(rows[1])).toContain('crimson_oracle_v2.webp')
    expect(textOf(rows[1])).toContain('WEBP · 1.0 KB')

    expect(qExists('example-import-queue')).toBe(true)
    expect(textOf(q('example-import-dialog'))).toContain('2 files ·')
    expect(textOf(q('example-import-skipped'))).toBe('1 file skipped: unsupported format.')

    expect(textOf(q('example-import-dialog'))).toContain('2 files · 3.0 KB')
    const submit = q<HTMLButtonElement>('example-import-submit')
    expect(submit.disabled).toBe(false)
    expect(textOf(submit)).toContain('Import 2 files')
    expect(qa('example-import-remove')[0].getAttribute('aria-label')).toBe(
      'Remove elden_custom_01.png',
    )

    // Same name + size + lastModified is a duplicate; nothing new is queued.
    await selectFiles([makeFile('elden_custom_01.png', 2048)])
    expect(qa('example-import-row')).toHaveLength(2)
    expect(qExists('example-import-skipped')).toBe(false)

    // Same name/size but a different lastModified is a different file.
    await selectFiles([makeFile('elden_custom_01.png', 2048, 1_700_000_000_999)])
    rows = qa('example-import-row')
    expect(rows).toHaveLength(3)
    expect(textOf(q('example-import-dialog'))).toContain('3 files ·')
    expect(textOf(q<HTMLButtonElement>('example-import-submit'))).toContain('Import 3 files')

    // Different extension / case normalization and video formats.
    await selectFiles([
      makeFile('clip.MP4', 5 * 1024 * 1024),
      makeFile('loop.webm', 1024 * 1024),
      makeFile('photo.JPEG', 1024),
      makeFile('sticker.avif', 1024),
      makeFile('scan.jxl', 1024),
      makeFile('anim.gif', 1024),
    ])
    rows = qa('example-import-row')
    expect(rows).toHaveLength(9)
    expect(textOf(rows[3])).toContain('MP4 · 5.0 MB')
    expect(textOf(rows[4])).toContain('WEBM · 1.0 MB')
    expect(textOf(rows[5])).toContain('JPEG · 1.0 KB')
    expect(textOf(rows[6])).toContain('AVIF · 1.0 KB')
    expect(textOf(rows[7])).toContain('JXL · 1.0 KB')
    expect(textOf(rows[8])).toContain('GIF · 1.0 KB')

    // A selection containing only unsupported files queues nothing and reports them.
    await click(q('example-import-clear'))
    await selectFiles([makeFile('archive.zip', 1024), makeFile('readme', 128)])
    expect(qa('example-import-row')).toHaveLength(0)
    expect(qExists('example-import-queue')).toBe(false)
    expect(textOf(q('example-import-skipped'))).toBe('2 files skipped: unsupported format.')
    expect(q<HTMLButtonElement>('example-import-submit').disabled).toBe(true)
  })

  it('highlights the dropzone on drag, adds dropped files and reports unsupported ones', async () => {
    mountDialog()
    await settle()
    const dropzone = q('example-import-dropzone')
    const valid = makeFile('dropped.png', 2048)
    const invalid = makeFile('danger.exe', 512)

    dropzone.dispatchEvent(dragEvent('dragenter', [valid]))
    await nextTick()
    expect(q('example-import-dropzone').getAttribute('data-dragging')).toBe('true')
    expect(q('example-import-dropzone').className).toContain('border-accent')

    dropzone.dispatchEvent(dragEvent('dragover', [valid]))
    await nextTick()
    expect(q('example-import-dropzone').getAttribute('data-dragging')).toBe('true')

    dropzone.dispatchEvent(dragEvent('dragleave'))
    await nextTick()
    expect(q('example-import-dropzone').getAttribute('data-dragging')).toBeNull()

    dropzone.dispatchEvent(dragEvent('dragenter', [valid]))
    await nextTick()
    dropzone.dispatchEvent(dragEvent('drop', [valid, invalid]))
    await settle()

    expect(q('example-import-dropzone').getAttribute('data-dragging')).toBeNull()
    expect(qa('example-import-row')).toHaveLength(1)
    expect(textOf(qa('example-import-row')[0])).toContain('dropped.png')
    expect(textOf(q('example-import-skipped'))).toBe('1 file skipped: unsupported format.')

    // A later valid-only drop clears the skipped notice and accepts video.
    dropzone.dispatchEvent(dragEvent('drop', [makeFile('clip.webm', 1024)]))
    await settle()
    expect(qa('example-import-row')).toHaveLength(2)
    expect(textOf(qa('example-import-row')[1])).toContain('WEBM · 1.0 KB')
    expect(qExists('example-import-skipped')).toBe(false)
  })

  it('removes individual rows and clears the whole queue', async () => {
    mountDialog()
    await settle()
    await selectFiles([makeFile('one.png', 2048), makeFile('two.png', 1024)])

    let rows = qa('example-import-row')
    expect(rows).toHaveLength(2)

    await click(qa('example-import-remove')[0])
    rows = qa('example-import-row')
    expect(rows).toHaveLength(1)
    expect(textOf(rows[0])).toContain('two.png')
    expect(textOf(q('example-import-dialog'))).toContain('1 file · 1.0 KB')
    const submit = q<HTMLButtonElement>('example-import-submit')
    expect(submit.disabled).toBe(false)
    expect(textOf(submit)).toContain('Import 1 file')

    await click(q('example-import-clear'))
    expect(qa('example-import-row')).toHaveLength(0)
    expect(qExists('example-import-queue')).toBe(false)
    expect(qExists('example-import-error')).toBe(false)
    expect(q<HTMLButtonElement>('example-import-submit').disabled).toBe(true)
    expect(textOf(q('example-import-dialog'))).toContain('0 files · —')

    // Removing the last row through its own button also empties the queue.
    await selectFiles([makeFile('three.png', 1024)])
    await click(qa('example-import-remove')[0])
    expect(qa('example-import-row')).toHaveLength(0)
    expect(qExists('example-import-queue')).toBe(false)
  })
})

describe('ExampleImportDialog — import flows', () => {
  it('imports sequentially with one file per call, emits imported and close, and resets the queue', async () => {
    const wrapper = mountDialog()
    await settle()
    const first = makeFile('first.png', 2048)
    const second = makeFile('second.png', 1024)
    await selectFiles([first, second])

    const firstDeferred = createDeferred<{ success: boolean }>()
    const secondDeferred = createDeferred<{ success: boolean }>()
    api.importExampleImages
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise)

    await click(q('example-import-submit'))

    expect(api.importExampleImages).toHaveBeenCalledTimes(1)
    expect(api.importExampleImages.mock.calls[0][0]).toEqual({
      modelHash: HASH,
      modelPath: MODEL_PATH,
      files: [first],
    })
    let rows = qa('example-import-row')
    expect(rows.map((row) => row.getAttribute('data-status'))).toEqual(['uploading', 'ready'])
    expect(textOf(rows[0])).toContain('Uploading…')
    expect(rows[1].getAttribute('data-status')).toBe('ready')

    // Busy state disables every other control.
    const submit = q<HTMLButtonElement>('example-import-submit')
    expect(submit.disabled).toBe(true)
    expect(textOf(submit)).toContain('Importing…')
    expect(q<HTMLButtonElement>('example-import-close').disabled).toBe(true)
    expect(q<HTMLButtonElement>('example-import-cancel').disabled).toBe(true)
    expect(q<HTMLButtonElement>('example-import-settings').disabled).toBe(true)
    expect(q<HTMLButtonElement>('example-import-clear').disabled).toBe(true)
    expect(q<HTMLButtonElement>('example-import-browse').disabled).toBe(true)
    expect(qa('example-import-remove').every((button) => (button as HTMLButtonElement).disabled)).toBe(
      true,
    )

    // The second upload starts only after the first settles.
    firstDeferred.resolve({ success: true })
    await settle()
    expect(api.importExampleImages).toHaveBeenCalledTimes(2)
    expect(api.importExampleImages.mock.calls[1][0]).toEqual({
      modelHash: HASH,
      modelPath: MODEL_PATH,
      files: [second],
    })
    rows = qa('example-import-row')
    expect(rows.map((row) => row.getAttribute('data-status'))).toEqual(['done', 'uploading'])
    expect(textOf(rows[0])).toContain('Imported')

    secondDeferred.resolve({ success: true })
    await settle()

    expect(api.importExampleImages).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('imported')).toEqual([[{ count: 2, errors: [] }]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(qExists('example-import-row')).toBe(false)
    expect(qExists('example-import-error')).toBe(false)
    expect(q<HTMLButtonElement>('example-import-submit').disabled).toBe(true)
    expect(textOf(q('example-import-dialog'))).toContain('0 files · —')
  })

  it('keeps failed rows after a partial run, emits imported with errors, and retries only failed files', async () => {
    const wrapper = mountDialog()
    await settle()
    const good = makeFile('good.png', 2048)
    const bad = makeFile('bad.png', 1024)
    await selectFiles([good, bad])

    api.importExampleImages.mockImplementation(async ({ files }: { files: File[] }) => {
      if (files[0].name === 'bad.png') throw new Error('Disk full')
      return { success: true }
    })

    await click(q('example-import-submit'))

    expect(api.importExampleImages).toHaveBeenCalledTimes(2)
    expect(api.importExampleImages.mock.calls.map((call) => call[0].files)).toEqual([[good], [bad]])
    expect(wrapper.emitted('imported')).toEqual([[{ count: 1, errors: ['Disk full'] }]])
    expect(wrapper.emitted('close')).toBeUndefined()

    const rows = qa('example-import-row')
    expect(rows).toHaveLength(1)
    expect(rows[0].getAttribute('data-status')).toBe('error')
    expect(textOf(rows[0])).toContain('bad.png')
    expect(textOf(rows[0])).toContain('Disk full')

    const summary = q('example-import-error')
    expect(textOf(summary)).toContain('1 file could not be imported.')
    expect(textOf(rows[0])).toContain('Disk full')
    const submit = q<HTMLButtonElement>('example-import-submit')
    expect(submit.disabled).toBe(false)
    expect(textOf(submit)).toContain('Retry 1 failed')
    expect(textOf(q('example-import-dialog'))).toContain('1 file ·')
    expect(textOf(q('example-import-dialog'))).toContain('1 file · 1.0 KB')
    expect(q<HTMLButtonElement>('example-import-clear').disabled).toBe(false)

    // Retry only the failed file; success then closes and clears it.
    api.importExampleImages.mockReset()
    api.importExampleImages.mockResolvedValue({ success: true })
    await click(q('example-import-submit'))

    expect(api.importExampleImages).toHaveBeenCalledTimes(1)
    expect(api.importExampleImages.mock.calls[0][0]).toEqual({
      modelHash: HASH,
      modelPath: MODEL_PATH,
      files: [bad],
    })
    expect(wrapper.emitted('imported')).toEqual([
      [{ count: 1, errors: ['Disk full'] }],
      [{ count: 1, errors: [] }],
    ])
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(qExists('example-import-error')).toBe(false)
    expect(qExists('example-import-row')).toBe(false)
    expect(q<HTMLButtonElement>('example-import-submit').disabled).toBe(true)
  })

  it('shows every failure and offers Retry N failed when the whole batch fails', async () => {
    const wrapper = mountDialog()
    await settle()
    const first = makeFile('a.png', 2048)
    const second = makeFile('b.png', 1024)
    await selectFiles([first, second])

    api.importExampleImages
      .mockResolvedValueOnce({ success: false, error: 'Quota exceeded' })
      .mockRejectedValueOnce(new Error('Network down'))

    await click(q('example-import-submit'))

    expect(api.importExampleImages).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('imported')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()

    const rows = qa('example-import-row')
    expect(rows.map((row) => row.getAttribute('data-status'))).toEqual(['error', 'error'])
    expect(textOf(rows[0])).toContain('Quota exceeded')
    expect(textOf(rows[1])).toContain('Network down')

    const summary = q('example-import-error')
    expect(textOf(summary)).toContain('2 files could not be imported.')
    expect(textOf(rows[0])).toContain('Quota exceeded')
    expect(textOf(rows[1])).toContain('Network down')

    const submit = q<HTMLButtonElement>('example-import-submit')
    expect(submit.disabled).toBe(false)
    expect(textOf(submit)).toContain('Retry 2 failed')
    expect(textOf(q('example-import-dialog'))).toContain('2 files ·')

    // Retrying hits both failed rows again and closes once everything succeeds.
    api.importExampleImages.mockReset()
    api.importExampleImages.mockResolvedValue({ success: true })
    await click(q('example-import-submit'))
    expect(api.importExampleImages).toHaveBeenCalledTimes(2)
    expect(api.importExampleImages.mock.calls.map((call) => call[0].files)).toEqual([
      [first],
      [second],
    ])
    expect(wrapper.emitted('imported')).toEqual([[{ count: 2, errors: [] }]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(qExists('example-import-queue')).toBe(false)
  })

  it('falls back to a readable message when a failed response carries no detail', async () => {
    const wrapper = mountDialog()
    await settle()
    await selectFiles([makeFile('silent.png', 1024)])
    api.importExampleImages.mockResolvedValue({ success: false })

    await click(q('example-import-submit'))

    expect(wrapper.emitted('imported')).toBeUndefined()
    expect(q('example-import-row').getAttribute('data-status')).toBe('error')
    const summary = q('example-import-error')
    expect(textOf(q('example-import-row'))).toContain('Could not import this file.')
    expect(textOf(q<HTMLButtonElement>('example-import-submit'))).toContain('Retry 1 failed')
  })
})

describe('ExampleImportDialog — close paths, busy guard and focus', () => {
  it('closes on Escape when idle and restores focus to the trigger', async () => {
    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.textContent = 'Import examples'
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountDialog()
    await settle()
    expect(document.activeElement).toBe(q('example-import-close'))

    pressKey('Escape')
    await nextTick()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(document.activeElement).toBe(trigger)
  })

  it('closes on overlay click or pointerdown when idle', async () => {
    const first = mountDialog()
    await settle()
    q('example-import-overlay').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(first.emitted('close')).toHaveLength(1)

    await first.setProps({ open: false })
    await settle()

    const second = mountDialog()
    await settle()
    q('example-import-overlay').dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(second.emitted('close')).toHaveLength(1)
  })

  it('blocks closing, removal, clearing and double submits while an import is running', async () => {
    const wrapper = mountDialog()
    await settle()
    const first = makeFile('first.png', 2048)
    const second = makeFile('second.png', 1024)
    await selectFiles([first, second])

    const deferred = createDeferred<{ success: boolean }>()
    api.importExampleImages
      .mockReturnValueOnce(deferred.promise)
      .mockResolvedValueOnce({ success: true })

    // Double-clicking submit must not start a second run.
    const submit = q('example-import-submit')
    submit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await nextTick()
    submit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(api.importExampleImages).toHaveBeenCalledTimes(1)

    // Every close path and queue mutation is ignored while busy.
    pressKey('Escape')
    const overlay = q('example-import-overlay')
    overlay.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
    overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await click(q('example-import-close'))
    await click(q('example-import-cancel'))
    await click(qa('example-import-remove')[0])
    await click(q('example-import-clear'))
    await click(q('example-import-settings'))
    expect(qa('example-import-row')).toHaveLength(2)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.emitted('open-settings')).toBeUndefined()
    expect(api.importExampleImages).toHaveBeenCalledTimes(1)

    deferred.resolve({ success: true })
    await settle()
    expect(api.importExampleImages).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('imported')).toEqual([[{ count: 2, errors: [] }]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('focuses the first control, traps Tab, and restores focus to the trigger when closed', async () => {
    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.textContent = 'Import examples'
    document.body.appendChild(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    const wrapper = mountDialog()
    await settle()
    expect(document.activeElement).toBe(q('example-import-close'))

    const pressTab = (shiftKey = false) => {
      pressKey('Tab', { shiftKey }, document.activeElement ?? document.body)
    }
    pressTab()
    expect(document.activeElement).toBe(q('example-import-browse'))
    pressTab()
    expect(document.activeElement).toBe(q('example-import-settings'))
    pressTab()
    expect(document.activeElement).toBe(q('example-import-cancel'))
    pressTab()
    expect(document.activeElement).toBe(q('example-import-close'))
    pressTab(true)
    expect(document.activeElement).toBe(q('example-import-cancel'))

    await wrapper.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(trigger)
  })

  it('does not steal focus back from an external control focused before close', async () => {
    const trigger = document.createElement('button')
    trigger.type = 'button'
    document.body.appendChild(trigger)
    trigger.focus()

    const external = document.createElement('button')
    external.type = 'button'
    document.body.appendChild(external)

    const wrapper = mountDialog()
    await settle()
    expect(document.activeElement).not.toBe(trigger)

    external.focus()
    await wrapper.setProps({ open: false })
    await settle()
    expect(document.activeElement).toBe(external)
  })

  it('ignores an in-flight import after the dialog closes and reopens cleanly', async () => {
    const wrapper = mountDialog()
    await settle()
    await selectFiles([makeFile('first.png', 2048)])
    const deferred = createDeferred<{ success: boolean }>()
    api.importExampleImages.mockReturnValueOnce(deferred.promise)
    await click(q('example-import-submit'))
    expect(api.importExampleImages).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ open: false })
    await settle()
    expect(qExists('example-import-dialog')).toBe(false)

    deferred.reject(new Error('late failure'))
    await settle()
    expect(wrapper.emitted('imported')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.setProps({ open: true })
    await settle()
    expect(qExists('example-import-row')).toBe(false)
    expect(q<HTMLButtonElement>('example-import-submit').disabled).toBe(true)
    expect(wrapper.emitted('imported')).toBeUndefined()
  })

  it('ignores an in-flight import after unmount', async () => {
    const wrapper = mountDialog()
    await settle()
    await selectFiles([makeFile('first.png', 2048)])
    const deferred = createDeferred<{ success: boolean }>()
    api.importExampleImages.mockReturnValueOnce(deferred.promise)
    await click(q('example-import-submit'))
    expect(api.importExampleImages).toHaveBeenCalledTimes(1)

    unmount(wrapper)
    deferred.reject(new Error('late failure'))
    await settle()
    expect(wrapper.emitted('imported')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('emits open-settings from Change in Settings without closing', async () => {
    const wrapper = mountDialog()
    await settle()
    await click(q('example-import-settings'))
    expect(wrapper.emitted('open-settings')).toHaveLength(1)
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(qExists('example-import-dialog')).toBe(true)
  })
})
