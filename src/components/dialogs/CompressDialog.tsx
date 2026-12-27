/** Compress PDF: choose a level, run it, compare sizes, preview and download. */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { startCompression, type CompressionJob, type CompressionResult } from '../../features/compress/compressor'
import { LEVELS, type CompressionLevel, type CompressionProgress } from '../../features/compress/levels'
import { compareSizes } from '../../features/compress/stats'
import { downloadPdf } from '../../features/export/files'
import { originalFileSize, prepareForCompression } from '../../services/documentService'
import { useEditorStore } from '../../stores/editorStore'
import { useUiStore } from '../../stores/uiStore'
import { formatBytes } from '../../utils/format'
import { CompressPreview } from './CompressPreview'
import { Modal } from './Modal'

type Prepared = Awaited<ReturnType<typeof prepareForCompression>>

type Phase =
  | { name: 'setup' }
  | { name: 'running'; progress: CompressionProgress }
  | { name: 'error'; message: string }
  | { name: 'done'; result: CompressionResult; level: CompressionLevel; inputSize: number; edited: boolean }

const close = () => useUiStore.getState().set({ compressOpen: false })

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-slate-500">{label}</dt>
          <dd className="min-w-0 font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Results({ phase }: { phase: Extract<Phase, { name: 'done' }> }) {
  const { result, level, inputSize, edited } = phase
  const { report } = result
  const outputSize = result.bytes.length
  const comparison = compareSizes(inputSize, outputSize)
  const original = originalFileSize()
  const skipped = Object.entries(report.skipped)
    .map(([reason, count]) => `${count} ${reason}`)
    .join(', ')
  return (
    <div data-testid="compress-results">
      <Rows
        rows={[
          [edited ? 'Current PDF with your edits' : 'Original size', formatBytes(inputSize)],
          ['Compressed size', formatBytes(outputSize)],
          ['Space saved', comparison?.reduced ? formatBytes(comparison.saved) : 'None'],
          ['Reduction', comparison?.reduced ? `${comparison.percent.toFixed(1)}%` : 'No reduction'],
          ['Compression level', LEVELS[level].label],
        ]}
      />
      {!comparison?.reduced && (
        <p role="alert" className="mb-3 rounded bg-amber-100 p-2 text-sm text-amber-900">
          Compression did not reduce the size of this PDF: the output is not smaller, usually because the
          file is already well optimised. Keep your current file or try another level.
        </p>
      )}
      {edited && original !== null && comparison?.reduced && outputSize >= original && (
        <p className="mb-3 text-sm">
          It is still not smaller than the file you opened ({formatBytes(original)}) because of your edits.
        </p>
      )}
      <ul className="mb-4 list-disc pl-5 text-xs text-slate-500">
        <li>
          {report.optimisedImages} of {report.images} images recompressed, {report.downsampledImages} downsampled
        </li>
        {report.duplicatesRemoved > 0 && <li>{report.duplicatesRemoved} duplicate resources merged</li>}
        {skipped && <li>Images left unchanged: {skipped}</li>}
        <li>Page count, page sizes, text and annotations were verified with PDF.js</li>
      </ul>
      {report.signed && (
        <p role="alert" className="mb-3 rounded bg-amber-100 p-2 text-sm text-amber-900">
          This PDF is digitally signed. Compression rewrites the file, so signatures in the compressed copy
          are no longer valid.
        </p>
      )}
    </div>
  )
}

