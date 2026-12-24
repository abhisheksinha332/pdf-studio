/** Page-by-page preview of a compressed result, drawn with PDF.js. */
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useState } from 'react'
import { CSS_UNITS, displaySize, normalizeRotation, type PageGeometry } from '../../utils/coordinates'
import { PdfCanvas } from '../editor/PdfCanvas'
import { IconButton } from '../IconButton'

const ZOOMS = ['fit', '1', '2', '4'] as const
const FIT_WIDTH = 900

interface Sheet {
  index: number
  geometry: Omit<PageGeometry, 'scale'>
  userUnit: number
}

export function CompressPreview({ pdf }: { pdf: PDFDocumentProxy }) {
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number]>('fit')
  const [sheet, setSheet] = useState<Sheet | null>(null)

  useEffect(() => {
    let cancelled = false
    void pdf.getPage(index + 1).then((page) => {
      if (cancelled) return
      const [x0, y0, x1, y1] = page.view
      setSheet({
        index,
        geometry: { width: x1 - x0, height: y1 - y0, rotation: normalizeRotation(page.rotate) },
        userUnit: page.userUnit || 1,
      })
    })
    return () => {
      cancelled = true
    }
  }, [pdf, index])

  let geometry: PageGeometry | null = null
  if (sheet) {
    const points = displaySize({ ...sheet.geometry, scale: sheet.userUnit })
    const fit = Math.min(CSS_UNITS, Math.min(FIT_WIDTH, window.innerWidth - 96) / points.width)
    const scale = (zoom === 'fit' ? fit : Number(zoom) * CSS_UNITS) * sheet.userUnit
    geometry = { ...sheet.geometry, scale }
  }

  return (
    <div data-testid="compress-preview">
      <div className="mb-2 flex items-center justify-center gap-2 text-sm">
        <IconButton icon={ChevronLeft} label="Previous preview page" disabled={index === 0} onClick={() => setIndex(index - 1)} />
        <span>
          Page {index + 1} of {pdf.numPages}
        </span>
        <IconButton icon={ChevronRight} label="Next preview page" disabled={index >= pdf.numPages - 1} onClick={() => setIndex(index + 1)} />
        <label className="ml-3 flex items-center gap-1">
          Zoom
          <select className="input" value={zoom} onChange={(event) => setZoom(event.target.value as (typeof ZOOMS)[number])}>
            {ZOOMS.map((value) => (
              <option key={value} value={value}>
                {value === 'fit' ? 'Fit' : `${Number(value) * 100}%`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="h-[55vh] overflow-auto rounded-lg bg-slate-200 p-3 dark:bg-slate-800">
        {geometry && sheet && (
          <div className="relative mx-auto bg-white shadow" style={displaySize(geometry)}>
            <PdfCanvas key={sheet.index} pdf={pdf} source={sheet.index} geometry={geometry} userUnit={sheet.userUnit} />
          </div>
        )}
      </div>
    </div>
  )
}
