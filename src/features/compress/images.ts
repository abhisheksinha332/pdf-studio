/** Downsamples and recompresses image XObjects, leaving anything it cannot do safely. */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib'
import type { CompressionReport, LevelSettings } from './levels'
import type { Placements } from './placements'
import { decodeJpeg, downscale, encodeJpeg, jpegInfo, looksPhotographic, type Raster } from './raster'
import { decodeParams, decodeStream, deflate, filterNames, numberEntry, predictPng } from './streams'

const MAX_PIXELS = 80_000_000
const MIN_BYTES = 4096
/** Downsampling for a smaller excess than this is not worth the loss of sharpness. */
const DPI_TOLERANCE = 1.1
const UNDECODABLE = 'could not be decoded'

const key = (value: string) => PDFName.of(value)

/** 1 (gray) or 3 (RGB) channels, or null for colour spaces that are not re-encoded. */
function channelsOf(dict: PDFDict): 1 | 3 | null {
  const space = dict.lookup(key('ColorSpace'))
  const family = space instanceof PDFArray ? space.lookup(0) : space
  if (family === key('DeviceRGB') || family === key('CalRGB')) return 3
  if (family === key('DeviceGray') || family === key('CalGray')) return 1
  if (family === key('ICCBased') && space instanceof PDFArray) {
    const profile = space.lookup(1)
    const count = profile instanceof PDFRawStream ? numberEntry(profile.dict, 'N', 0) : 0
    return count === 1 || count === 3 ? count : null
  }
  return null
}

function hasUnusualDecode(dict: PDFDict): boolean {
  const decode = dict.lookup(key('Decode'))
  if (!(decode instanceof PDFArray)) return false
  return decode.asArray().some((value, i) => !(value instanceof PDFNumber) || value.asNumber() !== i % 2)
}

/** Why an image must stay as it is, or null if it can be processed. */
function skipReason(stream: PDFRawStream): string | null {
  const { dict } = stream
  const filters = filterNames(dict)
  if (dict.lookup(key('ImageMask'))?.toString() === 'true') return '1-bit stencil'
  if (filters.includes('JPXDecode')) return 'JPEG 2000'
  if (filters.includes('CCITTFaxDecode') || filters.includes('JBIG2Decode')) return 'black-and-white scan'
  if (numberEntry(dict, 'BitsPerComponent', 0) !== 8) return 'not 8-bit'
  if (!channelsOf(dict)) return 'CMYK, indexed or special colour'
  if (hasUnusualDecode(dict) || dict.lookup(key('Mask')) instanceof PDFArray) return 'colour mapping or colour key'
  const jpeg = filters.indexOf('DCTDecode')
  if (jpeg >= 0 && jpeg !== filters.length - 1) return 'unsupported filter'
  if (jpeg >= 0 && decodeParams(dict)[jpeg]?.has(key('ColorTransform'))) return 'custom colour transform'
  const pixels = numberEntry(dict, 'Width', 0) * numberEntry(dict, 'Height', 0)
  if (pixels <= 0 || pixels > MAX_PIXELS) return 'too large to process safely'
  return null
}

interface Encoded {
  data: Uint8Array
  filter: 'DCTDecode' | 'FlateDecode'
  predictor: boolean
  width: number
  height: number
}

function lossless(image: Raster): Encoded {
  const { data, width, height, channels } = image
  const plain = deflate(data)
  const predicted = deflate(predictPng(data, width * channels, channels))
  const predictor = predicted.length < plain.length
  return { data: predictor ? predicted : plain, filter: 'FlateDecode', predictor, width, height }
}

