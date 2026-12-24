import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoSaver } from '../src/features/autosave/AutoSaver'
import { db } from '../src/features/autosave/db'
import {
  CorruptSessionError,
  deleteSession,
  listSessions,
  readSession,
  writeSession,
  type SessionUpdate,
} from '../src/features/autosave/sessions'
import { createBlankPage } from '../src/features/pdf/pageOps'
import type { SaveStatus } from '../src/types'

describe('AutoSaver', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('debounces edits and reports each state', async () => {
    const statuses: SaveStatus[] = []
    const save = vi.fn(async () => undefined)
    const saver = new AutoSaver(save, (status) => statuses.push(status))
    saver.markDirty()
    await vi.advanceTimersByTimeAsync(600)
    saver.markDirty()
    await vi.advanceTimersByTimeAsync(600)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    expect(save).toHaveBeenCalledTimes(1)
    expect(statuses).toEqual(['unsaved', 'unsaved', 'saving', 'saved'])
  })

  it('stays unsaved after a failure and succeeds on a later flush', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let message = ''
    let fail = true
    const saver = new AutoSaver(
      async () => {
        if (fail) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
      },
      (status, error) => {
        if (status === 'error') message = error!
      },
    )
    saver.markDirty()
    expect(await saver.flush()).toBe(false)
    expect(message).toMatch(/storage is full/i)
    fail = false
    expect(await saver.flush()).toBe(true)
  })

  it('saves again when an edit arrives during a write', async () => {
    let finish = () => {}
    const save = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const saver = new AutoSaver(save, () => undefined)
    saver.markDirty()
    const first = saver.flush()
    saver.markDirty()
    finish()
    expect(await first).toBe(false)
    const second = saver.flush()
    finish()
    expect(await second).toBe(true)
    expect(save).toHaveBeenCalledTimes(2)
  })
})

describe('session storage', () => {
  const page = createBlankPage()
  const update: SessionUpdate = {
    id: 's1',
    name: 'Report.pdf',
    pageCount: 1,
    view: { currentPageId: page.id, zoom: 1.5, fitMode: null, viewMode: 'continuous' },
    doc: {
      pages: [page],
      annotations: {
        [page.id]: [
          { id: 'c', type: 'comment', x: 1, y: 2, rotation: 0, text: 'Hi', color: '#000', opacity: 1 },
        ],
      },
    },
  }

  beforeEach(async () => {
    await Promise.all([db.sessions.clear(), db.files.clear()])
  })

  it('restores the document, view, metadata and original file', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    await writeSession(update, bytes)
    const first = (await readSession('s1'))!
    await writeSession({ ...update, name: 'Renamed.pdf' }, bytes)
    const restored = (await readSession('s1'))!
    expect(restored.session.doc).toEqual(update.doc)
    expect(restored.session.view.zoom).toBe(1.5)
    expect(restored.session.name).toBe('Renamed.pdf')
    expect(restored.session.createdAt).toBe(first.session.createdAt)
    expect([...restored.file.bytes!]).toEqual([1, 2, 3])
    expect(await listSessions()).toHaveLength(1)
    await deleteSession('s1')
    expect(await readSession('s1')).toBeNull()
  })

  it.each([
    ['damaged annotations', { doc: { pages: [page], annotations: { a: [{ type: 'stroke' }] } } }],
    ['no pages', { doc: { pages: [], annotations: {} } }],
    ['unknown schema version', { schemaVersion: 99 }],
  ])('rejects data with %s', async (_name, damage) => {
    await writeSession(update, null)
    await db.sessions.update('s1', damage as object)
    await expect(readSession('s1')).rejects.toThrow(CorruptSessionError)
  })
})
