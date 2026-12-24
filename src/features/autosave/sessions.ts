/** Reading and writing editing sessions, including validation of stored data. */
import type { Annotation, EditorDocument } from '../../types'
import { db, SCHEMA_VERSION, type FileRecord, type SessionRecord } from './db'

export class CorruptSessionError extends Error {
  constructor(reason: string) {
    super(`The saved editing data for this document is damaged (${reason}).`)
    this.name = 'CorruptSessionError'
  }
}

export type SessionUpdate = Omit<SessionRecord, 'schemaVersion' | 'createdAt' | 'updatedAt'>

const isNumber = (value: unknown): value is number => Number.isFinite(value)
const numbers = (value: unknown) => Array.isArray(value) && value.every(isNumber)
const isRect = (value: unknown) => {
  const r = value as Record<string, unknown> | null
  return !!r && [r.x, r.y, r.width, r.height].every(isNumber)
}

function isAnnotation(value: unknown): value is Annotation {
  const a = value as Record<string, unknown> | null
  if (!a || typeof a.id !== 'string' || !isNumber(a.opacity)) return false
  switch (a.type) {
    case 'stroke':
    case 'line':
      return numbers(a.points) && isNumber(a.width)
    case 'shape':
      return isRect(a) && isNumber(a.rotation)
    case 'text':
    case 'note':
      return isRect(a) && typeof a.text === 'string'
    case 'image':
      return isRect(a) && typeof a.src === 'string' && a.src.startsWith('data:image/')
    case 'markup':
      return Array.isArray(a.rects) && a.rects.every(isRect)
    case 'comment':
      return isNumber(a.x) && isNumber(a.y) && typeof a.text === 'string'
    default:
      return false
  }
}

export function assertValidDocument(doc: EditorDocument): void {
  if (!doc || !Array.isArray(doc.pages) || !doc.pages.length) {
    throw new CorruptSessionError('no pages')
  }
  for (const page of doc.pages) {
    const sourceOk = page.source === null || (Number.isInteger(page.source) && page.source >= 0)
    if (typeof page.id !== 'string' || !isRect(page.box) || !sourceOk) {
      throw new CorruptSessionError('invalid page')
    }
  }
  if (!doc.annotations || typeof doc.annotations !== 'object') {
    throw new CorruptSessionError('no annotation table')
  }
  for (const list of Object.values(doc.annotations)) {
    if (!Array.isArray(list) || !list.every(isAnnotation)) {
      throw new CorruptSessionError('invalid annotation')
    }
  }
}

/** Writes the session atomically; the original file is stored only once. */
export async function writeSession(
  update: SessionUpdate,
  bytes: Uint8Array | null,
): Promise<void> {
  await db.transaction('rw', db.sessions, db.files, async () => {
    const existing = await db.sessions.get(update.id)
    const now = Date.now()
    await db.sessions.put({
      ...update,
      schemaVersion: SCHEMA_VERSION,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    })
    if (!(await db.files.where('sessionId').equals(update.id).count())) {
      await db.files.put({ sessionId: update.id, bytes })
    }
  })
}

export async function readSession(
  id: string,
): Promise<{ session: SessionRecord; file: FileRecord } | null> {
  const [session, file] = await Promise.all([db.sessions.get(id), db.files.get(id)])
  if (!session) return null
  if (session.schemaVersion !== SCHEMA_VERSION) {
    throw new CorruptSessionError(`unsupported version ${session.schemaVersion}`)
  }
  if (!file) throw new CorruptSessionError('original file missing')
  assertValidDocument(session.doc)
  if (!file.bytes && session.doc.pages.some((page) => page.source !== null)) {
    throw new CorruptSessionError('original file missing')
  }
  return { session, file }
}

export function listSessions(): Promise<SessionRecord[]> {
  return db.sessions.orderBy('updatedAt').reverse().toArray()
}

export async function deleteSession(id: string): Promise<void> {
  await db.transaction('rw', db.sessions, db.files, async () => {
    await db.sessions.delete(id)
    await db.files.delete(id)
  })
}
