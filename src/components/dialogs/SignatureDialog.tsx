/** Create a visual signature by drawing, typing or uploading, or reuse a saved one. */
import { Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { toast } from 'sonner'
import { readImageFile } from '../../features/annotations/images'
import type { SignatureRecord } from '../../features/autosave/db'
import {
  deleteSignature,
  listSignatures,
  saveSignature,
  trimmedStamp,
} from '../../features/signatures/signatures'
import { useUiStore } from '../../stores/uiStore'
import type { PendingStamp } from '../../types'
import { IconButton } from '../IconButton'
import { Modal } from './Modal'

const INK = '#0f172a'
const CURSIVE = 'italic 72px "Segoe Script", "Brush Script MT", "Snell Roundhand", cursive'

function SignatureForm() {
  const [mode, setMode] = useState<'draw' | 'type' | 'upload'>('draw')
  const [typed, setTyped] = useState('')
  const [remember, setRemember] = useState(true)
  const [saved, setSaved] = useState<SignatureRecord[]>([])
  const [uploaded, setUploaded] = useState<PendingStamp | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)

  const close = () => useUiStore.getState().set({ signatureDialogOpen: false })

  useEffect(() => {
    listSignatures()
      .then(setSaved)
      .catch((error: unknown) => console.error(error))
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || mode !== 'type') return
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.font = CURSIVE
    context.fillStyle = INK
    context.textBaseline = 'middle'
    context.textAlign = 'center'
    context.fillText(typed, canvas.width / 2, canvas.height / 2, canvas.width - 40)
  }, [typed, mode])

  const position = (event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget
    const box = canvas.getBoundingClientRect()
    return [
      ((event.clientX - box.left) * canvas.width) / box.width,
      ((event.clientY - box.top) * canvas.height) / box.height,
    ] as const
  }

  const start = (event: PointerEvent<HTMLCanvasElement>) => {
    if (mode !== 'draw') return
    const context = event.currentTarget.getContext('2d')
    if (!context) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drawing.current = true
    Object.assign(context, { strokeStyle: INK, lineWidth: 4, lineCap: 'round', lineJoin: 'round' })
    context.beginPath()
    context.moveTo(...position(event))
  }

  const extend = (event: PointerEvent<HTMLCanvasElement>) => {
    const context = event.currentTarget.getContext('2d')
    if (!drawing.current || !context) return
    context.lineTo(...position(event))
    context.stroke()
  }

  const clear = () => {
    const canvas = canvasRef.current
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    setTyped('')
  }

  const choose = (stamp: PendingStamp) => {
    useUiStore.getState().set({ signatureDialogOpen: false, tool: 'signature', stamp })
    toast.info('Click on a page to place your signature.')
  }

  const confirm = async () => {
    const stamp = mode === 'upload' ? uploaded : trimmedStamp(canvasRef.current!)
    if (!stamp) {
      toast.error('Create a signature first.')
      return
    }
    if (remember) {
      await saveSignature(stamp).catch((error: unknown) => {
        console.error(error)
        toast.error('The signature could not be saved for later, but you can still place it.')
      })
    }
    choose(stamp)
  }

  return (
    <Modal title="Add a signature" onClose={close}>
      <p className="mb-3 text-xs text-slate-500">
        This places a picture of your signature. It is not a cryptographic digital signature: it
        does not verify your identity or protect the document from changes.
      </p>
      <div role="tablist" className="mb-3 flex gap-1">
        {(['draw', 'type', 'upload'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            className={`btn capitalize ${mode === id ? 'btn-active' : ''}`}
            onClick={() => {
              clear()
              setMode(id)
            }}
          >
            {id}
          </button>
        ))}
      </div>

      {mode === 'type' && (
        <input
          className="input mb-2 w-full"
          aria-label="Your name"
          placeholder="Type your name"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      )}
      {mode === 'upload' ? (
        <div>
          <input
            type="file"
            aria-label="Signature image"
            accept="image/png,image/jpeg"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              readImageFile(file, 'signature')
                .then(setUploaded)
                .catch((error: Error) => toast.error(error.message))
            }}
          />
          {uploaded && <img src={uploaded.src} alt="Signature preview" className="mt-2 max-h-32 bg-white" />}
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            width={600}
            height={200}
            data-testid="signature-pad"
            aria-label="Signature pad"
            className="w-full touch-none rounded-lg border border-dashed border-slate-400 bg-white"
            onPointerDown={start}
            onPointerMove={extend}
            onPointerUp={() => (drawing.current = false)}
          />
          <button type="button" className="text-sm underline" onClick={clear}>
            Clear
          </button>
        </>
      )}

      {saved.length > 0 && (
        <div className="mt-3">
          <h3 className="panel-title">Saved signatures</h3>
          <ul className="flex flex-wrap gap-2">
            {saved.map((signature) => (
              <li key={signature.id} className="flex items-center gap-1 rounded border border-slate-300 p-1">
                <button
                  type="button"
                  aria-label="Use saved signature"
                  className="bg-white p-1"
                  onClick={() => choose({ role: 'signature', ...signature })}
                >
                  <img src={signature.src} alt="" className="h-8" />
                </button>
                <IconButton
                  icon={Trash2}
                  label="Delete saved signature"
                  onClick={() => {
                    deleteSignature(signature.id)
                      .then(() => setSaved((list) => list.filter((s) => s.id !== signature.id)))
                      .catch(() => toast.error('The signature could not be deleted.'))
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        Save in this browser for reuse
      </label>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="btn btn-outline" onClick={close}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void confirm()}>
          Use signature
        </button>
      </div>
    </Modal>
  )
}

export function SignatureDialog() {
  const open = useUiStore((s) => s.signatureDialogOpen)
  return open ? <SignatureForm /> : null
}
