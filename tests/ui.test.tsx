import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TopBar } from '../src/components/layout/TopBar'
import { PropertiesPanel } from '../src/components/properties/PropertiesPanel'
import { addAnnotations } from '../src/features/annotations/annotations'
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
  print: vi.fn(),
  save: vi.fn(),
  saveAs: vi.fn(),
}))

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