/** The smallest acceptable replacement for one image, or null to keep it. */
async function reencode(
  stream: PDFRawStream,
  settings: LevelSettings,
  inches: { width: number; height: number } | undefined,
  isMask: boolean,
): Promise<{ encoded: Encoded; downsampled: boolean } | typeof UNDECODABLE | null> {
  const { dict } = stream
  const width = numberEntry(dict, 'Width', 0)
  const height = numberEntry(dict, 'Height', 0)
  const channels = channelsOf(dict)!

  let scale = 1
  if (inches && inches.width > 0 && inches.height > 0) {
    // The lower of the two resolutions, so that neither direction drops below the target.
    const dpi = Math.min(width / inches.width, height / inches.height)
    if (dpi > settings.maxDpi * DPI_TOLERANCE) scale = settings.maxDpi / dpi
  }

  const filters = filterNames(dict)
  const isJpeg = filters.at(-1) === 'DCTDecode'
  const bytes = decodeStream(stream, isJpeg ? filters.length - 1 : filters.length)
  if (!bytes) return UNDECODABLE

  let image: Raster
  if (isJpeg) {
    const info = jpegInfo(bytes)
    if (!info || info.width !== width || info.height !== height || info.components !== channels) {
      return UNDECODABLE
    }
    image = await decodeJpeg(bytes, channels)
  } else {
    if (bytes.length < width * height * channels) return UNDECODABLE
    image = { data: bytes.subarray(0, width * height * channels), width, height, channels }
  }
  if (scale < 1) {
    image = downscale(image, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
  }

  // Masks stay lossless: JPEG artefacts in transparency cause visible halos.
  const toJpeg = !isMask && (isJpeg || (settings.lossyForLossless && looksPhotographic(image)))
  const encoded: Encoded = toJpeg
    ? {
        data: await encodeJpeg(image, settings.jpegQuality),
        filter: 'DCTDecode',
        predictor: false,
        width: image.width,
        height: image.height,
      }
    : lossless(image)

  const needed = scale === 1 && isJpeg && !isMask ? settings.minSaving : 0.03
  if (encoded.data.length > stream.contents.length * (1 - needed)) return null
  return { encoded, downsampled: scale < 1 }
}

function replace(doc: PDFDocument, ref: PDFRef, stream: PDFRawStream, encoded: Encoded) {
  const channels = channelsOf(stream.dict)!
  const dict = stream.dict.clone(doc.context)
  dict.set(key('Width'), PDFNumber.of(encoded.width))
  dict.set(key('Height'), PDFNumber.of(encoded.height))
  dict.set(key('Filter'), key(encoded.filter))
  dict.delete(key('DecodeParms'))
  // A decoded-length hint would now be wrong.
  dict.delete(key('DL'))
  if (encoded.predictor) {
    dict.set(
      key('DecodeParms'),
      doc.context.obj({ Predictor: 15, Colors: channels, BitsPerComponent: 8, Columns: encoded.width }),
    )
  }
  doc.context.assign(ref, PDFRawStream.of(dict, encoded.data))
}

type ImageSummary = Pick<CompressionReport, 'images' | 'optimisedImages' | 'downsampledImages' | 'skipped'>

export async function optimiseImages(
  doc: PDFDocument,
  settings: LevelSettings,
  placements: Placements,
  onProgress: (done: number, total: number) => void,
): Promise<ImageSummary> {
  const images = doc.context
    .enumerateIndirectObjects()
    .filter(
      (entry): entry is [PDFRef, PDFRawStream] =>
        entry[1] instanceof PDFRawStream && entry[1].dict.get(key('Subtype')) === key('Image'),
    )
  const summary: ImageSummary = { images: images.length, optimisedImages: 0, downsampledImages: 0, skipped: {} }
  const skip = (reason: string) => (summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1)

  // A soft mask covers the same area as its image, so it inherits the image's size.
  const masks = new Set<PDFRef>()
  const preblended = new Set<PDFRef>()
  const sizes = new Map(placements.sizes)
  const unmeasured = new Set(placements.unmeasured)
  for (const [ref, stream] of images) {
    for (const entry of ['SMask', 'Mask']) {
      const maskRef = stream.dict.get(key(entry))
      if (!(maskRef instanceof PDFRef)) continue
      masks.add(maskRef)
      const mask = doc.context.lookup(maskRef)
      // Pre-blended colour ("Matte") requires image and mask to keep identical dimensions.
      if (mask instanceof PDFRawStream && mask.dict.has(key('Matte'))) preblended.add(ref).add(maskRef)
      const size = sizes.get(ref)
      if (unmeasured.has(ref) || !size) unmeasured.add(maskRef)
      if (!size) continue
      const current = sizes.get(maskRef)
      sizes.set(maskRef, {
        width: Math.max(size.width, current?.width ?? 0),
        height: Math.max(size.height, current?.height ?? 0),
      })
    }
  }

  for (const [index, [ref, stream]] of images.entries()) {
    onProgress(index, images.length)
    const reason = preblended.has(ref) ? 'pre-blended transparency' : skipReason(stream)
    if (reason) {
      skip(reason)
      continue
    }
    if (stream.contents.length < MIN_BYTES) continue
    try {
      const size = unmeasured.has(ref) ? undefined : sizes.get(ref)
      const outcome = await reencode(stream, settings, size, masks.has(ref))
      if (outcome === UNDECODABLE) skip(outcome)
      else if (outcome) {
        replace(doc, ref, stream, outcome.encoded)
        summary.optimisedImages++
        if (outcome.downsampled) summary.downsampledImages++
      }
    } catch (error) {
      if (error instanceof RangeError) throw error
      console.warn('Image left unchanged', error)
      skip(UNDECODABLE)
    }
  }
  onProgress(images.length, images.length)
  return summary
}
