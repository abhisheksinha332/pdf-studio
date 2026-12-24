/**
 * Draws annotations into a PDF. Every annotation becomes a form XObject in PDF user
 * space, used either as the appearance stream of a real PDF annotation (editable in
 * other viewers) or painted onto the page content (flattened).
 */
import fontkit from '@pdf-lib/fontkit'
import {
  appendBezierCurve,
  beginText,
  clip,
  closePath,
  concatTransformationMatrix,
  drawObject,
  endPath,
  endText,
  fill,
  fillAndStroke,
  LineCapStyle,
  LineJoinStyle,
  lineTo,
  moveTo,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setFillingRgbColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  setTextMatrix,
  showText,
  stroke,
  type PDFFont,
  type PDFImage,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib'
import type {
  Annotation,
  EditorPage,
  FontFamily,
  NoteAnnotation,
  Rect,
  TextAlign,
  TextAnnotation,
} from '../../types'
import { localToPdfMatrix, pageToPdf } from '../../utils/coordinates'
import { boundsOfPoints, markupLine } from '../../utils/geometry'
import { annotationBounds, COMMENT_SIZE } from '../annotations/annotations'
import {
  alignedOffset,
  baselineOffset,
  LINE_HEIGHT,
  textBoxHeight,
  TEXT_PADDING,
  wrapText,
} from '../text/layout'
import { arrangePages } from './arrangePages'

export type FontLoader = (
  family: FontFamily,
  bold: boolean,
  italic: boolean,
) => Promise<Uint8Array>

export interface ExportInput {
  /** The original PDF, or null for documents created from blank pages. */
  sourceBytes: Uint8Array | null
  pages: EditorPage[]
  annotations: Record<string, Annotation[]>
  loadFont: FontLoader
  /** Export only these pages (in document order). */
  pageIds?: readonly string[]
}

export interface ExportResult {
  bytes: Uint8Array
  warnings: string[]
}

type Rgb = [number, number, number]

export function hexToRgb(hex: string): Rgb {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? [...value].map((c) => c + c).join('') : value
  const number = Number.parseInt(full.slice(0, 6), 16)
  if (Number.isNaN(number)) return [0, 0, 0]
  return [((number >> 16) & 255) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255]
}

interface Form {
  ops: PDFOperator[]
  fonts: Record<string, PDFRef>
  images: Record<string, PDFRef>
}

interface Assets {
  font: (
    family: FontFamily,
    bold: boolean,
    italic: boolean,
  ) => Promise<{ font: PDFFont; glyphs: Set<number> }>
  image: (src: string) => Promise<PDFImage>
  missing: Set<string>
}

function createAssets(doc: PDFDocument, loadFont: FontLoader): Assets {
  const fonts = new Map<string, Promise<{ font: PDFFont; glyphs: Set<number> }>>()
  const images = new Map<string, Promise<PDFImage>>()
  return {
    missing: new Set(),
    font(family, bold, italic) {
      const key = `${family}-${bold}-${italic}`
      let pending = fonts.get(key)
      if (!pending) {
        pending = loadFont(family, bold, italic)
          .then((bytes) => doc.embedFont(bytes, { subset: true }))
          .then((font) => ({ font, glyphs: new Set(font.getCharacterSet()) }))
        fonts.set(key, pending)
      }
      return pending
    },
    image(src) {
      let pending = images.get(src)
      if (!pending) {
        const bytes = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), (c) =>
          c.charCodeAt(0),
        )
        pending = src.startsWith('data:image/png') ? doc.embedPng(bytes) : doc.embedJpg(bytes)
        images.set(src, pending)
      }
      return pending
    },
  }
}

const strokeColor = (hex: string) => setStrokingRgbColor(...hexToRgb(hex))
const fillColor = (hex: string) => setFillingRgbColor(...hexToRgb(hex))

function polyline(points: number[], box: Rect): PDFOperator[] {
  const ops: PDFOperator[] = []
  for (let i = 0; i + 1 < points.length; i += 2) {
    const p = pageToPdf({ x: points[i], y: points[i + 1] }, box)
    ops.push(i === 0 ? moveTo(p.x, p.y) : lineTo(p.x, p.y))
  }
  // A zero-length segment with round caps paints a dot.
  if (points.length === 2) {
    const p = pageToPdf({ x: points[0], y: points[1] }, box)
    ops.push(lineTo(p.x, p.y))
  }
  return ops
}

const roundPen = (width: number) => [
  setLineWidth(width),
  setLineCap(LineCapStyle.Round),
  setLineJoin(LineJoinStyle.Round),
]

