/** User actions on the current selection, clipboard and pages. */
import {
  addAnnotations,
  deleteAnnotations,
  duplicateAnnotation,
  findAnnotations,
  pageAnnotations,
} from '../features/annotations/annotations'
import { addBlankPage, deletePages, duplicatePages, rotatePages } from '../features/pdf/pageOps'
import { useEditorStore } from '../stores/editorStore'
import { useUiStore } from '../stores/uiStore'
import type { Annotation } from '../types'
import { createId } from '../utils/ids'

let clipboard: { annotations: Annotation[]; pageId: string; pastes: number } | null = null

const editor = () => useEditorStore.getState()

function pageOf(annotationId: string): string | undefined {
  const { doc } = editor()
  return Object.entries(doc?.annotations ?? {}).find(([, list]) =>
    list.some((a) => a.id === annotationId),
  )?.[0]
}

export function deleteSelection() {
  const { selectedIds, commit } = editor()
  if (selectedIds.length) commit('Delete', (doc) => deleteAnnotations(doc, selectedIds))
}

export function copySelection(): boolean {
  const { doc, selectedIds } = editor()
  if (!doc || !selectedIds.length) return false
  clipboard = {
    annotations: findAnnotations(doc, selectedIds),
    pageId: pageOf(selectedIds[0]) ?? '',
    pastes: 0,
  }
  return true
}

export function pasteClipboard() {
  const { currentPageId, commit, select } = editor()
  if (!clipboard || !currentPageId) return
  // Offset repeated pastes so that copies do not hide each other.
  const step = clipboard.pageId === currentPageId ? ++clipboard.pastes : clipboard.pastes++
  const copies = clipboard.annotations.map((a) => duplicateAnnotation(a, step * 12))
  commit('Paste', (doc) => addAnnotations(doc, currentPageId, copies))
  useUiStore.getState().setTool('select')
  select(copies.map((a) => a.id))
}

export function duplicateSelection() {
  const { doc, selectedIds, commit, select } = editor()
  if (!doc) return
  const copies = findAnnotations(doc, selectedIds).map((original) => ({
    pageId: pageOf(original.id)!,
    copy: duplicateAnnotation(original),
  }))
  if (!copies.length) return
  commit('Duplicate', (current) =>
    copies.reduce((next, { pageId, copy }) => addAnnotations(next, pageId, [copy]), current),
  )
  select(copies.map(({ copy }) => copy.id))
}

export function selectAllOnPage() {
  const { doc, currentPageId, select } = editor()
  if (!doc) return
  useUiStore.getState().setTool('select')
  select(pageAnnotations(doc, currentPageId).map((a) => a.id))
}

export function targetPages(): string[] {
  const { selectedPageIds, currentPageId } = editor()
  return selectedPageIds.length ? selectedPageIds : [currentPageId]
}

export function insertBlankPage() {
  const { commit, currentPageId, goToPage } = editor()
  let added = ''
  commit('Add page', (doc) => {
    const result = addBlankPage(doc, currentPageId)
    added = result.pageId
    return result.doc
  })
  if (added) goToPage(added)
}

export function removePages(ids = targetPages()) {
  editor().commit('Delete pages', (doc) => deletePages(doc, ids))
}

export function copyPages(ids = targetPages()) {
  editor().commit('Duplicate pages', (doc) => duplicatePages(doc, ids))
}

export function turnPages(degrees: number, ids = targetPages()) {
  editor().commit('Rotate pages', (doc) => rotatePages(doc, ids, degrees), `rotate:${createId()}`)
}
