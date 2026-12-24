// @vitest-environment node
// Integration: the real engine and MozJPEG codec, with results reopened by PDF.js.
import { readFileSync } from 'node:fs'
import { init as initDecoder } from '@jsquash/jpeg/decode'
import { init as initEncoder } from '@jsquash/jpeg/encode'
import fontkit from '@pdf-lib/fontkit'
import {
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
  rgb,
  StandardFonts,
} from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { encryptedPdf } from '../e2e/encryptedPdf'
import { compressPdf } from '../src/features/compress/compressPdf'
import type { CompressionLevel } from '../src/features/compress/levels'
import { decodeJpeg, downscale, encodeJpeg, type Raster } from '../src/features/compress/raster'
import { compareSizes } from '../src/features/compress/stats'
import { predictPng, decodeStream } from '../src/features/compress/streams'
import { exportPdf } from '../src/features/export/exportPdf'
import { createBlankPage } from '../src/features/pdf/pageOps'
import type { Annotation } from '../src/types'

const wasm = (path: string) =>
  WebAssembly.compile(readFileSync(`node_modules/@jsquash/jpeg/codec/${path}.wasm`))

beforeAll(async () => {
  // The decoder returns ImageData, which Node does not have.
  globalThis.ImageData ??= class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  } as unknown as typeof ImageData
  await initDecoder(await wasm('dec/mozjpeg_dec'))
  await initEncoder(await wasm('enc/mozjpeg_enc'))
})

/** Smooth shading with grain, which behaves like a photograph or a scan. */
function photo(width: number, height: number, channels: 1 | 3 = 3): Raster {
  const data = new Uint8Array(width * height * channels)
  let seed = 7
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648
    const pixel = Math.floor(i / channels)
    const wave = Math.sin((pixel % width) / 37 + (i % channels)) + Math.cos(Math.floor(pixel / width) / 53)
    data[i] = 128 + wave * 55 + ((seed >> 16) % 13) - 6
  }
  return { data, width, height, channels }
}

const text = (id: string, value: string): Annotation => ({
  id, type: 'text', x: 60, y: 300, width: 300, height: 30, rotation: 0, text: value, fontFamily: 'sans',
  fontSize: 18, color: '#111111', bold: false, italic: false, underline: false, align: 'left',
  background: null, opacity: 1,
})

/** Three pages of different sizes with every kind of content compression must keep. */
async function mixedPdf() {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const helvetica = await doc.embedFont(StandardFonts.Helvetica)
  const unicode = await doc.embedFont(readFileSync('node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf'), {
    subset: true,
  })
  const jpeg = await doc.embedJpg(await encodeJpeg(photo(1600, 1200), 95))

  const first = doc.addPage([595, 842])
  first.drawText('Searchable heading', { x: 60, y: 780, size: 24, font: helvetica })
  first.drawText('Embedded font: Привет Ω', { x: 60, y: 740, size: 18, font: unicode })
  // 1600 px across 4 inches: 400 DPI.
  first.drawImage(jpeg, { x: 60, y: 450, width: 288, height: 216 })
  first.drawRectangle({ x: 60, y: 380, width: 200, height: 40, borderColor: rgb(1, 0, 0), borderWidth: 2 })
  first.drawSvgPath('M 0 0 C 50 -80 150 80 200 0', { x: 60, y: 340, borderColor: rgb(0, 0, 1) })
  first.node.addAnnot(
    doc.context.register(
      doc.context.obj({
        Type: 'Annot', Subtype: 'Link', Rect: [60, 780, 280, 805], Border: [0, 0, 0],
        A: { S: 'URI', URI: PDFString.of('https://example.com/') },
      }),
    ),
  )

  const scan = doc.addPage([612, 792])
  scan.drawImage(await doc.embedJpg(await encodeJpeg(photo(2550, 3300, 1), 92)), {
    x: 0, y: 0, width: 612, height: 792,
  })

  const third = doc.addPage([400, 600])
  third.drawText('Last page', { x: 40, y: 550, font: helvetica, size: 18 })
  third.drawImage(jpeg, { x: 40, y: 100, width: 144, height: 108 })
  doc.setTitle('Mixed sample')
  return new Uint8Array(await doc.save({ useObjectStreams: false }))
}

async function read(bytes: Uint8Array) {
  const pdf = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const pages = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    pages.push({
      view: page.view,
      text: (await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join(' '),
      annotations: (await page.getAnnotations()).map((a) => ({ subtype: a.subtype, url: a.url })),
    })
  }
  return { title: ((await pdf.getMetadata()).info as { Title?: string }).Title, pages }
}

async function images(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.context.enumerateIndirectObjects().flatMap(([, object]) => {
    if (!(object instanceof PDFRawStream) || object.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) {
      return []
    }
    const number = (key: string) => object.dict.lookup(PDFName.of(key), PDFNumber).asNumber()
    return [{ width: number('Width'), height: number('Height'), stream: object }]
  })
}

