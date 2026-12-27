/** Application workflows: open, restore, close, auto-save, save, export and print. */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { toast } from 'sonner'
import { Capacitor } from '@capacitor/core'
import { AutoSaver, describeSaveError } from '../features/autosave/AutoSaver'
import { db } from '../features/autosave/db'
import { readSession, writeSession } from '../features/autosave/sessions'
import {
  downloadPdf,
  ensureWritable,
  pdfFileName,
  pickers,
  pickPdfToOpen,
  pickSaveTarget,
  printPdf,
  writeToHandle,
} from '../features/export/files'
import {
  DocumentError,
  findExportBlocker,
  openPdf,
  PasswordCancelledError,
  readPages,
} from '../features/pdf/pdfjs'
import { createBlankPage } from '../features/pdf/pageOps'
import { loadFontBytes } from '../features/text/fonts'
import { useEditorStore } from '../stores/editorStore'
import { useSaveStore } from '../stores/saveStore'
import { useUiStore } from '../stores/uiStore'
import type { ViewState } from '../types'
import { createId } from '../utils/ids'

const LAST_SESSION_KEY = 'pdf-studio:last-session'
const LARGE_FILE_BYTES = 50 * 1024 * 1024

let sourceBytes: Uint8Array | null = null
let fileHandle: FileSystemFileHandle | undefined

function currentView(): ViewState {
  const { zoom, fitMode, viewMode } = useUiStore.getState()
  return { zoom, fitMode, viewMode, currentPageId: useEditorStore.getState().currentPageId }
}

async function persistCurrent(): Promise<void> {
  const { session, doc } = useEditorStore.getState()
  if (!session || !doc) return
  await writeSession(
    {
      id: session.sessionId,
      name: session.name,
      doc,
      view: currentView(),
      pageCount: doc.pages.length,
      ...(fileHandle ? { fileHandle } : {}),
    },
    sourceBytes,
  )
}

export const autosaver = new AutoSaver(persistCurrent, (status, error) =>
  useSaveStore.getState().setStatus(status, error),
)

/** Commits a text box that is still being typed. */
function commitPendingInput() {
  if (useUiStore.getState().editingId) (document.activeElement as HTMLElement | null)?.blur()
}

/** Connects the stores to auto-save. Returns a cleanup function. */
export function startAutosave(): () => void {
  let viewTimer: ReturnType<typeof setTimeout> | undefined
  const saveViewSoon = () => {
    clearTimeout(viewTimer)
    viewTimer = setTimeout(() => {
      const id = useEditorStore.getState().session?.sessionId
      if (!id) return
      db.sessions.update(id, { view: currentView() }).catch((error: unknown) => {
        useSaveStore.getState().setStatus('error', describeSaveError(error))
      })
    }, 500)
  }
  const unsubscribeEditor = useEditorStore.subscribe((state, previous) => {
    if (!state.session || state.session.sessionId !== previous.session?.sessionId) return
    if (state.revision !== previous.revision) autosaver.markDirty()
    else if (state.currentPageId !== previous.currentPageId) saveViewSoon()
  })
  const unsubscribeUi = useUiStore.subscribe((state, previous) => {
    if (state.zoom !== previous.zoom || state.viewMode !== previous.viewMode) saveViewSoon()
  })

  const flush = () => {
    commitPendingInput()
    void autosaver.flush()
  }
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') flush()
  }
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    commitPendingInput()
    if (autosaver.pending) {
      void autosaver.flush()
      event.preventDefault()
    }
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', flush)
  window.addEventListener('beforeunload', onBeforeUnload)

  return () => {
    clearTimeout(viewTimer)
    unsubscribeEditor()
    unsubscribeUi()
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', flush)
    window.removeEventListener('beforeunload', onBeforeUnload)
  }
}

const requestPassword = (wasIncorrect: boolean) =>
  new Promise<string | null>((resolve) => {
    useUiStore.getState().set({
      passwordRequest: {
        wasIncorrect,
        resolve: (password) => {
          useUiStore.getState().set({ passwordRequest: null })
          resolve(password)
        },
      },
    })
  })

/** Makes sure nothing is lost before the current document is replaced. */
async function leaveCurrent(): Promise<boolean> {
  commitPendingInput()
  if (await autosaver.flush()) return true
  return window.confirm(
    'Your latest changes could not be saved in this browser. Continue and lose them?',
  )
}

