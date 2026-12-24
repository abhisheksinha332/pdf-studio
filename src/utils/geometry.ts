/** Pure geometry for strokes and markup, all in page space. */
import type { Point, Rect } from '../types'

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  const t = lengthSquared
    ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared))
    : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/**
 * Cuts the part of a polyline that lies inside a circle.
 * Returns null when nothing was touched, otherwise the remaining pieces.
 */
export function cutPolyline(points: number[], center: Point, radius: number): number[][] | null {
  if (points.length < 2) return null
  if (points.length === 2) {
    return Math.hypot(points[0] - center.x, points[1] - center.y) <= radius ? [] : null
  }

  const pieces: number[][] = []
  let run: number[] = []
  let touched = false
  const endRun = () => {
    if (run.length >= 4) pieces.push(run)
    run = []
  }

  for (let i = 0; i + 3 < points.length; i += 2) {
    const x0 = points[i]
    const y0 = points[i + 1]
    const x1 = points[i + 2]
    const y1 = points[i + 3]
    const dx = x1 - x0
    const dy = y1 - y0
    const fx = x0 - center.x
    const fy = y0 - center.y
    const a = dx * dx + dy * dy
    const b = 2 * (fx * dx + fy * dy)
    const c = fx * fx + fy * fy - radius * radius

    // Parameter range [enter, leave] of the segment that is inside the circle.
    let enter = 1
    let leave = 0
    if (a === 0) {
      if (c <= 0) [enter, leave] = [0, 1]
    } else {
      const discriminant = b * b - 4 * a * c
      if (discriminant > 0) {
        const root = Math.sqrt(discriminant)
        enter = Math.max(0, (-b - root) / (2 * a))
        leave = Math.min(1, (-b + root) / (2 * a))
      }
    }

    if (enter >= leave) {
      if (run.length === 0) run.push(x0, y0)
      run.push(x1, y1)
      continue
    }
    touched = true
    if (enter > 0) {
      if (run.length === 0) run.push(x0, y0)
      run.push(x0 + dx * enter, y0 + dy * enter)
    }
    endRun()
    if (leave < 1) run.push(x0 + dx * leave, y0 + dy * leave, x1, y1)
  }
  endRun()
  return touched ? pieces : null
}

/** Chaikin corner cutting; `amount` in [0, 1] controls how many passes are applied. */
export function smoothPoints(points: number[], amount: number): number[] {
  const passes = Math.round(Math.max(0, Math.min(1, amount)) * 3)
  let result = points
  for (let pass = 0; pass < passes && result.length > 4; pass++) {
    const next = [result[0], result[1]]
    for (let i = 0; i + 3 < result.length; i += 2) {
      const [x0, y0, x1, y1] = [result[i], result[i + 1], result[i + 2], result[i + 3]]
      next.push(x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25)
      next.push(x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75)
    }
    next.push(result[result.length - 2], result[result.length - 1])
    result = next
  }
  return result
}

export function boundsOfPoints(points: number[]): Rect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i + 1 < points.length; i += 2) {
    minX = Math.min(minX, points[i])
    maxX = Math.max(maxX, points[i])
    minY = Math.min(minY, points[i + 1])
    maxY = Math.max(maxY, points[i + 1])
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width &&
    b.x <= a.x + a.width &&
    a.y <= b.y + b.height &&
    b.y <= a.y + a.height
  )
}

export function rectFromPoints(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  }
}

/**
 * The underline or strikethrough segment of a marked rectangle. `rotation` is the
 * page-space rotation of the text, so "bottom" follows the reading direction.
 */
export function markupLine(
  rect: Rect,
  rotation: number,
  style: 'underline' | 'strikethrough',
): number[] {
  const turn = ((Math.round(rotation / 90) % 4) + 4) % 4
  // Fraction of the line height, measured downwards from the top of the text.
  const at = style === 'underline' ? 0.92 : 0.55
  const { x, y, width, height } = rect
  switch (turn) {
    case 1:
      return [x + width * (1 - at), y, x + width * (1 - at), y + height]
    case 2:
      return [x, y + height * (1 - at), x + width, y + height * (1 - at)]
    case 3:
      return [x + width * at, y, x + width * at, y + height]
    default:
      return [x, y + height * at, x + width, y + height * at]
  }
}

/** Joins the fragments of a text selection that sit on the same line (screen coordinates). */
export function mergeLineRects(rects: Rect[]): Rect[] {
  const merged: Rect[] = []
  for (const rect of rects) {
    if (rect.width <= 0.5 || rect.height <= 0.5) continue
    const last = merged[merged.length - 1]
    const sameLine =
      last &&
      Math.abs(last.y + last.height / 2 - (rect.y + rect.height / 2)) < rect.height / 2 &&
      rect.x - (last.x + last.width) < rect.height
    if (!sameLine) {
      merged.push({ ...rect })
      continue
    }
    const right = Math.max(last.x + last.width, rect.x + rect.width)
    const bottom = Math.max(last.y + last.height, rect.y + rect.height)
    last.x = Math.min(last.x, rect.x)
    last.y = Math.min(last.y, rect.y)
    last.width = right - last.x
    last.height = bottom - last.y
  }
  return merged
}