const widths = async (bytes: Uint8Array) => (await images(bytes)).map((i) => i.width).sort((a, b) => a - b)

describe('compression engine', () => {
  it('downsamples per level and keeps text, fonts, vectors, links and page sizes', async () => {
    const source = await mixedPdf()
    const untouched = source.slice()
    const before = await read(source)
    const results = {} as Record<CompressionLevel, Awaited<ReturnType<typeof compressPdf>>>

    for (const level of ['low', 'medium', 'high'] as const) {
      results[level] = await compressPdf(source, level)
      expect(await read(results[level].bytes)).toEqual(before)
    }
    expect(source).toEqual(untouched)
    expect(before.pages[0].annotations).toEqual([{ subtype: 'Link', url: 'https://example.com/' }])

    // The photo is 400 DPI at its largest use; the scan is 300 DPI.
    expect(await widths(results.low.bytes)).toEqual([1200, 2550])
    expect(await widths(results.medium.bytes)).toEqual([600, 1275])
    expect(await widths(results.high.bytes)).toEqual([440, 935])
    const [low, medium, high] = [results.low, results.medium, results.high].map((r) => r.bytes.length)
    expect(low).toBeLessThan(source.length)
    expect(medium).toBeLessThan(low)
    expect(high).toBeLessThan(medium)
    expect(results.high.report).toMatchObject({ images: 2, optimisedImages: 2, downsampledImages: 2 })
  }, 120_000)

  it('keeps every annotation and typed text from an edited document', async () => {
    const annotations: Annotation[] = [
      { id: 'ink', type: 'stroke', kind: 'pencil', points: [10, 20, 110, 20], color: '#0000ff', width: 4, opacity: 1 },
      { id: 'mark', type: 'markup', style: 'highlight', rects: [{ x: 50, y: 30, width: 100, height: 24 }], color: '#ffff00', rotation: 0, text: 'x', opacity: 0.4 },
      { id: 'note', type: 'note', x: 200, y: 400, width: 120, height: 60, rotation: 0, text: 'Sticky', color: '#fef08a', fontSize: 12, opacity: 1 },
      { id: 'comment', type: 'comment', x: 300, y: 100, rotation: 0, text: 'Check', color: '#f59e0b', opacity: 1 },
      text('typed', 'Typed in the editor'),
    ]
    const page = { ...createBlankPage(), id: 'p', source: 0, box: { x: 0, y: 0, width: 595, height: 842 } }
    const { bytes: edited } = await exportPdf({
      sourceBytes: await mixedPdf(),
      pages: [page],
      annotations: { p: annotations },
      loadFont: async () => new Uint8Array(readFileSync('node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf')),
    })
    const { bytes } = await compressPdf(edited, 'high')
    const after = await read(bytes)
    expect(after).toEqual(await read(edited))
    expect(after.pages[0].text).toContain('Typed in the editor')
    expect(after.pages[0].annotations.map((a) => a.subtype).sort()).toEqual(
      ['FreeText', 'Highlight', 'Ink', 'Link', 'Text'],
    )
  }, 60_000)

  it('keeps transparency and line art lossless, and converts photos only above Low', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([400, 400])
    // Lossless photo with a soft mask, built the way PNG images are stored.
    const rgbData = photo(800, 800)
    const alpha = photo(800, 800, 1)
    const mask = doc.context.register(
      doc.context.flateStream(alpha.data, {
        Type: 'XObject', Subtype: 'Image', Width: 800, Height: 800, ColorSpace: 'DeviceGray', BitsPerComponent: 8,
      }),
    )
    const lineArt = new Uint8Array(800 * 800 * 3).fill(255)
    for (let y = 0; y < 800; y += 40) lineArt.fill(0, y * 2400, y * 2400 + 2400 * 3)
    for (const [name, data, extra] of [
      ['Photo', rgbData.data, { SMask: mask }],
      ['Art', lineArt, {}],
    ] as const) {
      const image = doc.context.register(
        doc.context.flateStream(data, {
          Type: 'XObject', Subtype: 'Image', Width: 800, Height: 800, ColorSpace: 'DeviceRGB',
          BitsPerComponent: 8, ...extra,
        }),
      )
      page.node.setXObject(PDFName.of(name), image)
    }
    page.node.addContentStream(
      doc.context.register(
        doc.context.stream('q 144 0 0 144 0 0 cm /Photo Do Q q 144 0 0 144 200 200 cm /Art Do Q'),
      ),
    )
    const source = new Uint8Array(await doc.save())

    const filters = async (level: CompressionLevel) =>
      (await images((await compressPdf(source, level)).bytes)).map((image) => ({
        width: image.width,
        filter: String(image.stream.dict.lookup(PDFName.of('Filter'))),
        masked: image.stream.dict.lookup(PDFName.of('SMask')) instanceof PDFRawStream,
      }))

    // 800 px over 2 inches is 400 DPI.
    expect(await filters('low')).toEqual(
      expect.arrayContaining([{ width: 600, filter: '/FlateDecode', masked: true }]),
    )
    const medium = await filters('medium')
    expect(medium).toContainEqual({ width: 300, filter: '/DCTDecode', masked: true }) // photo
    expect(medium).toContainEqual({ width: 300, filter: '/FlateDecode', masked: false }) // mask
    expect(medium.filter((image) => image.filter === '/DCTDecode')).toHaveLength(1)
  }, 60_000)

  it('does not downsample an image drawn in a way it cannot measure', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([400, 400])
    const jpeg = await doc.embedJpg(await encodeJpeg(photo(1200, 1200), 95))
    page.drawImage(jpeg, { x: 0, y: 0, width: 36, height: 36 })
    // The same image also fills a tiling pattern, whose scale is not analysed.
    const pattern = doc.context.register(
      doc.context.stream('/Im Do', {
        PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 400, 400], XStep: 400, YStep: 400,
        Resources: { XObject: { Im: jpeg.ref } },
      }),
    )
    const resources = page.node.Resources()!
    resources.set(PDFName.of('Pattern'), doc.context.obj({ P: pattern }))
    const { bytes, report } = await compressPdf(new Uint8Array(await doc.save()), 'high')
    expect(await widths(bytes)).toEqual([1200])
    expect(report.downsampledImages).toBe(0)
  }, 60_000)

  it('merges duplicate images and removes unused objects', async () => {
    const jpeg = await encodeJpeg(photo(300, 300), 80)
    const doc = await PDFDocument.create()
    for (let i = 0; i < 3; i++) {
      doc.addPage([300, 300]).drawImage(await doc.embedJpg(jpeg), { x: 0, y: 0, width: 300, height: 300 })
    }
    doc.context.register(doc.context.flateStream(photo(200, 200).data, {}))
    const source = new Uint8Array(await doc.save())
    const { bytes, report } = await compressPdf(source, 'low')
    expect(report.duplicatesRemoved).toBe(2)
    expect(await widths(bytes)).toEqual([300])
    expect(bytes.length).toBeLessThan(source.length / 2)
  })

  it('reports signatures', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const signature = doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 1, 2, 3] }))
    doc.catalog.set(PDFName.of('Perms'), doc.context.obj({ DocMDP: signature }))
    expect((await compressPdf(new Uint8Array(await doc.save()), 'medium')).report.signed).toBe(true)
  })

  it('rejects damaged and encrypted files with a clear message', async () => {
    await expect(compressPdf(new TextEncoder().encode('%PDF-1.7\n garbage'), 'medium')).rejects.toThrow(
      /damaged/,
    )
    await expect(compressPdf(new Uint8Array(encryptedPdf('secret')), 'medium')).rejects.toThrow(/encrypted/)
  })
})

