import {
  AlertCircle,
  Check,
  CircleDot,
  Download,
  EllipsisVertical,
  FileArchive,
  FilePlus,
  FolderOpen,
  LoaderCircle,
  Moon,
  PanelLeft,
  PanelRight,
  Printer,
  Redo2,
  Save,
  SaveAll,
  Sun,
  Undo2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  autosaver,
  closeDocument,
  download,
  newBlankDocument,
  print,
  save,
  saveAs,
} from '../../services/documentService'
import { insertBlankPage, selectAllOnPage, targetPages } from '../../services/editorActions'
import { useEditorStore } from '../../stores/editorStore'
import { SAVE_LABELS, useSaveStore } from '../../stores/saveStore'
import { useUiStore } from '../../stores/uiStore'
import { IconButton } from '../IconButton'

export function SaveIndicator() {
  const status = useSaveStore((s) => s.status)
  const error = useSaveStore((s) => s.error)
  const Icon = { saved: Check, saving: LoaderCircle, unsaved: CircleDot, error: AlertCircle }[status]
  const tone = {
    saved: 'text-green-700 dark:text-green-400',
    saving: 'text-blue-700 dark:text-blue-400',
    unsaved: 'text-amber-700 dark:text-amber-400',
    error: 'text-red-700 dark:text-red-400',
  }[status]
  return (
    <div
      role="status"
      data-testid="save-status"
      className={`flex shrink-0 items-center gap-1 text-xs ${tone}`}
      title={error ?? 'Auto-save keeps your edits in this browser. The file on your disk changes only when you press Save.'}
    >
      <Icon size={14} className={status === 'saving' ? 'animate-spin' : ''} aria-hidden="true" />
      <span>{SAVE_LABELS[status]}</span>
      {status === 'saved' && <span className="text-slate-500 max-lg:hidden">in this browser</span>}
      {status === 'error' && (
        <button type="button" className="underline" onClick={() => autosaver.markDirty()}>
          Retry
        </button>
      )}
    </div>
  )
}

function DocumentName() {
  const name = useEditorStore((s) => s.session!.name)
  return (
    <input
      key={name}
      aria-label="Document name"
      defaultValue={name}
      className="w-48 min-w-0 rounded border border-transparent bg-transparent px-2 py-1 text-sm font-medium hover:border-slate-300 focus:border-blue-500 max-md:w-28 dark:hover:border-slate-600"
      onBlur={(event) => {
        useEditorStore.getState().rename(event.target.value)
        event.target.value = useEditorStore.getState().session!.name
      }}
      onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
    />
  )
}

function MoreMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      if (event.type === 'pointerdown' && ref.current?.contains(event.target as Node)) return
      setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])

  const items: [string, () => void][] = [
    ['Insert blank page', insertBlankPage],
    ['Select all on this page', selectAllOnPage],
    ['Export all pages', () => void download()],
    ['Export selected pages', () => void download(targetPages())],
    ['Close and show recent documents', () => void closeDocument()],
  ]

  return (
    <div ref={ref} className="relative">
      <IconButton
        icon={EllipsisVertical}
        label="More options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-1 w-64 rounded-lg border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          {items.map(([label, action]) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
              onClick={() => {
                setOpen(false)
                action()
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function TopBar({ onOpen }: { onOpen: () => void }) {
  const hasDocument = useEditorStore((s) => s.session !== null)
  const canUndo = useEditorStore((s) => s.history.past.length > 0)
  const canRedo = useEditorStore((s) => s.history.future.length > 0)
  const theme = useUiStore((s) => s.theme)
  const leftOpen = useUiStore((s) => s.leftOpen)
  const rightOpen = useUiStore((s) => s.rightOpen)

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-slate-200 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-900">
      {hasDocument && (
        <IconButton icon={PanelLeft} label="Toggle left sidebar" active={leftOpen} onClick={() => useUiStore.getState().set({ leftOpen: !leftOpen })} />
      )}
      <div className="mr-2 flex items-center gap-2 font-semibold">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-6" />
        <span className="max-md:hidden">PDF Studio</span>
      </div>
      <IconButton icon={FolderOpen} label="Open PDF" showLabel onClick={onOpen} />
      <IconButton icon={FilePlus} label="New blank PDF" onClick={() => void newBlankDocument()} />
      {hasDocument && (
        <>
          <IconButton icon={Save} label="Save" showLabel onClick={() => void save()} />
          <IconButton icon={SaveAll} label="Save As" onClick={() => void saveAs()} />
          <IconButton icon={Download} label="Download" showLabel onClick={() => void download()} />
          <IconButton icon={Printer} label="Print" onClick={() => void print()} />
          <IconButton icon={FileArchive} label="Compress PDF" showLabel onClick={() => useUiStore.getState().set({ compressOpen: true })} />
          <span className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-700" />
          <IconButton icon={Undo2} label="Undo" disabled={!canUndo} onClick={() => useEditorStore.getState().undo()} />
          <IconButton icon={Redo2} label="Redo" disabled={!canRedo} onClick={() => useEditorStore.getState().redo()} />
          <div className="mx-auto flex min-w-0 items-center gap-2">
            <DocumentName />
            <SaveIndicator />
          </div>
        </>
      )}
      <div className="ml-auto flex items-center gap-1">
        <IconButton icon={theme === 'dark' ? Sun : Moon} label={theme === 'dark' ? 'Light mode' : 'Dark mode'} onClick={() => useUiStore.getState().toggleTheme()} />
        {hasDocument && (
          <>
            <IconButton icon={PanelRight} label="Toggle properties panel" active={rightOpen} onClick={() => useUiStore.getState().set({ rightOpen: !rightOpen })} />
            <MoreMenu />
          </>
        )}
      </div>
    </header>
  )
}