export function arrowHead(points: number[], width: number): number[] {
  const [x1, y1, x2, y2] = points
  const size = Math.max(8, width * 4)
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const backX = x2 - size * Math.cos(angle)
  const backY = y2 - size * Math.sin(angle)
  const dx = (size / 2) * Math.sin(angle)
  const dy = -(size / 2) * Math.cos(angle)
  return [x2, y2, backX + dx, backY + dy, backX - dx, backY - dy]
}

function ellipsePath(width: number, height: number): PDFOperator[] {
  const rx = width / 2
  const ry = height / 2
  const k = 0.5522847498
  return [
    moveTo(width, ry),
    appendBezierCurve(width, ry + ry * k, rx + rx * k, height, rx, height),
    appendBezierCurve(rx - rx * k, height, 0, ry + ry * k, 0, ry),
    appendBezierCurve(0, ry - ry * k, rx - rx * k, 0, rx, 0),
    appendBezierCurve(rx + rx * k, 0, width, ry - ry * k, width, ry),
    closePath(),
  ]
}

/** Lays out the text and returns the height it needs. */
async function textBlock(
  form: Form,
  assets: Assets,
  options: {
    text: string
    width: number
    fontSize: number
    family: FontFamily
    bold: boolean
    italic: boolean
    underline: boolean
    align: TextAlign
    color: string
  },
): Promise<number> {
  const { font, glyphs } = await assets.font(options.family, options.bold, options.italic)
  const safe = [...options.text]
    .map((char) => {
      if (char === '\n' || char === '\r' || char === '\t') return char
      if (glyphs.has(char.codePointAt(0)!)) return char
      assets.missing.add(char)
      return '?'
    })
    .join('')
  const measure = (text: string) => font.widthOfTextAtSize(text, options.fontSize)
  const lines = wrapText(safe, options.width - TEXT_PADDING * 2, measure)
  const name = `F${Object.keys(form.fonts).length}`
  form.fonts[name] = font.ref

  lines.forEach((line, i) => {
    if (!line) return
    const lineWidth = measure(line)
    const x = alignedOffset(lineWidth, options.width, options.align)
    const y =
      TEXT_PADDING + i * options.fontSize * LINE_HEIGHT + baselineOffset(options.fontSize)
    form.ops.push(
      beginText(),
      fillColor(options.color),
      setFontAndSize(name, options.fontSize),
      // The surrounding matrix has y pointing down, so glyphs are flipped back.
      setTextMatrix(1, 0, 0, -1, x, y),
      showText(font.encodeText(line)),
      endText(),
    )
    if (options.underline) {
      const under = y + options.fontSize * 0.12
      form.ops.push(
        strokeColor(options.color),
        setLineWidth(Math.max(0.5, options.fontSize / 16)),
        moveTo(x, under),
        lineTo(x + lineWidth, under),
        stroke(),
      )
    }
  })
  return textBoxHeight(lines.length, options.fontSize)
}

/** A text box or note is never clipped to a stored height smaller than its text. */
async function fitted<T extends TextAnnotation | NoteAnnotation>(
  annotation: T,
  assets: Assets,
): Promise<T> {
  const isText = annotation.type === 'text'
  const needed = await textBlock({ ops: [], fonts: {}, images: {} }, assets, {
    ...textOptions(annotation),
    underline: isText && annotation.underline,
  })
  return needed > annotation.height ? { ...annotation, height: needed } : annotation
}

function textOptions(annotation: TextAnnotation | NoteAnnotation) {
  const isText = annotation.type === 'text'
  return {
    text: annotation.text,
    width: annotation.width,
    fontSize: annotation.fontSize,
    family: isText ? annotation.fontFamily : ('sans' as const),
    bold: isText && annotation.bold,
    italic: isText && annotation.italic,
    underline: isText && annotation.underline,
    align: isText ? annotation.align : ('left' as const),
    color: isText ? annotation.color : '#111827',
  }
}

