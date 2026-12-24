// @vitest-environment node
// Integration: export with pdf-lib, then reopen the result with PDF.js.
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { PDFArray, PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib'
import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { exportPdf, type FontLoader } from '../src/features/export/exportPdf'
import { createBlankPage } from '../src/features/pdf/pageOps'
import type { Annotation, EditorPage } from '../src/types'

const loadFont: FontLoader = async () =>
  new Uint8Array(readFileSync('node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf'))

// 1x1 opaque PNG.
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='

async function samplePdf(labels: string[]) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const label of labels) {
    doc.addPage([400, 600]).drawText(label, { x: 50, y: 550, font, size: 20 })
  }
  doc.setTitle('Kept title')
  return new Uint8Array(await doc.save())
}

const sourcePage = (source: number): EditorPage => ({
  ...createBlankPage(),
  id: `p${source}`,
  source,
  box: { x: 0, y: 0, width: 400, height: 600 },
})

const annotations: Annotation[] = [
  { id: 'ink', type: 'stroke', kind: 'pencil', points: [10, 20, 110, 20], color: '#0000ff', width: 4, opacity: 1 },
  { id: 'mark', type: 'markup', style: 'highlight', rects: [{ x: 50, y: 30, width: 100, height: 24 }], color: '#ffff00', rotation: 0, text: 'First', opacity: 0.4 },
  { id: 'arrow', type: 'line', arrow: true, points: [10, 100, 100, 150], color: '#ff0000', width: 2, opacity: 1 },
  { id: 'box', type: 'shape', shape: 'rectangle', x: 20, y: 200, width: 80, height: 40, rotation: 0, stroke: '#000000', fill: null, strokeWidth: 2, opacity: 0.5 },
  { id: 'text', type: 'text', x: 100, y: 300, width: 250, height: 30, rotation: 0, text: 'Grüße Привет Ω', fontFamily: 'sans', fontSize: 18, color: '#111111', bold: false, italic: false, underline: true, align: 'left', background: null, opacity: 1 },
  { id: 'image', type: 'image', role: 'signature', x: 30, y: 400, width: 50, height: 25, rotation: 0, src: PIXEL, opacity: 1 },
  { id: 'note', type: 'note', x: 200, y: 400, width: 120, height: 60, rotation: 0, text: 'Sticky', color: '#fef08a', fontSize: 12, opacity: 1 },
  { id: 'comment', type: 'comment', x: 300, y: 100, rotation: 0, text: 'Please check', color: '#f59e0b', opacity: 1 },
]

async function reopen(bytes: Uint8Array) {
  const pdf = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const pages = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const items = (await page.getTextContent()).items.flatMap((item) =>
      'str' in item ? [item] : [],
    )
    pages.push({
      page,
      items,
      text: items.map((item) => item.str).join(' '),
      annotations: await page.getAnnotations(),
    })
  }
  return { pdf, pages }
}

/** All stream contents, used to prove that removed pages are really gone. */
async function allStreams(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) => {
      if (!(object instanceof PDFRawStream)) return []
      const raw = Buffer.from(object.contents)
      try {
        return [inflateSync(raw).toString('latin1')]
      } catch {
        return [raw.toString('latin1')]
      }
    })
    .join('\n')
}

const hex = (text: string) => Buffer.from(text, 'latin1').toString('hex').toUpperCase()

