import type { PDFDocumentProxy } from 'pdfjs-dist'
import { memo, useRef } from 'react'
import { ErrorBoundary } from '../../app/ErrorBoundary'
import { useNearViewport } from '../../hooks/useNearViewport'
import { useEditorStore } from '../../stores/editorStore'
import { useUiStore } from '../../stores/uiStore'
import type { Annotation, EditorPage, EditorTool } from '../../types'
import { displaySize, pageGeometry } from '../../utils/coordinates'
import AnnotationLayer from './AnnotationLayer'
import { PdfCanvas } from './PdfCanvas'
import { TextLayer } from './TextLayer'

const TEXT_TOOLS: EditorTool[] = [
  'textSelect',
  'highlightText',
  'underline',
  'strikethrough',
]
const NONE: Annotation[] = []

interface Props {
  page: EditorPage
  index: number
  pdf: PDFDocumentProxy | null
  zoom: number
}

export const PageView = memo(function PageView({ page, index, pdf, zoom }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const near = useNearViewport(ref)
  const annotations = useEditorStore((s) => s.doc?.annotations[page.id] ?? NONE)
  const current = useEditorStore((s) => s.currentPageId === page.id)
  const textTool = useUiStore((s) => TEXT_TOOLS.includes(s.tool))
  const editingHere = useUiStore((s) => s.editingId !== null && s.editingPageId === page.id)
  const geometry = pageGeometry(page, zoom)
  const size = displaySize(geometry)
  const source = pdf && page.source !== null ? page.source : null

  return (
    <div
      ref={ref}
      data-testid="page"
      data-page-id={page.id}
      data-page-index={index}
      data-rotation={geometry.rotation}
      aria-label={`Page ${index + 1}`}
      role="region"
      className={`relative mx-auto shrink-0 bg-white shadow-lg ${
        current ? 'outline-2 outline-offset-2 outline-blue-500' : ''
      }`}
      style={{ width: size.width, height: size.height }}
    >
      {(near || editingHere) && (
        <ErrorBoundary
          fallback={(retry) => (
            <div role="alert" className="grid size-full place-content-center text-sm text-red-700">
              Something went wrong on this page.
              <button type="button" className="underline" onClick={retry}>
                Try again
              </button>
            </div>
          )}
        >
          {source !== null && (
            <PdfCanvas
              pdf={pdf!}
              source={source}
              geometry={geometry}
              userUnit={page.userUnit}
            />
          )}
          {textTool && source !== null && (
            <TextLayer pdf={pdf!} source={source} geometry={geometry} userUnit={page.userUnit} />
          )}
          <AnnotationLayer pageId={page.id} geometry={geometry} annotations={annotations} />
        </ErrorBoundary>
      )}
    </div>
  )
})
