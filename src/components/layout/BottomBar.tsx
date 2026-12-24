import {
  ChevronLeft,
  ChevronRight,
  File,
  Files,
  Maximize,
  MoveHorizontal,
  RectangleVertical,
  Scan,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { toast } from 'sonner'
import { useEditorStore } from '../../stores/editorStore'
import { useUiStore } from '../../stores/uiStore'
import { IconButton } from '../IconButton'

function toggleFullscreen() {
  const request = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen()
  request.catch((error: unknown) => {
    console.warn(error)
    toast.error('Fullscreen is not available here.')
  })
}

export function BottomBar() {
  const pages = useEditorStore((s) => s.doc!.pages)
  const currentPageId = useEditorStore((s) => s.currentPageId)
  const zoom = useUiStore((s) => s.zoom)
  const fitMode = useUiStore((s) => s.fitMode)
  const viewMode = useUiStore((s) => s.viewMode)
  const setZoom = useUiStore((s) => s.setZoom)
  const number = pages.findIndex((p) => p.id === currentPageId) + 1

  const go = (next: number) => {
    const page = pages[Math.max(0, Math.min(pages.length - 1, next - 1))]
    if (page) useEditorStore.getState().goToPage(page.id)
  }

  return (
    <footer className="flex shrink-0 flex-wrap items-center gap-1 border-t border-slate-200 bg-white px-3 py-1 text-sm dark:border-slate-700 dark:bg-slate-900">
      <IconButton icon={ChevronLeft} label="Previous page" disabled={number <= 1} onClick={() => go(number - 1)} />
      <span>Page</span>
      <input
        key={number}
        aria-label="Current page"
        data-testid="current-page"
        defaultValue={number}
        inputMode="numeric"
        className="input w-12 text-center"
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          const value = Number.parseInt(event.currentTarget.value, 10)
          if (Number.isFinite(value)) go(value)
        }}
      />
      <span data-testid="page-count">of {pages.length}</span>
      <IconButton icon={ChevronRight} label="Next page" disabled={number >= pages.length} onClick={() => go(number + 1)} />

      <div className="ml-auto flex items-center gap-1">
        <IconButton icon={ZoomOut} label="Zoom out" onClick={() => setZoom(zoom / 1.2)} />
        <span data-testid="zoom-level" className="w-12 text-center tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <IconButton icon={ZoomIn} label="Zoom in" onClick={() => setZoom(zoom * 1.2)} />
        <IconButton icon={MoveHorizontal} label="Fit to width" active={fitMode === 'width'} onClick={() => setZoom(zoom, 'width')} />
        <IconButton icon={Scan} label="Fit to page" active={fitMode === 'page'} onClick={() => setZoom(zoom, 'page')} />
        <IconButton icon={RectangleVertical} label="Actual size" onClick={() => setZoom(1)} />
        <IconButton
          icon={viewMode === 'single' ? Files : File}
          label={viewMode === 'single' ? 'Continuous view' : 'Single page view'}
          onClick={() => {
            useUiStore.getState().set({ viewMode: viewMode === 'single' ? 'continuous' : 'single' })
            useEditorStore.getState().goToPage(currentPageId)
          }}
        />
        <IconButton icon={Maximize} label="Fullscreen" onClick={toggleFullscreen} />
      </div>
    </footer>
  )
}
