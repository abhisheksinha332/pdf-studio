/** Reopens the result with PDF.js and checks that no page content it reports has changed. */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { loadPdf } from '../pdf/pdfjs'
import type { CompressionProgress } from './levels'

async function fingerprint(page: PDFPageProxy): Promise<string> {
  const [text, annotations] = await Promise.all([page.getTextContent(), page.getAnnotations()])
  return JSON.stringify([
    page.view.map(Math.round),
    page.rotate,
    page.userUnit,
    text.items.map((item) => ('str' in item ? item.str : '')),
    annotations.map((a) => [a.subtype, a.rect.map(Math.round), a.url ?? '']),
  ])
}

/** Returns the opened result for previewing; the caller must destroy it. */
export async function validatePdf(
  original: Uint8Array,
  compressed: Uint8Array,
  onProgress: (progress: CompressionProgress) => void,
  signal: AbortSignal,
): Promise<PDFDocumentProxy> {
  const failed = (reason: string) =>
    new Error(`The compressed file did not pass verification (${reason}), so it was discarded.`)
  let before: PDFDocumentProxy | undefined
  let after: PDFDocumentProxy | undefined
  try {
    signal.throwIfAborted()
    onProgress({ message: 'Verifying the result' })
    before = await loadPdf(original).promise
    after = await loadPdf(compressed).promise.catch(() => {
      throw failed('it cannot be opened')
    })
    if (after.numPages !== before.numPages) throw failed('the page count differs')
    for (let n = 1; n <= before.numPages; n++) {
      signal.throwIfAborted()
      onProgress({ message: 'Verifying pages', done: n - 1, total: before.numPages })
      const [a, b] = await Promise.all([before.getPage(n), after.getPage(n)])
      if ((await fingerprint(a)) !== (await fingerprint(b))) throw failed(`page ${n} differs`)
      a.cleanup()
      b.cleanup()
    }
    signal.throwIfAborted()
    return after
  } catch (error) {
    void after?.loadingTask.destroy()
    throw error
  } finally {
    void before?.loadingTask.destroy()
  }
}
