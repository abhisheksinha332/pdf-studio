/** Reusable signatures, stored locally. */
import type { PendingStamp } from '../../types'
import { createId } from '../../utils/ids'
import { db, type SignatureRecord } from '../autosave/db'

export function listSignatures(): Promise<SignatureRecord[]> {
  return db.signatures.orderBy('createdAt').reverse().toArray()
}

export async function saveSignature({ src, width, height }: PendingStamp): Promise<void> {
  await db.signatures.put({ id: createId(), src, width, height, createdAt: Date.now() })
}

export function deleteSignature(id: string): Promise<void> {
  return db.signatures.delete(id)
}

/** Places drawn or typed ink on a transparent canvas trimmed to its content. */
export function trimmedStamp(source: HTMLCanvasElement): PendingStamp | null {
  const context = source.getContext('2d')
  if (!context) return null
  const { width, height } = source
  const { data } = context.getImageData(0, 0, width, height)
  let [left, top, right, bottom] = [width, height, -1, -1]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!data[(y * width + x) * 4 + 3]) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < 0) return null
  const canvas = document.createElement('canvas')
  canvas.width = right - left + 1
  canvas.height = bottom - top + 1
  canvas.getContext('2d')!.drawImage(source, -left, -top)
  const fit = Math.min(1, 180 / canvas.width)
  return {
    role: 'signature',
    src: canvas.toDataURL('image/png'),
    width: canvas.width * fit,
    height: canvas.height * fit,
  }
}