describe('PDF export', () => {
  it('preserves original content and embeds every annotation type where it was placed', async () => {
    const { bytes, warnings } = await exportPdf({
      sourceBytes: await samplePdf(['First page']),
      pages: [sourcePage(0)],
      annotations: { p0: annotations },
      loadFont,
    })
    expect(warnings).toEqual([])

    const { pdf, pages } = await reopen(bytes)
    expect(((await pdf.getMetadata()).info as { Title?: string }).Title).toBe('Kept title')
    const [result] = pages
    expect(result.text).toContain('First page')
    expect(result.text).toContain('Grüße Привет Ω')

    const typed = result.items.find((item) => item.str.startsWith('Grüße'))!
    expect(typed.transform[4]).toBeCloseTo(104, 0) // x + padding
    expect(typed.transform[5]).toBeGreaterThan(260) // below page-space y 300, in PDF y-up
    expect(typed.transform[5]).toBeLessThan(290)

    expect(result.annotations.map((a) => a.subtype).sort()).toEqual(
      ['FreeText', 'Highlight', 'Ink', 'Line', 'Square', 'Text'].sort(),
    )
    const ink = result.annotations.find((a) => a.subtype === 'Ink')
    expect(Array.from(ink.inkLists[0])).toEqual([10, 580, 110, 580])
    expect(result.annotations.every((a) => a.hasAppearance)).toBe(true)
  })

  it('applies page order, rotation, duplicates and blanks, and purges deleted pages', async () => {
    const source = await samplePdf(['Alpha', 'Secret', 'Gamma'])
    const pages = [
      { ...sourcePage(2), rotation: 90 as const },
      createBlankPage(sourcePage(0)),
      sourcePage(0),
      { ...sourcePage(0), id: 'copy' },
    ]
    const { bytes } = await exportPdf({
      sourceBytes: source,
      pages,
      annotations: { copy: [annotations[0]] },
      loadFont,
    })
    const result = await reopen(bytes)
    expect(result.pages.map((p) => p.text)).toEqual(['Gamma', '', 'Alpha', 'Alpha'])
    expect(result.pages[0].page.rotate).toBe(90)
    expect(result.pages.map((p) => p.annotations.length)).toEqual([0, 0, 0, 1])

    const streams = await allStreams(bytes)
    expect(streams).toContain(hex('Alpha'))
    expect(streams).not.toContain(hex('Secret'))
  })

  it('exports only the selected pages', async () => {
    const { bytes } = await exportPdf({
      sourceBytes: await samplePdf(['Alpha', 'Beta', 'Gamma']),
      pages: [sourcePage(0), sourcePage(1), sourcePage(2)],
      annotations: {},
      loadFont,
      pageIds: ['p1'],
    })
    expect((await reopen(bytes)).pages.map((p) => p.text)).toEqual(['Beta'])
    expect(await allStreams(bytes)).not.toContain(hex('Gamma'))
  })

  it('keeps annotations on the same spot of a rotated page', async () => {
    const page = { ...sourcePage(0), rotation: 270 as const }
    const { bytes } = await exportPdf({
      sourceBytes: await samplePdf(['Turned']),
      pages: [page],
      annotations: { p0: [annotations[0]] },
      loadFont,
    })
    const [result] = (await reopen(bytes)).pages
    const viewport = result.page.getViewport({ scale: 1 })
    const point = [10, 580]
    Util.applyTransform(point, viewport.transform)
    // At 270 degrees, page point (x, y) is displayed at (y, width - x).
    expect(point.map(Math.round)).toEqual([20, 390])
  })

  it('does not clip text whose stored box is too short', async () => {
    const page = createBlankPage()
    const text = annotations[4] as Extract<Annotation, { type: 'text' }>
    const { bytes } = await exportPdf({
      sourceBytes: null,
      pages: [page],
      annotations: { [page.id]: [{ ...text, text: 'one\ntwo\nthree', height: 20 }] },
      loadFont,
    })
    const doc = await PDFDocument.load(bytes)
    const forms = doc.context
      .enumerateIndirectObjects()
      .flatMap(([, object]) =>
        object instanceof PDFRawStream && object.dict.has(PDFName.of('BBox'))
          ? [object.dict.lookup(PDFName.of('BBox'), PDFArray).asRectangle()]
          : [],
      )
    // Three 18pt lines plus padding, with a small margin around them.
    expect(forms[0].height).toBeGreaterThan(70)
  })

  it('creates a document from blank pages and reports unsupported characters', async () => {
    const page = createBlankPage()
    const { bytes, warnings } = await exportPdf({
      sourceBytes: null,
      pages: [page],
      annotations: { [page.id]: [{ ...(annotations[4] as Extract<Annotation, { type: 'text' }>), text: 'ok 漢' }] },
      loadFont,
    })
    expect(warnings[0]).toContain('漢')
    expect((await reopen(bytes)).pages[0].text).toContain('ok ?')
  })
})
