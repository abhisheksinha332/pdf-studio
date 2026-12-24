/** Thumbnails with page management: select, reorder, add, duplicate, rotate, delete, export. */
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FileDown,
  FilePlus2,
  RotateCcw,
  RotateCw,
  Trash2,
} from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { memo, useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { movePages } from '../../features/pdf/pageOps'
import { useNearViewport } from '../../hooks/useNearViewport'
import { download } from '../../services/documentService'
import {
  copyPages,
  insertBlankPage,
  removePages,
  targetPages,
  turnPages,
} from '../../services/editorActions'
import { useEditorStore } from '../../stores/editorStore'
import type { EditorPage } from '../../types'
import { displaySize, pageGeometry } from '../../utils/coordinates'
import { PdfCanvas } from '../editor/PdfCanvas'
import { IconButton } from '../IconButton'

const THUMB = 128

const Thumbnail = memo(function Thumbnail({
  page,
  pdf,
}: {
  page: EditorPage
  pdf: PDFDocumentProxy | null
}) {
  const ref = useRef<HTMLDivElement>(null)
  const near = useNearViewport(ref, '200px')
  const natural = displaySize(pageGeometry(page, 1))
  const zoom = THUMB / Math.max(natural.width, natural.height)
  const geometry = pageGeometry(page, zoom)
  const size = displaySize(geometry)
  return (
    <div ref={ref} className="relative bg-white shadow" style={size}>
      {near && pdf && page.source !== null && (
        <PdfCanvas pdf={pdf} source={page.source} geometry={geometry} userUnit={page.userUnit} />
      )}
    </div>
  )
})

export function PagesPanel() {
  const pages = useEditorStore((s) => s.doc!.pages)
  const annotations = useEditorStore((s) => s.doc!.annotations)
  const pdf = useEditorStore((s) => s.session!.pdf)
  const currentPageId = useEditorStore((s) => s.currentPageId)
  const selected = useEditorStore((s) => s.selectedPageIds)
  const lastClicked = useRef<string>('')
  const dragged = useRef<string[]>([])
  const listRef = useRef<HTMLOListElement>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)

  useEffect(() => {
    listRef.current?.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest' })
  }, [currentPageId])

  const onClick = (event: MouseEvent, id: string) => {
    const { setSelectedPages, goToPage } = useEditorStore.getState()
    if (event.ctrlKey || event.metaKey) {
      setSelectedPages(
        selected.includes(id) ? selected.filter((p) => p !== id) : [...selected, id],
      )
    } else if (event.shiftKey) {
      const ids = pages.map((p) => p.id)
      const [a, b] = [ids.indexOf(lastClicked.current || currentPageId), ids.indexOf(id)].sort(
        (x, y) => x - y,
      )
      setSelectedPages(ids.slice(Math.max(0, a), b + 1))
    } else {
      setSelectedPages([id])
      goToPage(id)
    }
    lastClicked.current = id
  }

  const move = (ids: string[], toIndex: number) =>
    useEditorStore.getState().commit('Reorder pages', (doc) => movePages(doc, ids, toIndex))

  const shift = (direction: -1 | 1) => {
    const ids = targetPages()
    const indexes = pages.flatMap((p, i) => (ids.includes(p.id) ? i : []))
    if (!indexes.length) return
    const to = direction < 0 ? indexes[0] - 1 : indexes[indexes.length - 1] + 2
    if (to >= 0 && to <= pages.length) move(ids, to)
  }

  const onDragOver = (event: DragEvent, index: number) => {
    if (!dragged.current.length) return
    event.preventDefault()
    const box = event.currentTarget.getBoundingClientRect()
    setDropIndex(event.clientY > box.top + box.height / 2 ? index + 1 : index)
  }

  const endDrag = () => {
    dragged.current = []
    setDropIndex(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap gap-0.5 border-b border-slate-200 p-1.5 dark:border-slate-700">
        <IconButton icon={FilePlus2} label="Add blank page" onClick={insertBlankPage} />
        <IconButton icon={Copy} label="Duplicate pages" onClick={() => copyPages()} />
        <IconButton icon={RotateCcw} label="Rotate pages left" onClick={() => turnPages(-90)} />
        <IconButton icon={RotateCw} label="Rotate pages right" onClick={() => turnPages(90)} />
        <IconButton icon={ArrowUp} label="Move pages up" onClick={() => shift(-1)} />
        <IconButton icon={ArrowDown} label="Move pages down" onClick={() => shift(1)} />
        <IconButton
          icon={FileDown}
          label="Export selected pages"
          onClick={() => void download(targetPages())}
        />
        <IconButton
          icon={Trash2}
          label="Delete pages"
          disabled={targetPages().length >= pages.length}
          onClick={() => removePages()}
        />
      </div>
      <p className="px-3 pt-2 text-xs text-slate-500">Ctrl or Shift click to select several.</p>
      <ol ref={listRef} className="min-h-0 flex-1 overflow-auto p-3" data-scroll-root>
        {pages.map((page, index) => {
          const active = selected.includes(page.id)
          return (
            <li
              key={page.id}
              draggable
              data-testid="thumbnail"
              onDragStart={(event) => {
                dragged.current = active ? selected : [page.id]
                event.dataTransfer.setData('text/plain', page.id)
                event.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(event) => onDragOver(event, index)}
              onDrop={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (dropIndex !== null) move(dragged.current, dropIndex)
                endDrag()
              }}
              onDragEnd={endDrag}
              className={`border-y-2 py-1 ${
                dropIndex === index ? 'border-t-blue-500' : 'border-t-transparent'
              } ${dropIndex === index + 1 ? 'border-b-blue-500' : 'border-b-transparent'}`}
            >
              <button
                type="button"
                aria-label={`Page ${index + 1}`}
                aria-current={page.id === currentPageId ? 'page' : undefined}
                aria-pressed={active}
                onClick={(event) => onClick(event, page.id)}
                className={`flex w-full flex-col items-center gap-1 rounded-lg p-2 ${
                  active ? 'bg-blue-100 dark:bg-blue-950' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                } ${page.id === currentPageId ? 'ring-2 ring-blue-500' : ''}`}
              >
                <Thumbnail page={page} pdf={pdf} />
                <span className="text-xs">
                  {index + 1}
                  {annotations[page.id]?.length ? ' • edited' : ''}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