async function draw(annotation: Annotation, box: Rect, assets: Assets): Promise<Form> {
  const form: Form = { ops: [], fonts: {}, images: {} }
  const { ops } = form
  switch (annotation.type) {
    case 'stroke':
      ops.push(
        strokeColor(annotation.color),
        ...roundPen(annotation.width),
        ...polyline(annotation.points, box),
        stroke(),
      )
      break
    case 'line': {
      ops.push(
        strokeColor(annotation.color),
        ...roundPen(annotation.width),
        ...polyline(annotation.points, box),
        stroke(),
      )
      if (annotation.arrow) {
        ops.push(
          fillColor(annotation.color),
          ...polyline(arrowHead(annotation.points, annotation.width), box),
          closePath(),
          fillAndStroke(),
        )
      }
      break
    }
    case 'shape': {
      const { x, y, width, height, rotation } = annotation
      ops.push(
        concatTransformationMatrix(...localToPdfMatrix(x, y, rotation, box)),
        strokeColor(annotation.stroke),
        setLineWidth(annotation.strokeWidth),
        ...(annotation.fill ? [fillColor(annotation.fill)] : []),
        ...(annotation.shape === 'rectangle'
          ? [rectangle(0, 0, width, height)]
          : ellipsePath(width, height)),
        annotation.fill ? fillAndStroke() : stroke(),
      )
      break
    }
    case 'text': {
      const { x, y, width, height, rotation } = annotation
      ops.push(concatTransformationMatrix(...localToPdfMatrix(x, y, rotation, box)))
      if (annotation.background) {
        ops.push(fillColor(annotation.background), rectangle(0, 0, width, height), fill())
      }
      await textBlock(form, assets, textOptions(annotation))
      break
    }
    case 'image': {
      const { x, y, width, height, rotation, src } = annotation
      const image = await assets.image(src)
      form.images.Im0 = image.ref
      ops.push(
        concatTransformationMatrix(...localToPdfMatrix(x, y, rotation, box)),
        concatTransformationMatrix(width, 0, 0, -height, 0, height),
        drawObject('Im0'),
      )
      break
    }
    case 'note': {
      const { x, y, width, height, rotation, color } = annotation
      ops.push(
        concatTransformationMatrix(...localToPdfMatrix(x, y, rotation, box)),
        fillColor(color),
        strokeColor('#a16207'),
        setLineWidth(0.75),
        rectangle(0, 0, width, height),
        fillAndStroke(),
        rectangle(0, 0, width, height),
        clip(),
        endPath(),
      )
      await textBlock(form, assets, textOptions(annotation))
      break
    }
    case 'comment': {
      const { x, y, rotation, color } = annotation
      const s = COMMENT_SIZE
      ops.push(
        concatTransformationMatrix(...localToPdfMatrix(x, y, rotation, box)),
        fillColor(color),
        strokeColor('#1f2937'),
        setLineWidth(1),
        rectangle(1, 1, s - 2, s - 2),
        fillAndStroke(),
        ...[0.32, 0.5, 0.68].flatMap((t) => [moveTo(5, s * t), lineTo(s - 5, s * t), stroke()]),
      )
      break
    }
    case 'markup': {
      if (annotation.style === 'highlight') {
        ops.push(fillColor(annotation.color))
        for (const rect of annotation.rects) {
          const corner = pageToPdf({ x: rect.x, y: rect.y + rect.height }, box)
          ops.push(rectangle(corner.x, corner.y, rect.width, rect.height))
        }
        ops.push(fill())
      } else {
        ops.push(strokeColor(annotation.color))
        for (const rect of annotation.rects) {
          ops.push(
            setLineWidth(Math.max(1, Math.min(rect.width, rect.height) * 0.07)),
            ...polyline(markupLine(rect, annotation.rotation, annotation.style), box),
            stroke(),
          )
        }
      }
      break
    }
  }
  return form
}

function pdfBounds(annotation: Annotation, box: Rect): number[] {
  const bounds =
    annotation.type === 'line' && annotation.arrow
      ? boundsOfPoints([...annotation.points, ...arrowHead(annotation.points, annotation.width)])
      : annotationBounds(annotation)
  const pad =
    annotation.type === 'stroke' || annotation.type === 'line'
      ? annotation.width
      : annotation.type === 'shape'
        ? annotation.strokeWidth
        : 2
  const low = pageToPdf({ x: bounds.x - pad, y: bounds.y + bounds.height + pad }, box)
  const high = pageToPdf({ x: bounds.x + bounds.width + pad, y: bounds.y - pad }, box)
  return [low.x, low.y, high.x, high.y]
}

function registerForm(
  doc: PDFDocument,
  annotation: Annotation,
  form: Form,
  bounds: number[],
): PDFRef {
  const multiply =
    (annotation.type === 'stroke' && annotation.kind === 'highlighter') ||
    (annotation.type === 'markup' && annotation.style === 'highlight')
  const state = doc.context.obj({
    Type: 'ExtGState',
    ca: annotation.opacity,
    CA: annotation.opacity,
    BM: multiply ? 'Multiply' : 'Normal',
  })
  const stream = doc.context.formXObject(
    [pushGraphicsState(), setGraphicsState('GS0'), ...form.ops, popGraphicsState()],
    {
      BBox: doc.context.obj(bounds),
      Resources: doc.context.obj({
        ExtGState: { GS0: state },
        Font: form.fonts,
        XObject: form.images,
      }),
    },
  )
  return doc.context.register(stream)
}

