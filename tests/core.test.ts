import { describe, expect, it } from 'vitest'
import {
  addAnnotations,
  applyTransform,
  deleteAnnotations,
  eraseAt,
} from '../src/features/annotations/annotations'
import { emptyHistory, recordChange, redo, undo } from '../src/features/history/history'
import {
  addBlankPage,
  createBlankPage,
  deletePages,
  duplicatePages,
  movePages,
  rotatePages,
} from '../src/features/pdf/pageOps'
import { wrapText } from '../src/features/text/layout'
import type { Annotation, DrawingStroke, EditorDocument, Rotation } from '../src/types'
import {
  displaySize,
  localToPdfMatrix,
  pageToPdf,
  pageToScreen,
  pdfToPage,
  screenToPage,
} from '../src/utils/coordinates'
import { cutPolyline } from '../src/utils/geometry'

const stroke = (id: string, points: number[]): DrawingStroke => ({
  id,
  type: 'stroke',
  kind: 'pencil',
  points,
  color: '#000000',
  width: 2,
  opacity: 1,
})

const document = (pageCount: number): EditorDocument => ({
  pages: Array.from({ length: pageCount }, (_, i) => ({
    ...createBlankPage(),
    id: `p${i}`,
    source: i,
  })),
  annotations: {},
})

describe('coordinate conversion', () => {
  const rotations: Rotation[] = [0, 90, 180, 270]

  it.each(rotations)('round-trips screen and page points at %i degrees', (rotation) => {
    const geometry = { width: 600, height: 800, rotation, scale: 1.75 }
    const point = { x: 123, y: 456 }
    const screen = pageToScreen(point, geometry)
    const size = displaySize(geometry)
    expect(screen.x).toBeGreaterThanOrEqual(0)
    expect(screen.x).toBeLessThanOrEqual(size.width)
    expect(screen.y).toBeLessThanOrEqual(size.height)
    const back = screenToPage(screen, geometry)
    expect(back.x).toBeCloseTo(point.x)
    expect(back.y).toBeCloseTo(point.y)
  })

  it('puts the page top-left at the top-right of the screen after a quarter turn', () => {
    const geometry = { width: 600, height: 800, rotation: 90 as const, scale: 1 }
    expect(pageToScreen({ x: 0, y: 0 }, geometry)).toEqual({ x: 800, y: 0 })
  })

  it('flips the y axis for PDF space and respects an offset page box', () => {
    const box = { x: 10, y: 20, width: 600, height: 800 }
    expect(pageToPdf({ x: 0, y: 0 }, box)).toEqual({ x: 10, y: 820 })
    expect(pdfToPage({ x: 10, y: 820 }, box)).toEqual({ x: 0, y: 0 })
  })

  it('builds a PDF matrix that agrees with point conversion for rotated objects', () => {
    const box = { x: 5, y: 7, width: 600, height: 800 }
    const [a, b, c, d, e, f] = localToPdfMatrix(100, 200, 90, box)
    // Local (10, 0) rotated 90 degrees clockwise points down the page.
    expect({ x: a * 10 + c * 0 + e, y: b * 10 + d * 0 + f }).toEqual(
      pageToPdf({ x: 100, y: 210 }, box),
    )
  })
})

describe('eraser', () => {
  it('cuts only the touched part of a stroke', () => {
    const pieces = cutPolyline([0, 0, 100, 0], { x: 50, y: 0 }, 10)
    expect(pieces).toEqual([
      [0, 0, 40, 0],
      [60, 0, 100, 0],
    ])
    expect(cutPolyline([0, 0, 100, 0], { x: 50, y: 30 }, 10)).toBeNull()
    expect(cutPolyline([0, 0, 5, 0], { x: 2, y: 0 }, 10)).toEqual([])
  })

  it('splits strokes in partial mode and removes them in whole mode', () => {
    const list = [stroke('a', [0, 0, 100, 0])]
    const partial = eraseAt(list, { x: 50, y: 0 }, 5, true)
    expect(partial).toHaveLength(2)
    expect(partial[0].id).toBe('a')
    expect(partial[1].id).not.toBe('a')
    expect(eraseAt(list, { x: 50, y: 0 }, 5, false)).toEqual([])
    expect(eraseAt(list, { x: 50, y: 40 }, 5, true)).toBe(list)
  })

  it('leaves the inside of an unfilled rectangle alone', () => {
    const box: Annotation = {
      id: 'r',
      type: 'shape',
      shape: 'rectangle',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      stroke: '#000000',
      fill: null,
      strokeWidth: 2,
      opacity: 1,
    }
    expect(eraseAt([box], { x: 50, y: 50 }, 5, true)).toHaveLength(1)
    expect(eraseAt([box], { x: 0, y: 50 }, 5, true)).toHaveLength(0)
  })
})

