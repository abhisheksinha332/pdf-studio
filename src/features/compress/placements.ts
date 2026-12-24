/**
 * Finds the largest physical size at which each image is drawn, which gives its effective
 * resolution. Images reached through anything that is not analysed are reported as
 * unmeasured and are never downsampled.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib'
import { decodeStream, filterNames } from './streams'

type Matrix = [number, number, number, number, number, number]
type Operation =
  | { op: 'q' }
  | { op: 'Q' }
  | { op: 'cm'; matrix: Matrix }
  | { op: 'Do'; name: string }

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
const MAX_DEPTH = 12

/** Result of applying `m` and then `n`. */
const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
]

const SPACE = new Set([0, 9, 10, 12, 13, 32])
const DELIMITER = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)))
const isRegular = (byte: number) => !SPACE.has(byte) && !DELIMITER.has(byte)

/** Extracts the graphics operators that decide where XObjects are drawn. */
export function parseOperations(data: Uint8Array): Operation[] {
  const operations: Operation[] = []
  let numbers: number[] = []
  let name = ''
  let i = 0
  const word = () => {
    const start = i
    while (i < data.length && isRegular(data[i])) i++
    return String.fromCharCode(...data.subarray(start, Math.min(i, start + 128)))
  }
  while (i < data.length) {
    const byte = data[i]
    if (byte === 37) {
      // Comment
      while (i < data.length && data[i] !== 10 && data[i] !== 13) i++
    } else if (byte === 40) {
      // Literal string
      let depth = 0
      do {
        if (data[i] === 92) i++
        else if (data[i] === 40) depth++
        else if (data[i] === 41) depth--
        i++
      } while (i < data.length && depth > 0)
    } else if (byte === 60 && data[i + 1] !== 60) {
      // Hex string
      while (i < data.length && data[i] !== 62) i++
      i++
    } else if (byte === 47) {
      i++
      name = word().replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    } else if (!isRegular(byte)) {
      i++
    } else {
      const token = word()
      const number = Number(token)
      if (!Number.isNaN(number)) {
        numbers.push(number)
        continue
      }
      if (token === 'q' || token === 'Q') operations.push({ op: token })
      else if (token === 'cm' && numbers.length >= 6) {
        operations.push({ op: 'cm', matrix: numbers.slice(-6) as Matrix })
      } else if (token === 'Do') operations.push({ op: 'Do', name })
      else if (token === 'ID') {
        // Skip the binary data of an inline image up to its "EI".
        while (
          i < data.length &&
          !(SPACE.has(data[i]) && data[i + 1] === 69 && data[i + 2] === 73 && !isRegular(data[i + 3] ?? 32))
        ) i++
        i += 3
      }
      numbers = []
    }
  }
  return operations
}

export interface Placements {
  /** Keyed by image reference; width and height in inches. */
  sizes: Map<PDFRef, { width: number; height: number }>
  unmeasured: Set<PDFRef>
}

const key = (value: string) => PDFName.of(value)

function dictAt(dict: PDFDict | undefined, entry: string): PDFDict | undefined {
  const value = dict?.lookup(key(entry))
  return value instanceof PDFDict ? value : undefined
}

function numbersAt(dict: PDFDict, entry: string): number[] | null {
  const value = dict.lookup(key(entry))
  if (!(value instanceof PDFArray)) return null
  const numbers = value.asArray().map((item) => dict.context.lookup(item))
  return numbers.every((n) => n instanceof PDFNumber) ? numbers.map((n) => (n as PDFNumber).asNumber()) : null
}

