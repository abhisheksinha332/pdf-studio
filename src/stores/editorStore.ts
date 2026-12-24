/** The open document, its history and the current selection. */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { create } from 'zustand'
import { emptyHistory, recordChange, redo, undo, type History } from '../features/history/history'
import type { EditorDocument } from '../types'

export interface OpenSession {
  sessionId: string
  name: string
  doc: EditorDocument
  /** Null for documents that consist only of blank pages. */
  pdf: PDFDocumentProxy | null
  /** Why the document cannot be exported, or null if it can. */
  exportBlocker: string | null
}

export interface EditorState {
  session: Omit<OpenSession, 'doc'> | null
  doc: EditorDocument | null
  history: History
  /** Increments on every document change; auto-save watches it. */
  revision: number
  selectedIds: string[]
  currentPageId: string
  selectedPageIds: string[]
  /** Set to ask the workspace to scroll to a page. */
  scrollRequest: { pageId: string; nonce: number } | null

  open: (session: OpenSession, currentPageId?: string) => void
  close: () => void
  rename: (name: string) => void
  commit: (
    label: string,
    change: (doc: EditorDocument) => EditorDocument,
    coalesceKey?: string,
  ) => void
  undo: () => void
  redo: () => void
  /** Corrects derived data, such as measured text height, without adding an undo step. */
  amend: (change: (doc: EditorDocument) => EditorDocument) => void
  select: (ids: string[]) => void
  setCurrentPage: (pageId: string) => void
  goToPage: (pageId: string) => void
  setSelectedPages: (ids: string[]) => void
}

/** Drops selections that point at things which no longer exist. */
function reconcile(state: EditorState, doc: EditorDocument) {
  const pageIds = new Set(doc.pages.map((page) => page.id))
  const annotationIds = new Set(
    Object.values(doc.annotations).flatMap((list) => list.map((a) => a.id)),
  )
  let currentPageId = state.currentPageId
  if (!pageIds.has(currentPageId)) {
    const oldIndex = state.doc?.pages.findIndex((page) => page.id === currentPageId) ?? 0
    currentPageId = doc.pages[Math.max(0, Math.min(oldIndex, doc.pages.length - 1))].id
  }
  return {
    currentPageId,
    selectedIds: state.selectedIds.filter((id) => annotationIds.has(id)),
    selectedPageIds: state.selectedPageIds.filter((id) => pageIds.has(id)),
  }
}

export const useEditorStore = create<EditorState>()((set, get) => ({
  session: null,
  doc: null,
  history: emptyHistory,
  revision: 0,
  selectedIds: [],
  currentPageId: '',
  selectedPageIds: [],
  scrollRequest: null,

  open: ({ doc, ...session }, currentPageId) => {
    const current = doc.pages.find((page) => page.id === currentPageId)?.id ?? doc.pages[0].id
    set({
      session,
      doc,
      history: emptyHistory,
      revision: 0,
      selectedIds: [],
      currentPageId: current,
      selectedPageIds: [],
      scrollRequest: { pageId: current, nonce: Date.now() },
    })
  },

  close: () =>
    set({
      session: null,
      doc: null,
      history: emptyHistory,
      revision: 0,
      selectedIds: [],
      currentPageId: '',
      selectedPageIds: [],
      scrollRequest: null,
    }),

  rename: (name) => {
    const { session, revision } = get()
    if (!session || !name.trim() || name === session.name) return
    set({ session: { ...session, name: name.trim() }, revision: revision + 1 })
  },

  commit: (label, change, coalesceKey) => {
    const state = get()
    if (!state.doc) return
    const next = change(state.doc)
    if (next === state.doc) return
    set({
      doc: next,
      history: recordChange(state.history, state.doc, label, coalesceKey),
      revision: state.revision + 1,
      ...reconcile(state, next),
    })
  },

  undo: () => {
    const state = get()
    const result = state.doc && undo(state.history, state.doc)
    if (!result) return
    set({ ...result, revision: state.revision + 1, ...reconcile(state, result.doc) })
  },

  redo: () => {
    const state = get()
    const result = state.doc && redo(state.history, state.doc)
    if (!result) return
    set({ ...result, revision: state.revision + 1, ...reconcile(state, result.doc) })
  },

  amend: (change) => {
    const { doc, revision } = get()
    const next = doc && change(doc)
    if (next && next !== doc) set({ doc: next, revision: revision + 1 })
  },

  select: (ids) => {
    const current = get().selectedIds
    if (ids.length === current.length && ids.every((id, i) => id === current[i])) return
    set({ selectedIds: ids })
  },

  setCurrentPage: (currentPageId) => {
    if (currentPageId !== get().currentPageId) set({ currentPageId })
  },

  goToPage: (pageId) =>
    set({ currentPageId: pageId, scrollRequest: { pageId, nonce: Date.now() } }),

  setSelectedPages: (selectedPageIds) => set({ selectedPageIds }),
}))