describe('annotations', () => {
  it('adds and deletes without touching other pages', () => {
    let doc = addAnnotations(document(2), 'p0', [stroke('a', [0, 0, 1, 1])])
    const firstPage = doc.annotations.p0
    doc = addAnnotations(doc, 'p1', [stroke('b', [0, 0, 1, 1])])
    expect(doc.annotations.p0).toBe(firstPage)
    const removed = deleteAnnotations(doc, ['b'])
    expect(removed.annotations.p1).toEqual([])
    expect(removed.annotations.p0).toBe(firstPage)
    expect(deleteAnnotations(doc, ['missing'])).toBe(doc)
  })

  it('bakes move and scale gestures into stroke points', () => {
    const moved = applyTransform(stroke('a', [10, 10, 20, 10]), {
      x: 5,
      y: 1,
      rotation: 0,
      scaleX: 2,
      scaleY: 1,
    }) as DrawingStroke
    expect(moved.points).toEqual([25, 11, 45, 11])
  })
})

describe('history', () => {
  const states = [document(1), document(2), document(3)]

  it('undoes and redoes in order, and a new change drops the redo branch', () => {
    let history = recordChange(emptyHistory, states[0], 'one')
    history = recordChange(history, states[1], 'two')
    const back = undo(history, states[2])!
    expect(back.doc).toBe(states[1])
    const forward = redo(back.history, back.doc)!
    expect(forward.doc).toBe(states[2])
    expect(recordChange(back.history, back.doc, 'three').future).toHaveLength(0)
  })

  it('merges rapid changes that share a key, so a slider drag is one step', () => {
    let history = recordChange(emptyHistory, states[0], 'width', 'w', 1000)
    history = recordChange(history, states[1], 'width', 'w', 1500)
    expect(history.past).toHaveLength(1)
    expect(undo(history, states[2])!.doc).toBe(states[0])
    expect(recordChange(history, states[1], 'width', 'w', 9000).past).toHaveLength(2)
  })
})

describe('page operations', () => {
  const ids = (doc: EditorDocument) => doc.pages.map((p) => p.id)

  it('adds, moves and rotates pages', () => {
    const added = addBlankPage(document(2), 'p0')
    expect(ids(added.doc)).toEqual(['p0', added.pageId, 'p1'])
    expect(added.doc.pages[1].source).toBeNull()
    expect(ids(movePages(document(3), ['p2'], 0))).toEqual(['p2', 'p0', 'p1'])
    expect(ids(movePages(document(3), ['p0'], 3))).toEqual(['p1', 'p2', 'p0'])
    expect(rotatePages(document(1), ['p0'], -90).pages[0].rotation).toBe(270)
  })

  it('duplicates a page with its own copy of the annotations', () => {
    const doc = addAnnotations(document(1), 'p0', [stroke('a', [0, 0, 1, 1])])
    const copied = duplicatePages(doc, ['p0'])
    const copy = copied.annotations[copied.pages[1].id]
    expect(copy).toHaveLength(1)
    expect(copy[0].id).not.toBe('a')
  })

  it('never deletes the last page', () => {
    expect(ids(deletePages(document(3), ['p1']))).toEqual(['p0', 'p2'])
    const single = document(1)
    expect(deletePages(single, ['p0'])).toBe(single)
  })
})

describe('text wrapping', () => {
  const measure = (text: string) => text.length * 10

  it('wraps words, keeps newlines and splits over-long words', () => {
    expect(wrapText('aaa bbb ccc', 70, measure)).toEqual(['aaa bbb', 'ccc'])
    expect(wrapText('a\n\nb', 70, measure)).toEqual(['a', '', 'b'])
    expect(wrapText('abcdefghij', 40, measure)).toEqual(['abcd', 'efgh', 'ij'])
  })
})