export function findPlacements(doc: PDFDocument): Placements {
  const { context } = doc
  const sizes: Placements['sizes'] = new Map()
  const unmeasured: Placements['unmeasured'] = new Set()
  const parsed = new Map<PDFRawStream, Operation[] | null>()
  const tainted = new Set<PDFDict>()
  const inspected = new Set<PDFDict>()
  let userUnit = 1

  const operationsOf = (stream: PDFRawStream) => {
    let operations = parsed.get(stream)
    if (operations === undefined) {
      const data = filterNames(stream.dict).length ? decodeStream(stream) : stream.contents
      operations = data && parseOperations(data)
      parsed.set(stream, operations)
    }
    return operations
  }

  /** Marks every image reachable from these resources as unmeasured. */
  const taint = (resources: PDFDict | undefined) => {
    if (!resources || tainted.has(resources)) return
    tainted.add(resources)
    for (const [, value] of dictAt(resources, 'XObject')?.entries() ?? []) {
      const object = context.lookup(value)
      if (!(object instanceof PDFRawStream)) continue
      if (object.dict.get(key('Subtype')) !== key('Image')) taint(dictAt(object.dict, 'Resources'))
      else if (value instanceof PDFRef) unmeasured.add(value)
    }
  }

  /** Patterns, soft mask groups and Type 3 fonts draw images in ways that are not measured. */
  const taintIndirectUses = (resources: PDFDict) => {
    for (const [, value] of dictAt(resources, 'Pattern')?.entries() ?? []) {
      const pattern = context.lookup(value)
      if (pattern instanceof PDFRawStream) taint(dictAt(pattern.dict, 'Resources'))
    }
    for (const [, value] of dictAt(resources, 'ExtGState')?.entries() ?? []) {
      const state = context.lookup(value)
      const group = dictAt(state instanceof PDFDict ? state : undefined, 'SMask')?.lookup(key('G'))
      if (group instanceof PDFRawStream) taint(dictAt(group.dict, 'Resources'))
    }
    for (const [, value] of dictAt(resources, 'Font')?.entries() ?? []) {
      const font = context.lookup(value)
      if (font instanceof PDFDict) taint(dictAt(font, 'Resources'))
    }
  }

  const draw = (operations: Operation[], resources: PDFDict, start: Matrix, open: Set<PDFObject>) => {
    if (!inspected.has(resources)) {
      inspected.add(resources)
      taintIndirectUses(resources)
    }
    let ctm = start
    const saved: Matrix[] = []
    const xObjects = dictAt(resources, 'XObject')
    for (const operation of operations) {
      if (operation.op === 'q') saved.push(ctm)
      else if (operation.op === 'Q') ctm = saved.pop() ?? ctm
      else if (operation.op === 'cm') ctm = multiply(operation.matrix, ctm)
      else {
        const ref = xObjects?.get(key(operation.name))
        const object = ref && context.lookup(ref)
        if (!(object instanceof PDFRawStream)) continue
        if (object.dict.get(key('Subtype')) !== key('Image')) {
          const matrix = (numbersAt(object.dict, 'Matrix') as Matrix | null) ?? IDENTITY
          drawForm(object, resources, multiply(matrix, ctm), open)
        } else if (ref instanceof PDFRef) {
          const size = sizes.get(ref)
          sizes.set(ref, {
            width: Math.max(size?.width ?? 0, (Math.hypot(ctm[0], ctm[1]) * userUnit) / 72),
            height: Math.max(size?.height ?? 0, (Math.hypot(ctm[2], ctm[3]) * userUnit) / 72),
          })
        }
      }
    }
  }

  const drawForm = (form: PDFRawStream, inherited: PDFDict, ctm: Matrix, open: Set<PDFObject>) => {
    const resources = dictAt(form.dict, 'Resources') ?? inherited
    const operations = operationsOf(form)
    if (!operations || open.size >= MAX_DEPTH || open.has(form)) return taint(resources)
    open.add(form)
    draw(operations, resources, ctm, open)
    open.delete(form)
  }

  /** The viewer scales an appearance's transformed bounding box onto the annotation. */
  const drawAppearance = (stream: PDFRawStream, rect: number[] | null, resources: PDFDict) => {
    const box = numbersAt(stream.dict, 'BBox')
    if (!rect || !box) return taint(dictAt(stream.dict, 'Resources'))
    const matrix = (numbersAt(stream.dict, 'Matrix') as Matrix | null) ?? IDENTITY
    const [x0, y0, x1, y1] = box
    const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [
      matrix[0] * x + matrix[2] * y,
      matrix[1] * x + matrix[3] * y,
    ])
    const span = (axis: number) =>
      Math.max(...corners.map((c) => c[axis])) - Math.min(...corners.map((c) => c[axis])) || 1
    const fit: Matrix = [Math.abs(rect[2] - rect[0]) / span(0), 0, 0, Math.abs(rect[3] - rect[1]) / span(1), 0, 0]
    drawForm(stream, resources, multiply(matrix, fit), new Set())
  }

  for (const page of doc.getPages()) {
    const { node } = page
    const unit = node.lookup(key('UserUnit'))
    userUnit = unit instanceof PDFNumber ? unit.asNumber() : 1
    const resources = node.Resources() ?? context.obj({})
    const contents = node.Contents()
    const parts =
      contents instanceof PDFArray
        ? contents.asArray().map((part) => context.lookup(part))
        : contents
          ? [contents]
          : []
    // A page's content streams form one stream: graphics state carries across them.
    const operations = parts.map((part) => (part instanceof PDFRawStream ? operationsOf(part) : null))
    if (operations.every((list) => list !== null)) draw(operations.flat(), resources, IDENTITY, new Set())
    else taint(resources)

    for (const item of node.Annots()?.asArray() ?? []) {
      const annotation = context.lookup(item)
      if (!(annotation instanceof PDFDict)) continue
      const rect = numbersAt(annotation, 'Rect')
      for (const [, value] of dictAt(annotation, 'AP')?.entries() ?? []) {
        const entry = context.lookup(value)
        const states = entry instanceof PDFDict ? entry.values().map((v) => context.lookup(v)) : [entry]
        for (const state of states) {
          if (state instanceof PDFRawStream) drawAppearance(state, rect, resources)
        }
      }
    }
  }
  return { sizes, unmeasured }
}
