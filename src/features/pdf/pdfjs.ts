/** Everything that talks to PDF.js for opening documents. */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { EditorPage } from '../../types'
import { normalizeRotation } from '../../utils/coordinates'
import { createId } from '../../utils/ids'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export { pdfjs }

export class DocumentError extends Error {}
export class PasswordCancelledError extends DocumentError {}

const assetUrl = (folder: string) =>
  new URL(`${import.meta.env.BASE_URL}pdfjs/${folder}/`, document.baseURI).href

export function hasPdfHeader(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  return head.includes('%PDF-')
}

/** Starts loading a PDF with the local PDF.js assets. */
export function loadPdf(bytes: Uint8Array) {
  // PDF.js transfers the buffer to its worker, so it gets a copy.
  return pdfjs.getDocument({
    data: bytes.slice(),
    cMapUrl: assetUrl('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assetUrl('standard_fonts'),
    wasmUrl: assetUrl('wasm'),
    iccUrl: assetUrl('iccs'),
    enableXfa: false,
  })
}

export async function openPdf(
  bytes: Uint8Array,
  requestPassword: (wasIncorrect: boolean) => Promise<string | null>,
): Promise<PDFDocumentProxy> {
  if (!hasPdfHeader(bytes)) throw new DocumentError('This file is not a PDF.')
  const task = loadPdf(bytes)
  let cancelled = false
  task.onPassword = (updatePassword: (password: string) => void, reason: number) => {
    void requestPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD).then(
      (password) => {
        if (password === null) {
          cancelled = true
          void task.destroy()
        } else updatePassword(password)
      },
    )
  }
  try {
    return await task.promise
  } catch (error) {
    if (cancelled) throw new PasswordCancelledError('A password is required to open this PDF.')
    console.error(error)
    throw new DocumentError('This PDF is damaged or uses an unsupported structure.')
  }
}

export async function readPages(pdf: PDFDocumentProxy): Promise<EditorPage[]> {
  const pages: EditorPage[] = []
  for (let index = 0; index < pdf.numPages; index++) {
    const page = await pdf.getPage(index + 1)
    const [x0, y0, x1, y1] = page.view
    pages.push({
      id: createId(),
      source: index,
      box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
      baseRotation: normalizeRotation(page.rotate),
      rotation: 0,
      userUnit: page.userUnit || 1,
    })
  }
  return pages
}

/** Explains why pdf-lib cannot write this document, or returns null if it can. */
export async function findExportBlocker(bytes: Uint8Array): Promise<string | null> {
  const { PDFDocument, EncryptedPDFError } = await import('pdf-lib')
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    doc.getPageCount()
    return null
  } catch (error) {
    if (error instanceof EncryptedPDFError || /encrypted/i.test(String(error))) {
      return 'This PDF is encrypted. You can view and annotate it, but exporting, saving and printing edits is not supported.'
    }
    console.error(error)
    return 'The export library cannot read this PDF, so exporting, saving and printing edits is not supported.'
  }
}