/** Corners of each marked rectangle: top-left, top-right, bottom-left, bottom-right. */
function quadPoints(rects: Rect[], rotation: number, box: Rect): number[] {
  const turn = ((Math.round(rotation / 90) % 4) + 4) % 4
  return rects.flatMap((r) => {
    const corners = [
      { x: r.x, y: r.y },
      { x: r.x + r.width, y: r.y },
      { x: r.x + r.width, y: r.y + r.height },
      { x: r.x, y: r.y + r.height },
    ]
    return [0, 1, 3, 2].flatMap((i) => {
      const p = pageToPdf(corners[(i + turn) % 4], box)
      return [p.x, p.y]
    })
  })
}

/** Subtype-specific dictionary entries, or null if the annotation must be flattened. */
function annotationEntries(annotation: Annotation, box: Rect) {
  const flatPdf = (points: number[]) =>
    points.flatMap((value, i) =>
      i % 2 ? [] : Object.values(pageToPdf({ x: value, y: points[i + 1] }, box)),
    )
  const upright = 'rotation' in annotation && Math.abs(annotation.rotation % 90) < 0.01
  switch (annotation.type) {
    case 'stroke':
      return {
        Subtype: 'Ink',
        C: hexToRgb(annotation.color),
        InkList: [flatPdf(annotation.points)],
        BS: { W: annotation.width },
      }
    case 'line':
      return {
        Subtype: 'Line',
        C: hexToRgb(annotation.color),
        IC: hexToRgb(annotation.color),
        L: flatPdf(annotation.points),
        LE: ['None', annotation.arrow ? 'ClosedArrow' : 'None'],
        BS: { W: annotation.width },
      }
    case 'shape':
      if (!upright) return null
      return {
        Subtype: annotation.shape === 'rectangle' ? 'Square' : 'Circle',
        C: hexToRgb(annotation.stroke),
        ...(annotation.fill ? { IC: hexToRgb(annotation.fill) } : {}),
        BS: { W: annotation.strokeWidth },
      }
    case 'markup':
      return {
        Subtype: { highlight: 'Highlight', underline: 'Underline', strikethrough: 'StrikeOut' }[
          annotation.style
        ],
        C: hexToRgb(annotation.color),
        QuadPoints: quadPoints(annotation.rects, annotation.rotation, box),
        Contents: PDFHexString.fromText(annotation.text),
      }
    case 'comment':
      return {
        Subtype: 'Text',
        C: hexToRgb(annotation.color),
        Name: 'Comment',
        Contents: PDFHexString.fromText(annotation.text),
      }
    case 'note':
      if (!upright) return null
      return {
        Subtype: 'FreeText',
        C: hexToRgb(annotation.color),
        DA: PDFString.of(`0.07 0.09 0.15 rg /Helv ${annotation.fontSize} Tf`),
        Contents: PDFHexString.fromText(annotation.text),
      }
    default:
      return null
  }
}

async function drawOnPage(
  doc: PDFDocument,
  page: PDFPage,
  box: Rect,
  annotations: Annotation[],
  assets: Assets,
) {
  for (const stored of annotations) {
    const annotation =
      stored.type === 'text' || stored.type === 'note' ? await fitted(stored, assets) : stored
    const bounds = pdfBounds(annotation, box)
    const form = await draw(annotation, box, assets)
    const ref = registerForm(doc, annotation, form, bounds)
    const entries = annotationEntries(annotation, box)
    if (!entries) {
      const name = page.node.newXObject('PdfStudio', ref)
      page.pushOperators(pushGraphicsState(), drawObject(name), popGraphicsState())
      continue
    }
    const dict = doc.context.obj({
      Type: 'Annot',
      Rect: bounds,
      F: 4, // print
      CA: annotation.opacity,
      AP: { N: ref },
      P: page.ref,
      ...entries,
    })
    dict.set(PDFName.of('NM'), PDFString.of(annotation.id))
    dict.set(PDFName.of('T'), PDFString.of('PDF Studio'))
    page.node.addAnnot(doc.context.register(dict))
  }
}

export async function exportPdf(input: ExportInput): Promise<ExportResult> {
  const wanted = input.pageIds && new Set(input.pageIds)
  const pages = wanted ? input.pages.filter((page) => wanted.has(page.id)) : input.pages
  if (!pages.length) throw new Error('Select at least one page to export.')

  const doc = input.sourceBytes
    ? await PDFDocument.load(input.sourceBytes, { updateMetadata: false })
    : await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const assets = createAssets(doc, input.loadFont)
  const arranged = arrangePages(doc, pages)

  for (const [i, page] of arranged.entries()) {
    const annotations = input.annotations[pages[i].id]
    if (annotations?.length) await drawOnPage(doc, page, pages[i].box, annotations, assets)
  }

  const bytes = await doc.save({ updateFieldAppearances: false, addDefaultPage: false })
  const warnings = assets.missing.size
    ? [
        `The bundled fonts have no glyph for ${[...assets.missing].slice(0, 10).join(' ')}; these characters were written as "?".`,
      ]
    : []
  return { bytes, warnings }
}