function install(
  session: {
    sessionId: string
    name: string
    pdf: PDFDocumentProxy | null
    exportBlocker: string | null
    doc: Parameters<ReturnType<typeof useEditorStore.getState>['open']>[0]['doc']
  },
  bytes: Uint8Array | null,
  handle: FileSystemFileHandle | undefined,
  view?: ViewState,
) {
  const previous = useEditorStore.getState().session?.pdf
  sourceBytes = bytes
  fileHandle = handle
  autosaver.reset()
  useUiStore.getState().set({
    compressOpen: false,
    editingId: null,
    stamp: null,
    tool: 'select',
    zoom: view?.zoom ?? 1,
    fitMode: view ? view.fitMode : 'width',
    viewMode: view?.viewMode ?? 'continuous',
  })
  useEditorStore.getState().open(session, view?.currentPageId)
  void previous?.loadingTask.destroy()
  localStorage.setItem(LAST_SESSION_KEY, session.sessionId)
}

async function storeNewSession() {
  try {
    await persistCurrent()
  } catch (error) {
    console.error(error)
    autosaver.markDirty()
    useSaveStore.getState().setStatus('error', describeSaveError(error))
    toast.error(describeSaveError(error))
  }
}

async function withBusy<T>(message: string, task: () => Promise<T>): Promise<T> {
  useUiStore.getState().set({ busy: { message } })
  try {
    return await task()
  } finally {
    useUiStore.getState().set({ busy: null })
  }
}

function readFile(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onprogress = (event) => {
      if (!event.lengthComputable) return
      useUiStore.getState().set({
        busy: { message: `Reading ${file.name}`, progress: event.loaded / event.total },
      })
    }
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(new DocumentError('The file could not be read.'))
    reader.readAsArrayBuffer(file)
  })
}

function report(error: unknown, fallback: string) {
  if (error instanceof PasswordCancelledError) return
  console.error(error)
  toast.error(error instanceof Error && error.message ? error.message : fallback)
}

export async function openFile(file: File, handle?: FileSystemFileHandle): Promise<void> {
  try {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      throw new DocumentError('Only PDF files can be opened.')
    }
    if (!(await leaveCurrent())) return
    await withBusy(`Opening ${file.name}`, async () => {
      if (file.size > LARGE_FILE_BYTES) {
        toast.info('This is a large file. Opening and exporting may take a while.')
      }
      const bytes = await readFile(file)
      useUiStore.getState().set({ busy: { message: `Processing ${file.name}` } })
      const pdf = await openPdf(bytes, requestPassword)
      const pages = await readPages(pdf)
      if (!pages.length) throw new DocumentError('This PDF has no pages.')
      const exportBlocker = await findExportBlocker(bytes)
      install(
        {
          sessionId: createId(),
          name: file.name,
          pdf,
          exportBlocker,
          doc: { pages, annotations: {} },
        },
        bytes,
        handle,
      )
      await storeNewSession()
    })
  } catch (error) {
    report(error, 'The file could not be opened.')
  }
}

/** Opens through the system picker when available, so that Save can write back. */
export async function requestOpen(fallback: () => void): Promise<void> {
  if (!pickers().showOpenFilePicker) return fallback()
  try {
    const handle = await pickPdfToOpen()
    if (handle) await openFile(await handle.getFile(), handle)
  } catch (error) {
    report(error, 'The file could not be opened.')
  }
}

export async function newBlankDocument(): Promise<void> {
  if (!(await leaveCurrent())) return
  install(
    {
      sessionId: createId(),
      name: 'Untitled.pdf',
      pdf: null,
      exportBlocker: null,
      doc: { pages: [createBlankPage()], annotations: {} },
    },
    null,
    undefined,
  )
  await storeNewSession()
}

export async function restoreSession(id: string): Promise<boolean> {
  try {
    if (!(await leaveCurrent())) return false
    return await withBusy('Restoring your document', async () => {
      const stored = await readSession(id)
      if (!stored) {
        localStorage.removeItem(LAST_SESSION_KEY)
        return false
      }
      const { session, file } = stored
      const pdf = file.bytes ? await openPdf(file.bytes, requestPassword) : null
      if (session.doc.pages.some((p) => p.source !== null && p.source >= (pdf?.numPages ?? 0))) {
        throw new DocumentError('The saved pages do not match the stored PDF.')
      }
      install(
        {
          sessionId: session.id,
          name: session.name,
          pdf,
          exportBlocker: file.bytes ? await findExportBlocker(file.bytes) : null,
          doc: session.doc,
        },
        file.bytes,
        session.fileHandle,
        session.view,
      )
      return true
    })
  } catch (error) {
    report(error, 'The document could not be restored.')
    localStorage.removeItem(LAST_SESSION_KEY)
    return false
  }
}

export function restoreLastSession(): Promise<boolean> {
  const id = localStorage.getItem(LAST_SESSION_KEY)
  return id ? restoreSession(id) : Promise.resolve(false)
}

export async function downloadStoredOriginal(id: string, name: string) {
  try {
    const file = await db.files.get(id)
    if (file?.bytes) await downloadPdf(file.bytes, name)
    else toast.error('No original PDF is stored for this document.')
  } catch (error) {
    report(error, 'The PDF could not be downloaded.')
  }
}

