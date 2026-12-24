import { useEffect } from 'react'
import { print, save, saveAs } from '../services/documentService'
import {
  copySelection,
  deleteSelection,
  pasteClipboard,
  selectAllOnPage,
} from '../services/editorActions'
import { useEditorStore } from '../stores/editorStore'
import { useUiStore } from '../stores/uiStore'

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLInputElement) {
    return !['range', 'checkbox', 'radio', 'color', 'button', 'file'].includes(target.type)
  }
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  )
}

/** Runs the shortcut for a key event and reports whether it was handled. */
export function handleShortcut(event: KeyboardEvent, open: () => void): boolean {
  if (document.querySelector('dialog[open]')) return false
  const key = event.key.toLowerCase()
  const mod = event.ctrlKey || event.metaKey
  const editor = useEditorStore.getState()
  const ui = useUiStore.getState()
  const hasDocument = editor.session !== null

  // These replace browser dialogs, so they apply even while typing.
  if (mod && !event.altKey) {
    if (key === 'o') {
      open()
      return true
    }
    if (key === 's') {
      if (hasDocument) void (event.shiftKey ? saveAs() : save())
      return true
    }
    if (key === 'p' && hasDocument) {
      void print()
      return true
    }
  }
  if (!hasDocument || isTypingTarget(event.target) || event.altKey) return false

  if (mod) {
    if (key === 'z') {
      if (event.shiftKey) editor.redo()
      else editor.undo()
    } else if (key === 'y') editor.redo()
    else if (key === 'c') {
      // Leave copying of selected document text to the browser.
      if (window.getSelection()?.toString()) return false
      return copySelection()
    } else if (key === 'v') pasteClipboard()
    else if (key === 'a') selectAllOnPage()
    else return false
    return true
  }

  if (key === 'delete' || key === 'backspace') deleteSelection()
  else if (key === 'escape') {
    editor.select([])
    ui.setTool('select')
  } else if (key === '+' || key === '=') ui.setZoom(ui.zoom * 1.2)
  else if (key === '-') ui.setZoom(ui.zoom / 1.2)
  else return false
  return true
}

export function useKeyboardShortcuts(open: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (handleShortcut(event, open)) event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])
}
