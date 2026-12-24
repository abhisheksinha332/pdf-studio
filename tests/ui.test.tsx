import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CompressDialog } from '../src/components/dialogs/CompressDialog'
import { TopBar } from '../src/components/layout/TopBar'
import { PropertiesPanel } from '../src/components/properties/PropertiesPanel'
import { addAnnotations } from '../src/features/annotations/annotations'
import { startCompression, type CompressionResult } from '../src/features/compress/compressor'
import { downloadPdf } from '../src/features/export/files'
import { createBlankPage } from '../src/features/pdf/pageOps'
import { handleShortcut } from '../src/hooks/useKeyboardShortcuts'
import { useEditorStore } from '../src/stores/editorStore'
import { useSaveStore } from '../src/stores/saveStore'
import { useUiStore } from '../src/stores/uiStore'
import type { DrawingStroke } from '../src/types'

vi.mock('../src/services/documentService', () => ({
  autosaver: { markDirty: vi.fn() },
  closeDocument: vi.fn(),
  download: vi.fn(),
  newBlankDocument: vi.fn(),
  originalFileSize: () => 2048,
  prepareForCompression: async () => ({ bytes: new Uint8Array(2048), edited: false }),
  print: vi.fn(),
  save: vi.fn(),
  saveAs: vi.fn(),
}))
// Workers and real downloads are covered by the browser tests.
vi.mock('../src/features/compress/compressor', () => ({ startCompression: vi.fn() }))
vi.mock('../src/features/export/files', () => ({ downloadPdf: vi.fn() }))

const page = createBlankPage()
const stroke: DrawingStroke = {
  id: 'a',
  type: 'stroke',
  kind: 'pencil',
  points: [0, 0, 10, 10],
  color: '#1d4ed8',
  width: 2,
  opacity: 1,
}
const count = () => useEditorStore.getState().doc!.annotations[page.id]?.length ?? 0

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = window) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, ...init })
  Object.defineProperty(event, 'target', { value: target })
  let handled = false
  act(() => {
    handled = handleShortcut(event, vi.fn())
  })
  return handled
}

beforeEach(() => {
  useEditorStore.getState().open({
    sessionId: 's',
    name: 'Test.pdf',
    pdf: null,
    exportBlocker: null,
    doc: { pages: [page], annotations: {} },
  })
  useEditorStore.getState().commit('Draw', (doc) => addAnnotations(doc, page.id, [stroke]))
})
afterEach(cleanup)

describe('keyboard shortcuts', () => {
  it('undoes and redoes with both redo combinations', () => {
    press('z', { ctrlKey: true })
    expect(count()).toBe(0)
    press('y', { ctrlKey: true })
    expect(count()).toBe(1)
    press('z', { metaKey: true })
    press('Z', { ctrlKey: true, shiftKey: true })
    expect(count()).toBe(1)
  })

  it('copies, pastes, selects all and deletes annotations', () => {
    press('a', { ctrlKey: true })
    press('c', { ctrlKey: true })
    press('v', { ctrlKey: true })
    expect(count()).toBe(2)
    press('a', { ctrlKey: true })
    press('Delete')
    expect(count()).toBe(0)
  })

  it('does not act on keys typed into a text field', () => {
    const input = document.createElement('textarea')
    expect(press('Delete', {}, input)).toBe(false)
    expect(press('z', { ctrlKey: true }, input)).toBe(false)
    expect(count()).toBe(1)
  })
})

describe('top bar', () => {
  it('shows each save state and enables undo only when there is history', () => {
    render(<TopBar onOpen={() => undefined} />)
    const status = () => screen.getByTestId('save-status').textContent
    for (const [state, label] of [
      ['saving', 'Saving…'],
      ['unsaved', 'Unsaved changes'],
      ['error', 'Save failed'],
      ['saved', 'All changes saved'],
    ] as const) {
      act(() => useSaveStore.getState().setStatus(state))
      expect(status()).toContain(label)
    }
    const undo = screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' })
    expect(undo.disabled).toBe(false)
    fireEvent.click(undo)
    expect(undo.disabled).toBe(true)
  })
})

