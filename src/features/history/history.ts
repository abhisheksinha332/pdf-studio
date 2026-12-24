/**
 * Command history. Each entry holds the document as it was before (undo) or after (redo)
 * the command; unchanged pages and annotations are shared, so entries are cheap.
 */
import type { EditorDocument } from '../../types'

export interface HistoryEntry {
  label: string
  doc: EditorDocument
  coalesceKey?: string
  time: number
}

export interface History {
  past: HistoryEntry[]
  future: HistoryEntry[]
}

export const HISTORY_LIMIT = 200
const COALESCE_MS = 1000

export const emptyHistory: History = { past: [], future: [] }

/** Records that `before` was replaced. Rapid edits with the same key merge into one step. */
export function recordChange(
  history: History,
  before: EditorDocument,
  label: string,
  coalesceKey?: string,
  now = Date.now(),
): History {
  const last = history.past[history.past.length - 1]
  if (
    coalesceKey &&
    last?.coalesceKey === coalesceKey &&
    now - last.time < COALESCE_MS &&
    !history.future.length
  ) {
    return { past: [...history.past.slice(0, -1), { ...last, time: now }], future: [] }
  }
  const past = [...history.past, { label, doc: before, coalesceKey, time: now }]
  return { past: past.slice(-HISTORY_LIMIT), future: [] }
}

export function undo(history: History, current: EditorDocument) {
  const entry = history.past[history.past.length - 1]
  if (!entry) return null
  return {
    doc: entry.doc,
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, { ...entry, doc: current, coalesceKey: undefined }],
    },
  }
}

export function redo(history: History, current: EditorDocument) {
  const entry = history.future[history.future.length - 1]
  if (!entry) return null
  return {
    doc: entry.doc,
    history: {
      past: [...history.past, { ...entry, doc: current }],
      future: history.future.slice(0, -1),
    },
  }
}
