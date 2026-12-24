/** Validates and prepares user-chosen images. */
import type { PendingStamp } from '../../types'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

export function sniffImage(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png'
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  return null
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('The image could not be decoded.'))
    image.src = url
  })
}

/**
 * Re-encodes through a canvas, which applies camera (EXIF) orientation: the screen
 * honours it but PDF embedding would not.
 */
export async function readImageFile(
  file: File,
  role: PendingStamp['role'],
): Promise<PendingStamp> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Images must be 10 MB or smaller.')
  const type = sniffImage(new Uint8Array(await file.slice(0, 4).arrayBuffer()))
  if (!type) throw new Error('Only PNG and JPEG images can be inserted.')
  const url = URL.createObjectURL(file)
  try {
    const image = await loadImage(url)
    const shrink = Math.min(1, 3000 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.naturalWidth * shrink)
    canvas.height = Math.round(image.naturalHeight * shrink)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is not available.')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const src = canvas.toDataURL(type, 0.92)
    // Default placement size in page units.
    const fit = Math.min(1, (role === 'signature' ? 180 : 300) / canvas.width)
    return { role, src, width: canvas.width * fit, height: canvas.height * fit }
  } finally {
    URL.revokeObjectURL(url)
  }
}
