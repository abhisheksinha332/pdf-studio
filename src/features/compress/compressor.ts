/** Compression service: worker lifecycle, verification and cancellation. */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type {
  CompressionLevel,
  CompressionProgress,
  CompressionReport,
  WorkerRequest,
  WorkerResponse,
} from './levels'
import { validatePdf } from './validate'

type EngineOutput = { bytes: Uint8Array; report: CompressionReport }

export interface CompressionResult extends EngineOutput {
  /** The verified result, ready to preview. */
  pdf: PDFDocumentProxy
}

export interface CompressionJob {
  result: Promise<CompressionResult>
  cancel: () => void
}

/** The input bytes are copied to the worker and are never modified or detached. */
export function startCompression(
  bytes: Uint8Array,
  level: CompressionLevel,
  onProgress: (progress: CompressionProgress) => void,
): CompressionJob {
  const controller = new AbortController()
  const { signal } = controller

  const runWorker = () =>
    new Promise<EngineOutput>((resolve, reject) => {
      const worker = new Worker(new URL('./compress.worker.ts', import.meta.url), { type: 'module' })
      const finish = (settle: () => void) => {
        worker.terminate()
        signal.removeEventListener('abort', onAbort)
        settle()
      }
      const onAbort = () => finish(() => reject(signal.reason))
      signal.addEventListener('abort', onAbort)
      worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
        if (data.type === 'progress') onProgress(data.progress)
        else if (data.type === 'done') finish(() => resolve({ bytes: data.bytes, report: data.report }))
        else finish(() => reject(new Error(data.message)))
      }
      worker.onerror = (event) => {
        console.error(event)
        finish(() =>
          reject(new Error('The compression engine stopped unexpectedly, possibly because it ran out of memory.')),
        )
      }
      worker.postMessage({ bytes, level } satisfies WorkerRequest)
    })

  const result = (async () => {
    const output = await runWorker()
    return { ...output, pdf: await validatePdf(bytes, output.bytes, onProgress, signal) }
  })()

  return { result, cancel: () => controller.abort() }
}
