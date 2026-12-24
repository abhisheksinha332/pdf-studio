/** Decoding and re-encoding of PDF stream filters, including the predictors pdf-lib lacks. */
import { unzlibSync, zlibSync } from 'fflate'
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib'

const GENERIC = new Set(['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode'])

export function filterNames(dict: PDFDict): string[] {
  const filter = dict.lookup(PDFName.of('Filter'))
  const list = filter instanceof PDFArray ? filter.asArray().map((f) => dict.context.lookup(f)) : [filter]
  return list.flatMap((f) => (f instanceof PDFName ? [f.decodeText()] : []))
}

/** DecodeParms dictionaries, aligned with the filter list. */
export function decodeParams(dict: PDFDict): (PDFDict | undefined)[] {
  const params = dict.lookup(PDFName.of('DecodeParms'))
  const list = params instanceof PDFArray ? params.asArray().map((p) => dict.context.lookup(p)) : [params]
  return filterNames(dict).map((_, i) => (list[i] instanceof PDFDict ? (list[i] as PDFDict) : undefined))
}

export function numberEntry(dict: PDFDict, key: string, fallback: number): number {
  const value = dict.lookup(PDFName.of(key))
  return value instanceof PDFNumber ? value.asNumber() : fallback
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** Reverses a PNG or TIFF predictor on 8-bit data. */
function unpredict(data: Uint8Array, params: PDFDict): Uint8Array | null {
  const predictor = numberEntry(params, 'Predictor', 1)
  if (predictor === 1) return data
  if (numberEntry(params, 'BitsPerComponent', 8) !== 8) return null
  const colors = numberEntry(params, 'Colors', 1)
  const row = numberEntry(params, 'Columns', 1) * colors
  if (predictor === 2) {
    const out = data.slice()
    for (let i = 0; i < out.length; i++) if (i % row >= colors) out[i] += out[i - colors]
    return out
  }
  const rows = Math.floor(data.length / (row + 1))
  const out = new Uint8Array(rows * row)
  for (let y = 0; y < rows; y++) {
    const type = data[y * (row + 1)]
    for (let x = 0; x < row; x++) {
      const i = y * row + x
      const left = x >= colors ? out[i - colors] : 0
      const up = y ? out[i - row] : 0
      const corner = y && x >= colors ? out[i - row - colors] : 0
      const guess =
        type === 1 ? left : type === 2 ? up : type === 3 ? (left + up) >> 1 : type === 4 ? paeth(left, up, corner) : 0
      out[i] = data[y * (row + 1) + 1 + x] + guess
    }
  }
  return out
}

/** Applies the PNG predictor, choosing the cheapest filter for each row. */
export function predictPng(data: Uint8Array, row: number, colors: number): Uint8Array {
  const rows = data.length / row
  const out = new Uint8Array(rows * (row + 1))
  const candidates = Array.from({ length: 5 }, () => new Uint8Array(row))
  const costs = [0, 0, 0, 0, 0]
  for (let y = 0; y < rows; y++) {
    costs.fill(0)
    for (let x = 0; x < row; x++) {
      const i = y * row + x
      const value = data[i]
      const left = x >= colors ? data[i - colors] : 0
      const up = y ? data[i - row] : 0
      const corner = y && x >= colors ? data[i - row - colors] : 0
      const guesses = [0, left, up, (left + up) >> 1, paeth(left, up, corner)]
      for (let type = 0; type < 5; type++) {
        const difference = (value - guesses[type]) & 255
        candidates[type][x] = difference
        costs[type] += difference < 128 ? difference : 256 - difference
      }
    }
    const best = costs.indexOf(Math.min(...costs))
    out[y * (row + 1)] = best
    out.set(candidates[best], y * (row + 1) + 1)
  }
  return out
}

export const deflate = (data: Uint8Array) => zlibSync(data, { level: 9 })

/**
 * Applies the first `count` filters (all by default) of a stream. Returns null when a
 * filter is unsupported or the data is damaged; callers then leave the stream alone.
 */
export function decodeStream(stream: PDFRawStream, count = Infinity): Uint8Array | null {
  const filters = filterNames(stream.dict).slice(0, count)
  const params = decodeParams(stream.dict)
  let data = stream.contents
  try {
    for (const [i, filter] of filters.entries()) {
      if (!GENERIC.has(filter)) return null
      if (filter === 'FlateDecode') {
        const inflated = unzlibSync(data)
        const result = params[i] ? unpredict(inflated, params[i]) : inflated
        if (!result) return null
        data = result
      } else {
        if (params[i] && numberEntry(params[i], 'Predictor', 1) !== 1) return null
        const single = stream.dict.context.obj({ Filter: filter })
        data = decodePDFRawStream(PDFRawStream.of(single, data)).decode()
      }
    }
  } catch (error) {
    if (error instanceof RangeError) throw error
    return null
  }
  return data
}
