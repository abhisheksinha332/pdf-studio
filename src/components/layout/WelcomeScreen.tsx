import { Download, FilePlus, FolderOpen, Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { SessionRecord } from '../../features/autosave/db'
import { deleteSession, listSessions } from '../../features/autosave/sessions'
import {
  downloadStoredOriginal,
  newBlankDocument,
  restoreSession,
} from '../../services/documentService'
import { IconButton } from '../IconButton'

function RecentDocuments() {
  const [sessions, setSessions] = useState<SessionRecord[]>([])

  const refresh = useCallback(() => {
    listSessions()
      .then(setSessions)
      .catch((error: unknown) => {
        console.error(error)
        toast.error('Browser storage is unavailable, so auto-save will not work here.')
      })
  }, [])
  useEffect(refresh, [refresh])

  if (!sessions.length) return null
  return (
    <section className="mt-8 w-full">
      <h2 className="panel-title">Recent documents (stored in this browser)</h2>
      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
        {sessions.map((session) => (
          <li key={session.id} className="flex items-center gap-2 p-2">
            <button
              type="button"
              className="min-w-0 flex-1 rounded px-2 py-1 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
              onClick={() => void restoreSession(session.id)}
            >
              <span className="block truncate font-medium">{session.name}</span>
              <span className="text-xs text-slate-500">
                {session.pageCount} page{session.pageCount === 1 ? '' : 's'} • edited{' '}
                {new Date(session.updatedAt).toLocaleString()}
              </span>
            </button>
            <IconButton
              icon={Download}
              label={`Download original of ${session.name}`}
              onClick={() => void downloadStoredOriginal(session.id, session.name)}
            />
            <IconButton
              icon={Trash2}
              label={`Delete ${session.name}`}
              onClick={() => {
                if (!window.confirm(`Delete the stored edits for "${session.name}"?`)) return
                deleteSession(session.id)
                  .then(refresh)
                  .catch(() => toast.error('The document could not be deleted.'))
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

export function WelcomeScreen({ onOpen }: { onOpen: () => void }) {
  return (
    <main className="min-h-0 flex-1 overflow-auto bg-slate-100 dark:bg-slate-950">
      <div className="mx-auto flex max-w-2xl flex-col items-center px-4 py-12">
        <div className="w-full rounded-2xl border-2 border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <Upload className="mx-auto mb-3 text-blue-600" size={40} aria-hidden="true" />
          <h1 className="text-xl font-semibold">Drop a PDF here to start editing</h1>
          <p className="mt-1 text-sm text-slate-500">
            Your files stay on this device. Nothing is uploaded.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <button type="button" className="btn btn-primary" onClick={onOpen}>
              <FolderOpen size={17} aria-hidden="true" /> Choose a PDF
            </button>
            <button type="button" className="btn btn-outline" onClick={() => void newBlankDocument()}>
              <FilePlus size={17} aria-hidden="true" /> Blank document
            </button>
          </div>
        </div>
        <RecentDocuments />
      </div>
    </main>
  )
}
