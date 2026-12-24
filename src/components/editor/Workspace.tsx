/** The scrolling document area: page list, fit modes, zoom anchoring, panning and markup. */
import { useCallback, useEffect, useLayoutEffect, useRef, type PointerEvent } from 'react'
import { markSelection } from '../../features/annotations/textMarkup'
import { useEditorStore } from '../../stores/editorStore'
import { useUiStore } from '../../stores/uiStore'
import type { MarkupStyle } from '../../types'
import { displaySize, pageGeometry } from '../../utils/coordinates'
import { PageView } from './PageView'

const MARGIN = 48
const MARKUP: Partial<Record<string, MarkupStyle>> = {
  highlightText: 'highlight',
  underline: 'underline',
  strikethrough: 'strikethrough',
}

export function Workspace() {
  const pages = useEditorStore((s) => s.doc!.pages)
  const pdf = useEditorStore((s) => s.session!.pdf)
  const currentPageId = useEditorStore((s) => s.currentPageId)
  const scrollRequest = useEditorStore((s) => s.scrollRequest)
  const zoom = useUiStore((s) => s.zoom)
  const fitMode = useUiStore((s) => s.fitMode)
  const viewMode = useUiStore((s) => s.viewMode)
  const tool = useUiStore((s) => s.tool)

  const ref = useRef<HTMLDivElement>(null)
  const anchor = useRef({ x: 0.5, y: 0 })
  const ignoreScrollUntil = useRef(0)

  // The page whose size decides "fit page"; "fit width" uses the widest page.
  const fitPage = fitMode === 'page' ? currentPageId : ''

  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !fitMode) return
    const apply = () => {
      const width = element.clientWidth - MARGIN
      const height = element.clientHeight - MARGIN
      if (width <= 0 || height <= 0) return
      let next: number
      if (fitMode === 'width') {
        next = width / Math.max(...pages.map((p) => displaySize(pageGeometry(p, 1)).width))
      } else {
        const page = pages.find((p) => p.id === fitPage) ?? pages[0]
        const size = displaySize(pageGeometry(page, 1))
        next = Math.min(width / size.width, height / size.height)
      }
      if (Math.abs(next - useUiStore.getState().zoom) > 0.001) {
        useUiStore.getState().setZoom(next, fitMode)
      }
    }
    apply()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(apply)
    observer.observe(element)
    return () => observer.disconnect()
  }, [fitMode, fitPage, pages])

  // Keep the same part of the document in the middle of the view while zooming.
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    element.scrollTop = anchor.current.y * element.scrollHeight - element.clientHeight / 2
    element.scrollLeft = anchor.current.x * element.scrollWidth - element.clientWidth / 2
  }, [zoom])

  useEffect(() => {
    if (!scrollRequest) return
    ignoreScrollUntil.current = Date.now() + 800
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const element = ref.current
        const page = element?.querySelector<HTMLElement>(
          `[data-page-id="${scrollRequest.pageId}"]`,
        )
        if (element && page) {
          element.scrollTo?.({ top: page.offsetTop - MARGIN / 2, behavior: 'smooth' })
        }
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [scrollRequest])

  const onScroll = useCallback(() => {
    const element = ref.current
    if (!element) return
    anchor.current = {
      x: (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth,
      y: element.scrollTop ? (element.scrollTop + element.clientHeight / 2) / element.scrollHeight : 0,
    }
    if (Date.now() < ignoreScrollUntil.current) return
    const line = element.scrollTop + element.clientHeight * 0.4
    let visible = ''
    for (const page of element.querySelectorAll<HTMLElement>('[data-page-id]')) {
      if (visible && page.offsetTop > line) break
      visible = page.dataset.pageId!
    }
    if (visible && useUiStore.getState().viewMode === 'continuous') {
      useEditorStore.getState().setCurrentPage(visible)
    }
  }, [])

  // Ctrl + wheel (and trackpad pinch) zooms the document instead of the whole app.
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const ui = useUiStore.getState()
      ui.setZoom(ui.zoom * Math.exp(-event.deltaY * 0.002))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    const style = MARKUP[tool]
    if (!style) return
    markSelection(style)
    // Deferred so that the selection is final.
    const onUp = () => setTimeout(() => markSelection(style))
    window.addEventListener('pointerup', onUp)
    return () => window.removeEventListener('pointerup', onUp)
  }, [tool])

  const onPan = (event: PointerEvent<HTMLDivElement>) => {
    const element = ref.current
    if (tool !== 'pan' || !element || event.button !== 0 || event.pointerType === 'touch') return
    event.preventDefault()
    const start = {
      x: event.clientX + element.scrollLeft,
      y: event.clientY + element.scrollTop,
    }
    const move = (e: globalThis.PointerEvent) => {
      element.scrollLeft = start.x - e.clientX
      element.scrollTop = start.y - e.clientY
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  const currentIndex = Math.max(
    0,
    pages.findIndex((p) => p.id === currentPageId),
  )
  const shown = viewMode === 'single' ? [pages[currentIndex]] : pages

  return (
    <div
      ref={ref}
      data-scroll-root
      data-testid="workspace"
      onScroll={onScroll}
      onPointerDown={onPan}
      className={`relative min-h-0 min-w-0 flex-1 overflow-auto bg-slate-200 [scrollbar-gutter:stable] dark:bg-slate-950 ${
        tool === 'pan' ? 'cursor-grab active:cursor-grabbing' : ''
      }`}
    >
      <div className="flex w-max min-w-full flex-col gap-4 p-6">
        {shown.map((page) => (
          <PageView
            key={page.id}
            page={page}
            index={pages.indexOf(page)}
            pdf={pdf}
            zoom={zoom}
          />
        ))}
      </div>
    </div>
  )
}