describe('compress dialog', () => {
  const cancel = vi.fn()
  const report = { images: 1, optimisedImages: 1, downsampledImages: 1, skipped: {}, duplicatesRemoved: 0, signed: false }
  const answer = (result: Promise<Uint8Array>) =>
    vi.mocked(startCompression).mockReturnValue({
      cancel,
      result: result.then(
        (bytes) => ({ bytes, report, pdf: { loadingTask: { destroy: vi.fn() } } }) as unknown as CompressionResult,
      ),
    })
  const click = (name: string | RegExp) =>
    act(async () => void fireEvent.click(screen.getByRole('button', { name, hidden: true })))
  const results = () => screen.getByTestId('compress-results').textContent

  beforeEach(() => vi.clearAllMocks())

  it('opens from the toolbar', () => {
    render(<TopBar onOpen={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Compress PDF' }))
    expect(useUiStore.getState().compressOpen).toBe(true)
  })

  it('compresses at the chosen level, reports real sizes and downloads without editing', async () => {
    answer(Promise.resolve(new Uint8Array(512)))
    const before = useEditorStore.getState()
    render(<CompressDialog />)
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /balanced/, hidden: true }).checked).toBe(true)
    expect(screen.getByText('2.0 KB')).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: /smallest file/, hidden: true }))
    expect(screen.getByText(/visibly reduce image quality/)).toBeTruthy()
    await click('Start compression')
    expect(vi.mocked(startCompression).mock.calls[0][1]).toBe('high')
    expect(results()).toContain('Compressed size512 B')
    expect(results()).toContain('Space saved1.5 KB')
    expect(results()).toContain('Reduction75.0%')

    await click('Download compressed PDF')
    expect(downloadPdf).toHaveBeenCalledWith(expect.any(Uint8Array), 'Test-compressed.pdf')
    expect(useEditorStore.getState().doc).toBe(before.doc)
    expect(useEditorStore.getState().history).toBe(before.history)
    expect(useEditorStore.getState().revision).toBe(before.revision)
  })

  it('does not claim a reduction or offer a download when the output is larger', async () => {
    answer(Promise.resolve(new Uint8Array(4096)))
    render(<CompressDialog />)
    await click('Start compression')
    expect(results()).toContain('did not reduce the size')
    expect(results()).toContain('ReductionNo reduction')
    expect(screen.queryByRole('button', { name: 'Download compressed PDF', hidden: true })).toBeNull()
  })

  it('explains failures and allows another attempt', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    answer(Promise.reject(new Error('This PDF is damaged.')))
    render(<CompressDialog />)
    await click('Start compression')
    expect(screen.getByText(/This PDF is damaged\. Your document is unchanged\./)).toBeTruthy()
    await click('Try again')
    expect(screen.getByRole('button', { name: 'Start compression', hidden: true })).toBeTruthy()
  })

  it('cancels a running job', async () => {
    answer(new Promise(() => undefined))
    render(<CompressDialog />)
    await click('Start compression')
    // No invented percentage: the bar is indeterminate until the engine reports counts.
    expect(screen.getByLabelText('Compression progress').hasAttribute('value')).toBe(false)
    await click('Cancel compression')
    expect(cancel).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Start compression', hidden: true })).toBeTruthy()
  })
})

describe('properties panel', () => {
  it('edits tool settings, or the selected object when there is one', () => {
    act(() => useUiStore.getState().setTool('pencil'))
    render(<PropertiesPanel />)
    fireEvent.change(screen.getByRole('slider', { name: /Stroke width/ }), { target: { value: '9' } })
    expect(useUiStore.getState().settings.pencil.width).toBe(9)

    act(() => useEditorStore.getState().select(['a']))
    for (const value of ['5', '7']) {
      fireEvent.change(screen.getByRole('slider', { name: /Stroke width/ }), { target: { value } })
    }
    const [edited] = useEditorStore.getState().doc!.annotations[page.id]
    expect((edited as DrawingStroke).width).toBe(7)
    // The two slider events form a single undo step.
    expect(useEditorStore.getState().history.past).toHaveLength(2)
  })
})
