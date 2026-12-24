/** Pixel operations on interleaved 8-bit images, and the JPEG codec (MozJPEG). */
import { decode, encode } from '@jsquash/jpeg'

export interface Raster {
  data: Uint8Array
  width: number
  height: number
  channels: 1 | 3
}

/** Area-averaging downscale. Only one output row is buffered at a time. */
export function downscale(source: Raster, width: number, height: number): Raster {
  const { data, channels } = source
  const scaleX = source.width / width
  const scaleY = source.height / height
  const columns = Array.from({ length: width }, (_, x) => {
    const from = x * scaleX
    const to = Math.min(source.width, (x + 1) * scaleX)
    const parts: [number, number][] = []
    for (let i = Math.floor(from); i < to; i++) {
      parts.push([i * channels, Math.min(i + 1, to) - Math.max(i, from)])
    }
    return parts
  })
  const out = new Uint8Array(width * height * channels)
  const sums = new Float64Array(width * channels)
  for (let y = 0; y < height; y++) {
    const from = y * scaleY
    const to = Math.min(source.height, (y + 1) * scaleY)
    sums.fill(0)
    for (let row = Math.floor(from); row < to; row++) {
      const weight = Math.min(row + 1, to) - Math.max(row, from)
      const offset = row * source.width * channels
      for (let x = 0; x < width; x++) {
        for (const [index, share] of columns[x]) {
          for (let c = 0; c < channels; c++) {
            sums[x * channels + c] += data[offset + index + c] * share * weight
          }
        }
      }
    }
    const area = scaleX * scaleY
    for (let i = 0; i < sums.length; i++) {
      out[y * width * channels + i] = Math.min(255, Math.round(sums[i] / area))
    }
  }
  return { data: out, width, height, channels }
}

/**
 * Distinguishes photographs and scans, where JPEG works well, from line art and
 * screenshots, where it causes visible artefacts: the former rarely repeat a pixel exactly.
 */
export function looksPhotographic({ data, width, height, channels }: Raster): boolean {
  const step = Math.max(1, Math.floor((width * height) / 40_000))
  let samples = 0
  let gentle = 0
  for (let pixel = 0; pixel + 1 < width * height; pixel += step) {
    let difference = 0
    for (let c = 0; c < channels; c++) {
      difference = Math.max(difference, Math.abs(data[pixel * channels + c] - data[(pixel + 1) * channels + c]))
    }
    samples++
    if (difference > 0 && difference <= 24) gentle++
  }
  return samples > 0 && gentle / samples > 0.3
}

/** Reads the frame header of a JPEG without decoding it. */
export function jpegInfo(data: Uint8Array): { width: number; height: number; components: number } | null {
  if (data[0] !== 0xff || data[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < data.length && data[i] === 0xff) {
    const marker = data[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return {
        height: (data[i + 5] << 8) | data[i + 6],
        width: (data[i + 7] << 8) | data[i + 8],
        components: data[i + 9],
      }
    }
    i += 2 + ((data[i + 2] << 8) | data[i + 3])
  }
  return null
}

const GRAYSCALE = 1
const YCBCR = 3

export async function decodeJpeg(bytes: Uint8Array, channels: 1 | 3): Promise<Raster> {
  // EXIF orientation is ignored by default, exactly as PDF viewers ignore it.
  const image = await decode(bytes.slice().buffer)
  const data = new Uint8Array(image.width * image.height * channels)
  for (let i = 0, j = 0; i < data.length; j += 4) {
    for (let c = 0; c < channels; c++) data[i++] = image.data[j + c]
  }
  return { data, width: image.width, height: image.height, channels }
}

export async function encodeJpeg(image: Raster, quality: number): Promise<Uint8Array> {
  const { width, height, channels } = image
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255)
  const step = channels === 3 ? 1 : 0
  for (let i = 0, j = 0; i < image.data.length; i += channels, j += 4) {
    rgba[j] = image.data[i]
    rgba[j + 1] = image.data[i + step]
    rgba[j + 2] = image.data[i + 2 * step]
  }
  const result = await encode({ data: rgba, width, height } as ImageData, {
    quality,
    color_space: channels === 1 ? GRAYSCALE : YCBCR,
  })
  return new Uint8Array(result)
}