export function CompressDialog() {
  const fileName = useEditorStore((s) => s.session!.name)
  const blocker = useEditorStore((s) => s.session!.exportBlocker)
  const pageCount = useEditorStore((s) => s.doc!.pages.length)
  const [level, setLevel] = useState<CompressionLevel>('medium')
  const [phase, setPhase] = useState<Phase>({ name: 'setup' })
  const [preview, setPreview] = useState(false)
  // Increasing the run number makes anything still in flight irrelevant.
  const run = useRef(0)
  const job = useRef<CompressionJob | null>(null)
  const output = useRef<CompressionResult | null>(null)
  const prepared = useRef<Prepared | null>(null)
  const originalSize = originalFileSize()

  const discard = () => {
    run.current++
    job.current?.cancel()
    job.current = null
    void output.current?.pdf.loadingTask.destroy()
    output.current = null
  }

  useEffect(() => discard, [])

  const reset = () => {
    discard()
    setPreview(false)
    setPhase({ name: 'setup' })
  }

  const start = async () => {
    discard()
    const current = run.current
    const report = (progress: CompressionProgress) => {
      if (current === run.current) setPhase({ name: 'running', progress })
    }
    report({ message: 'Preparing your PDF' })
    try {
      const input = (prepared.current ??= await prepareForCompression())
      if (current !== run.current) return
      job.current = startCompression(input.bytes, level, report)
      const result = await job.current.result
      if (current !== run.current) return void result.pdf.loadingTask.destroy()
      output.current = result
      setPhase({ name: 'done', result, level, inputSize: input.bytes.length, edited: input.edited })
    } catch (error) {
      if (current !== run.current) return
      console.error(error)
      setPhase({
        name: 'error',
        message: error instanceof Error && error.message ? error.message : 'The PDF could not be compressed.',
      })
    }
  }

  const download = (result: CompressionResult) => {
    try {
      void downloadPdf(result.bytes, fileName.replace(/(\.pdf)?$/i, '-compressed.pdf')).catch((error) => {
        console.error(error)
        toast.error('The download failed. Please try again.')
      })
    } catch (error) {
      console.error(error)
      toast.error('The download failed. Please try again.')
    }
  }

  const reduced = phase.name === 'done' && !!compareSizes(phase.inputSize, phase.result.bytes.length)?.reduced

  return (
    <Modal title="Compress PDF" onClose={close} wide={preview}>
      {!preview && (
        <Rows
          rows={[
            ['File name', fileName],
            ['Original file size', originalSize === null ? 'New document (no file yet)' : formatBytes(originalSize)],
            ['Pages', String(pageCount)],
          ]}
        />
      )}

      {phase.name === 'setup' && (
        <>
          {blocker ? (
            <p role="alert" className="mb-3 rounded bg-amber-100 p-2 text-sm text-amber-900">
              This PDF cannot be compressed. {blocker}
            </p>
          ) : (
            <fieldset className="mb-3 space-y-2">
              <legend className="panel-title">Compression level</legend>
              {(Object.keys(LEVELS) as CompressionLevel[]).map((value) => (
                <label key={value} className="flex cursor-pointer gap-2 rounded-lg border border-slate-300 p-2 has-checked:border-blue-600 dark:border-slate-600">
                  <input type="radio" name="level" value={value} checked={level === value} onChange={() => setLevel(value)} />
                  <span className="text-sm">
                    <span className="font-medium">
                      {LEVELS[value].label}
                      {value === 'medium' && ' (recommended)'}
                    </span>
                    <span className="block text-slate-500">{LEVELS[value].description}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {level === 'high' && !blocker && (
            <p role="alert" className="mb-3 rounded bg-amber-100 p-2 text-sm text-amber-900">
              High compression can visibly reduce image quality. Check the preview before using the file.
            </p>
          )}
          <p className="mb-3 text-xs text-slate-500">
            The output size depends on the PDF and is shown after compression. Everything runs on this
            device, and your document is not changed.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-outline" onClick={close}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={!!blocker} onClick={() => void start()}>
              Start compression
            </button>
          </div>
        </>
      )}

      {phase.name === 'running' && (
        <>
          <p className="mb-1 text-sm" aria-live="polite">
            {phase.progress.message}
            {phase.progress.total ? ` (${phase.progress.done} of ${phase.progress.total})` : '…'}
          </p>
          <progress
            aria-label="Compression progress"
            className="mb-4 w-full accent-blue-600"
            {...(phase.progress.total ? { value: phase.progress.done, max: phase.progress.total } : {})}
          />
          <div className="flex justify-end">
            <button type="button" className="btn btn-outline" onClick={reset}>
              Cancel compression
            </button>
          </div>
        </>
      )}

      {phase.name === 'error' && (
        <>
          <p role="alert" className="mb-4 rounded bg-red-100 p-2 text-sm text-red-900">
            {phase.message} Your document is unchanged.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-outline" onClick={close}>
              Close
            </button>
            <button type="button" className="btn btn-primary" onClick={reset}>
              Try again
            </button>
          </div>
        </>
      )}

      {phase.name === 'done' && (
        <>
          {preview ? <CompressPreview pdf={phase.result.pdf} /> : <Results phase={phase} />}
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-outline" onClick={close}>
              Close
            </button>
            <button type="button" className="btn btn-outline" onClick={reset}>
              Try another level
            </button>
            <button type="button" className="btn btn-outline" onClick={() => setPreview(!preview)}>
              {preview ? 'Back to results' : 'Preview compressed PDF'}
            </button>
            {reduced && (
              <button type="button" className="btn btn-primary" onClick={() => download(phase.result)}>
                Download compressed PDF
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}