export async function closeDocument(): Promise<void> {
  if (!(await leaveCurrent())) return
  const pdf = useEditorStore.getState().session?.pdf
  useEditorStore.getState().close()
  useUiStore.getState().set({ compressOpen: false })
  void pdf?.loadingTask.destroy()
  sourceBytes = null
  fileHandle = undefined
  autosaver.reset()
  localStorage.removeItem(LAST_SESSION_KEY)
}

async function buildPdf(pageIds?: string[]): Promise<Uint8Array> {
  commitPendingInput()
  const { session, doc } = useEditorStore.getState()
  if (!session || !doc) throw new Error('No document is open.')
  if (session.exportBlocker) throw new Error(session.exportBlocker)
  // Loaded on demand: the PDF writing libraries are only needed for export.
  const { exportPdf } = await import('../features/export/exportPdf')
  const { bytes, warnings } = await exportPdf({
    sourceBytes,
    pages: doc.pages,
    annotations: doc.annotations,
    loadFont: loadFontBytes,
    pageIds,
  })
  warnings.forEach((warning) => toast.warning(warning))
  return bytes
}

/** Size of the PDF that was opened, or null for documents made of blank pages. */
export const originalFileSize = (): number | null => sourceBytes?.length ?? null

/**
 * The PDF that compression starts from: the opened file itself while it is unedited,
 * otherwise a fresh export containing the current edits. Nothing in the session changes.
 */
export async function prepareForCompression(): Promise<{ bytes: Uint8Array; edited: boolean }> {
  commitPendingInput()
  const { session, doc } = useEditorStore.getState()
  if (!session || !doc) throw new Error('No document is open.')
  const untouched =
    !session.exportBlocker &&
    doc.pages.length === session.pdf?.numPages &&
    doc.pages.every((page, i) => page.source === i && page.rotation === 0) &&
    Object.values(doc.annotations).every((list) => !list.length)
  if (untouched && sourceBytes) return { bytes: sourceBytes, edited: false }
  return { bytes: await buildPdf(), edited: true }
}

async function exporting(task: () => Promise<void>) {
  if (useUiStore.getState().busy) return
  try {
    await withBusy('Preparing PDF', task)
  } catch (error) {
    report(error, 'The PDF could not be exported.')
  }
}

export function download(pageIds?: string[]): Promise<void> {
  return exporting(async () => {
    const { session } = useEditorStore.getState()
    const name = session?.name ?? 'document.pdf'
    await downloadPdf(
      await buildPdf(pageIds),
      pageIds ? name.replace(/(\.pdf)?$/i, '-pages.pdf') : name,
    )
  })
}

export function print(): Promise<void> {
  return exporting(async () => {
    const bytes = await buildPdf()
    if (Capacitor.isNativePlatform()) {
      await downloadPdf(bytes, useEditorStore.getState().session?.name ?? 'document.pdf')
    } else {
      printPdf(bytes)
    }
  })
}

async function writeAndRemember(handle: FileSystemFileHandle) {
  await withBusy('Saving PDF', async () => writeToHandle(handle, await buildPdf()))
  fileHandle = handle
  useEditorStore.getState().rename(handle.name)
  autosaver.markDirty()
  toast.success(`Saved to ${handle.name}`)
}

export async function saveAs(): Promise<void> {
  const { session } = useEditorStore.getState()
  if (!session) return
  if (session.exportBlocker) {
    toast.error(session.exportBlocker)
    return
  }
  try {
    if (Capacitor.isNativePlatform()) {
      await exporting(async () => downloadPdf(await buildPdf(), session.name))
      return
    }
    if (pickers().showSaveFilePicker) {
      // The picker must open while the click or key press is still "active".
      const handle = await pickSaveTarget(session.name)
      if (handle) await writeAndRemember(handle)
      return
    }
    const name = window.prompt('Save a copy as', pdfFileName(session.name))
    if (!name) return
    await exporting(async () => downloadPdf(await buildPdf(), name))
  } catch (error) {
    report(error, 'The PDF could not be saved.')
  }
}

/** Writes to the file on disk when the browser allows it; otherwise downloads a copy. */
export async function save(): Promise<void> {
  const { session } = useEditorStore.getState()
  if (!session) return
  if (session.exportBlocker) {
    toast.error(session.exportBlocker)
    return
  }
  try {
    if (fileHandle) {
      if (await ensureWritable(fileHandle)) await writeAndRemember(fileHandle)
      else toast.error('Permission to write the file was not granted. Use Save As or Download.')
    } else if (pickers().showSaveFilePicker) {
      await saveAs()
    } else if (Capacitor.isNativePlatform()) {
      await download()
    } else {
      await download()
      toast.info('This browser cannot write to files directly, so a copy was downloaded.')
    }
  } catch (error) {
    report(error, 'The PDF could not be saved.')
  }
}
