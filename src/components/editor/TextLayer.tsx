/** PDF.js text layer: makes the original text selectable for copying and text markup. */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useRef, type CSSProperties } from 'react'
import { pdfjs } from '../../features/pdf/pdfjs'
import type { PageGeometry } from '../../utils/coordinates'

interface Props {
  pdf: PDFDocumentProxy
  source: number
  geometry: PageGeometry
  userUnit: number
}

export function TextLayer({ pdf, source, geometry, userUnit }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const { rotation, scale } = geometry

  useEffect(() => {
    let cancelled = false
    let layer: InstanceType<typeof pdfjs.TextLayer> | undefined
    const container = ref.current
    const render = async () => {
      const page = await pdf.getPage(source + 1)
      if (cancelled || !container) return
      container.replaceChildren()
      layer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container,
        viewport: page.getViewport({ scale: scale / userUnit, rotation }),
      })
      await layer.render()
      container.dataset.rendered = 'true'
    }
    render().catch((error: unknown) => {
      if (!cancelled) console.error('Text layer failed', error)
    })
    return () => {
      cancelled = true
      layer?.cancel()
    }
  }, [pdf, source, rotation, scale, userUnit])

  return (
    <div
      ref={ref}
      className="textLayer"
      style={
        {
          '--total-scale-factor': scale,
          '--scale-round-x': '1px',
          '--scale-round-y': '1px',
        } as CSSProperties
      }
    />
  )
}
