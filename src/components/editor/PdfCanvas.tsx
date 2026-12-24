import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { memo, useEffect, useRef, useState } from 'react'
import { canvasPixelRatio, displaySize, type PageGeometry } from '../../utils/coordinates'

interface Props {
  pdf: PDFDocumentProxy
  /** Zero-based page index in the original PDF. */
  source: number
  geometry: PageGeometry
  userUnit: number
}

export const PdfCanvas = memo(
  function PdfCanvas({ pdf, source, geometry, userUnit }: Props) {
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const { rotation, scale } = geometry
    const { width, height } = displaySize(geometry)

    useEffect(() => {
      let cancelled = false
      let task: RenderTask | undefined
      const render = async () => {
        const page = await pdf.getPage(source + 1)
        if (cancelled) return
        const ratio = canvasPixelRatio(width, height, window.devicePixelRatio)
        // getViewport applies userUnit itself.
        const viewport = page.getViewport({ scale: (scale / userUnit) * ratio, rotation })
        // Render off screen, so the old image stays until the new one is complete.
        const buffer = document.createElement('canvas')
        buffer.width = Math.floor(viewport.width)
        buffer.height = Math.floor(viewport.height)
        task = page.render({ canvas: buffer, viewport })
        await task.promise
        const canvas = canvasRef.current
        if (cancelled || !canvas) return
        canvas.width = buffer.width
        canvas.height = buffer.height
        canvas.getContext('2d')?.drawImage(buffer, 0, 0)
        canvas.dataset.rendered = 'true'
        buffer.width = 0
        setFailed(false)
      }
      render().catch((error: unknown) => {
        if (cancelled || (error as Error)?.name === 'RenderingCancelledException') return
        console.error('Page rendering failed', error)
        setFailed(true)
      })
      return () => {
        cancelled = true
        task?.cancel()
      }
    }, [pdf, source, rotation, scale, userUnit, width, height, attempt])

    useEffect(() => {
      const canvas = canvasRef.current
      return () => {
        // Releases the backing store of pages that scroll out of view.
        if (canvas && !canvas.isConnected) canvas.width = canvas.height = 0
      }
    }, [])

    return (
      <>
        <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-hidden="true" />
        {failed && (
          <div role="alert" className="absolute inset-0 grid place-content-center gap-2 text-sm text-red-700">
            This page could not be rendered.
            <button type="button" className="underline" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </button>
          </div>
        )}
      </>
    )
  },
  (a, b) =>
    a.pdf === b.pdf &&
    a.source === b.source &&
    a.userUnit === b.userUnit &&
    a.geometry.rotation === b.geometry.rotation &&
    a.geometry.scale === b.geometry.scale,
)
