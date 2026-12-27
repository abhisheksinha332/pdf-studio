/** Layout shell: wires file input, drag and drop, auto-save and shortcuts together. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { useDropzone } from 'react-dropzone'
import { Toaster, toast } from 'sonner'
import { BottomBar } from '../components/layout/BottomBar'
import { TopBar } from '../components/layout/TopBar'
import { WelcomeScreen } from '../components/layout/WelcomeScreen'
import { CompressDialog } from '../components/dialogs/CompressDialog'
import { PasswordDialog } from '../components/dialogs/PasswordDialog'
import { SignatureDialog } from '../components/dialogs/SignatureDialog'
import { Workspace } from '../components/editor/Workspace'
import { PropertiesPanel } from '../components/properties/PropertiesPanel'
import { Sidebar } from '../components/sidebar/Sidebar'
import { readImageFile } from '../features/annotations/images'
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts'
import { openFile, requestOpen, restoreLastSession, startAutosave } from '../services/documentService'
import { useEditorStore } from '../stores/editorStore'
import { useUiStore } from '../stores/uiStore'

interface PdfIntentPlugin {
  getPendingPdf(): Promise<{ path?: string; name?: string }>
  removeImportedPdf(options: { path: string }): Promise<void>
}

const PdfIntent = registerPlugin<PdfIntentPlugin>('PdfIntent')
let startupPromise: Promise<void> | undefined

async function openPendingPdf(): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android') return false
  const { path, name } = await PdfIntent.getPendingPdf()
  if (!path || !name) return false
  try {
    const response = await fetch(Capacitor.convertFileSrc(path))
    if (!response.ok) throw new Error('PDF Studio could not read the selected PDF.')
    const file = new File([await response.arrayBuffer()], name, { type: 'application/pdf' })
    await openFile(file)
  } finally {
    await PdfIntent.removeImportedPdf({ path }).catch(() => undefined)
  }
  return true
}

export function App() {
  const sessionId = useEditorStore((s) => s.session?.sessionId)
  const exportBlocker = useEditorStore((s) => s.session?.exportBlocker)
  const theme = useUiStore((s) => s.theme)
  const busy = useUiStore((s) => s.busy)
  const leftOpen = useUiStore((s) => s.leftOpen)
  const rightOpen = useUiStore((s) => s.rightOpen)
  const compressOpen = useUiStore((s) => s.compressOpen)
  const fileInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const [restoring, setRestoring] = useState(true)

  const open = useCallback(() => void requestOpen(() => fileInput.current?.click()), [])
  const pickImage = useCallback(() => imageInput.current?.click(), [])
  useKeyboardShortcuts(open)

  useEffect(() => startAutosave(), [])
  useEffect(() => {
    let mounted = true
    const handleOpenIntent = () => {
      const openWhenReady = startupPromise?.then(() => openPendingPdf()) ?? openPendingPdf()
      void openWhenReady.catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : 'The PDF could not be opened.')
      })
    }
    window.addEventListener('pdfStudioOpenIntent', handleOpenIntent)
    startupPromise ??= (async () => {
      try {
        if (await openPendingPdf()) return
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'The PDF could not be opened.')
      }
      await restoreLastSession()
    })()
    void startupPromise.finally(() => {
      if (mounted) setRestoring(false)
    })
    return () => {
      mounted = false
      window.removeEventListener('pdfStudioOpenIntent', handleOpenIntent)
    }
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])
  // Keep side panels closed initially when they would cover most of a phone screen.
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1023px)')
    const phone = window.matchMedia('(max-width: 767px)')
    const collapse = () => {
      const patch: { leftOpen?: boolean; rightOpen?: boolean } = {}
      if (narrow.matches) patch.rightOpen = false
      if (phone.matches) patch.leftOpen = false
      if (Object.keys(patch).length) useUiStore.getState().set(patch)
    }
    collapse()
    narrow.addEventListener('change', collapse)
    phone.addEventListener('change', collapse)
    return () => {
      narrow.removeEventListener('change', collapse)
      phone.removeEventListener('change', collapse)
    }
  }, [])

  const { getRootProps, isDragActive } = useDropzone({
    noClick: true,
    noKeyboard: true,
    multiple: false,
    accept: { 'application/pdf': ['.pdf'] },
    onDrop: (accepted, rejected) => {
      if (accepted[0]) void openFile(accepted[0])
      else if (rejected.length) toast.error('Only a single PDF file can be opened.')
    },
  })

  return (
    <div {...getRootProps()} className="flex h-dvh flex-col text-slate-900 dark:text-slate-100">
      <TopBar onOpen={open} />
      {exportBlocker && (
        <div role="alert" className="bg-amber-100 px-4 py-1.5 text-sm text-amber-900">
          {exportBlocker}
        </div>
      )}

      {sessionId ? (
        <>
          <div className="relative flex min-h-0 flex-1">
            {leftOpen && <Sidebar pickImage={pickImage} />}
            <Workspace key={sessionId} />
            {rightOpen && <PropertiesPanel />}
          </div>
          <BottomBar />
        </>
      ) : restoring ? (
        <div className="grid flex-1 place-content-center text-slate-500">Loading…</div>
      ) : (
        <WelcomeScreen onOpen={open} />
      )}

      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        data-testid="file-input"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void openFile(file)
        }}
      />
      <input
        ref={imageInput}
        type="file"
        accept="image/png,image/jpeg"
        data-testid="image-input"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          readImageFile(file, 'image')
            .then((stamp) => {
              useUiStore.getState().set({ tool: 'image', stamp })
              toast.info('Click on a page to place the image.')
            })
            .catch((error: Error) => toast.error(error.message))
        }}
      />

      {isDragActive && (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-content-center border-4 border-dashed border-blue-500 bg-blue-500/10 text-xl font-semibold">
          Drop the PDF to open it
        </div>
      )}
      {busy && (
        <div role="alertdialog" aria-label={busy.message} className="fixed inset-0 z-50 grid place-content-center bg-black/30">
          <div className="min-w-64 rounded-xl bg-white p-5 text-center shadow-xl dark:bg-slate-900">
            <p className="mb-2">{busy.message}…</p>
            <progress className="w-full accent-blue-600" value={busy.progress} />
          </div>
        </div>
      )}
      <PasswordDialog />
      <SignatureDialog />
      {compressOpen && sessionId && <CompressDialog key={sessionId} />}
      <Toaster theme={theme} position="bottom-center" richColors closeButton />
    </div>
  )
}
