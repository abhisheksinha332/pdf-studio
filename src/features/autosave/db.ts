/** IndexedDB schema. Bump SCHEMA_VERSION and add a Dexie version() when the shape changes. */
import Dexie, { type Table } from 'dexie'
import type { EditorDocument, ViewState } from '../../types'

export const SCHEMA_VERSION = 1

export interface SessionRecord {
  id: string
  schemaVersion: number
  name: string
  createdAt: number
  updatedAt: number
  pageCount: number
  doc: EditorDocument
  view: ViewState
  /** Present when the user opened or saved through the File System Access API. */
  fileHandle?: FileSystemFileHandle
}

export interface FileRecord {
  sessionId: string
  /** Original PDF bytes, or null for documents made of blank pages. */
  bytes: Uint8Array | null
}

export interface SignatureRecord {
  id: string
  src: string
  width: number
  height: number
  createdAt: number
}

class StudioDatabase extends Dexie {
  sessions!: Table<SessionRecord, string>
  files!: Table<FileRecord, string>
  signatures!: Table<SignatureRecord, string>

  constructor() {
    super('pdf-studio')
    this.version(1).stores({
      sessions: 'id, updatedAt',
      files: 'sessionId',
      signatures: 'id, createdAt',
    })
  }
}

export const db = new StudioDatabase()