describe('compression helpers', () => {
  it('calculates savings without inventing numbers for invalid sizes', () => {
    expect(compareSizes(12_000, 4_800)).toEqual({ saved: 7_200, percent: 60, reduced: true })
    expect(compareSizes(100, 125)).toEqual({ saved: -25, percent: -25, reduced: false })
    expect(compareSizes(100, 100)?.reduced).toBe(false)
    for (const [a, b] of [[0, 10], [10, 0], [Number.NaN, 1], [10, -1]]) expect(compareSizes(a, b)).toBeNull()
  })

  it('averages pixels when downscaling', () => {
    const source: Raster = { data: new Uint8Array([0, 100, 200, 100]), width: 2, height: 2, channels: 1 }
    expect(Array.from(downscale(source, 1, 1).data)).toEqual([100])
  })

  it('reads back its own predictor output', async () => {
    const image = photo(31, 17)
    const doc = await PDFDocument.create()
    const stream = doc.context.flateStream(predictPng(image.data, 93, 3), {
      DecodeParms: { Predictor: 15, Colors: 3, Columns: 31 },
    })
    expect(decodeStream(stream)).toEqual(image.data)
  })

  it('ignores EXIF orientation, as PDF viewers do', async () => {
    const jpeg = await encodeJpeg(photo(64, 32), 80)
    // APP1 segment declaring "rotate 90 degrees".
    const exif = [
      0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3,
      0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
    ]
    const rotated = new Uint8Array([...jpeg.subarray(0, 2), ...exif, ...jpeg.subarray(2)])
    expect(await decodeJpeg(rotated, 3)).toMatchObject({ width: 64, height: 32 })
  })
})
