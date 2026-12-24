/** Pure operations on annotations: creation, transforms, hit testing, erasing and copying. */
import type { Annotation, EditorDocument, Point, Rect } from '../../types'
import { localToPage, pageToLocal } from '../../utils/coordinates'
import {
  boundsOfPoints,
  cutPolyline,
  distanceToSegment,
  rectsIntersect,
} from '../../utils/geometry'
import { createId } from '../../utils/ids'

export const COMMENT_SIZE = 22

export function pageAnnotations(doc: EditorDocument, pageId: string): Annotation[] {
  return doc.annotations[pageId] ?? []
}

export function addAnnotations(
  doc: EditorDocument,
  pageId: string,
  added: Annotation[],
): EditorDocument {
  if (!added.length) return doc
  return setPageAnnotations(doc, pageId, [...pageAnnotations(doc, pageId), ...added])
}

export function setPageAnnotations(
  doc: EditorDocument,
  pageId: string,
  annotations: Annotation[],
): EditorDocument {
  return { ...doc, annotations: { ...doc.annotations, [pageId]: annotations } }
}

/** Applies `change` to the annotations with the given ids, keeping untouched pages identical. */
export function updateAnnotations(
  doc: EditorDocument,
  ids: readonly string[],
  change: (annotation: Annotation) => Annotation,
): EditorDocument {
  const wanted = new Set(ids)
  let changed = false
  const annotations = { ...doc.annotations }
  for (const [pageId, list] of Object.entries(doc.annotations)) {
    let pageChanged = false
    const next = list.map((annotation) => {
      if (!wanted.has(annotation.id)) return annotation
      const updated = change(annotation)
      if (updated !== annotation) pageChanged = true
      return updated
    })
    if (pageChanged) {
      annotations[pageId] = next
      changed = true
    }
  }
  return changed ? { ...doc, annotations } : doc
}

export function deleteAnnotations(doc: EditorDocument, ids: readonly string[]): EditorDocument {
  const doomed = new Set(ids)
  let changed = false
  const annotations = { ...doc.annotations }
  for (const [pageId, list] of Object.entries(doc.annotations)) {
    const next = list.filter((annotation) => !doomed.has(annotation.id))
    if (next.length !== list.length) {
      annotations[pageId] = next
      changed = true
    }
  }
  return changed ? { ...doc, annotations } : doc
}

export function findAnnotations(doc: EditorDocument, ids: readonly string[]): Annotation[] {
  const wanted = new Set(ids)
  return Object.values(doc.annotations)
    .flat()
    .filter((annotation) => wanted.has(annotation.id))
}

export interface NodeTransform {
  x: number
  y: number
  rotation: number
  scaleX: number
  scaleY: number
}

/**
 * Bakes a move/resize/rotate gesture into the annotation. Point-based annotations are
 * rendered in a group at the origin, so the transform is applied to every point.
 */
export function applyTransform(annotation: Annotation, t: NodeTransform): Annotation {
  switch (annotation.type) {
    case 'stroke':
    case 'line': {
      if (!t.x && !t.y && !t.rotation && t.scaleX === 1 && t.scaleY === 1) return annotation
      const points: number[] = []
      for (let i = 0; i + 1 < annotation.points.length; i += 2) {
        const moved = localToPage(
          { x: annotation.points[i] * t.scaleX, y: annotation.points[i + 1] * t.scaleY },
          t,
        )
        points.push(moved.x, moved.y)
      }
      return { ...annotation, points }
    }
    case 'markup':
      return annotation
    case 'comment':
      return { ...annotation, x: t.x, y: t.y }
    case 'text':
      // Resizing a text box changes its wrapping width; the font size stays as set.
      return {
        ...annotation,
        x: t.x,
        y: t.y,
        rotation: t.rotation,
        width: Math.max(20, annotation.width * Math.abs(t.scaleX)),
      }
    default:
      return {
        ...annotation,
        x: t.x,
        y: t.y,
        rotation: t.rotation,
        width: Math.max(4, annotation.width * Math.abs(t.scaleX)),
        height: Math.max(4, annotation.height * Math.abs(t.scaleY)),
      }
  }
}

/** Rotates a placed object about its centre instead of its top-left corner. */
export function rotateAboutCentre(annotation: Annotation, rotation: number): Annotation {
  if (!('width' in annotation) || annotation.type === 'stroke' || annotation.type === 'line') {
    return annotation
  }
  const half = { x: annotation.width / 2, y: annotation.height / 2 }
  const centre = localToPage(half, annotation)
  const offset = localToPage(half, { x: 0, y: 0, rotation })
  return { ...annotation, rotation, x: centre.x - offset.x, y: centre.y - offset.y }
}

export function translateAnnotation(annotation: Annotation, dx: number, dy: number): Annotation {
  switch (annotation.type) {
    case 'stroke':
    case 'line':
      return {
        ...annotation,
        points: annotation.points.map((value, i) => value + (i % 2 ? dy : dx)),
      }
    case 'markup':
      return {
        ...annotation,
        rects: annotation.rects.map((r) => ({ ...r, x: r.x + dx, y: r.y + dy })),
      }
    default:
      return { ...annotation, x: annotation.x + dx, y: annotation.y + dy }
  }
}

export function duplicateAnnotation(annotation: Annotation, offset = 12): Annotation {
  return { ...translateAnnotation(annotation, offset, offset), id: createId() }
}

function localSize(annotation: Extract<Annotation, { x: number }>) {
  return annotation.type === 'comment'
    ? { width: COMMENT_SIZE, height: COMMENT_SIZE }
    : { width: annotation.width, height: annotation.height }
}

export function annotationBounds(annotation: Annotation): Rect {
  switch (annotation.type) {
    case 'stroke':
    case 'line':
      return boundsOfPoints(annotation.points)
    case 'markup':
      return boundsOfPoints(
        annotation.rects.flatMap((r) => [r.x, r.y, r.x + r.width, r.y + r.height]),
      )
    default: {
      const { width, height } = localSize(annotation)
      const corners = [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ].map((corner) => localToPage(corner, annotation))
      return boundsOfPoints(corners.flatMap((p) => [p.x, p.y]))
    }
  }
}

export function annotationsInRect(annotations: Annotation[], area: Rect): string[] {
  return annotations
    .filter((annotation) => rectsIntersect(annotationBounds(annotation), area))
    .map((annotation) => annotation.id)
}

function touches(annotation: Annotation, center: Point, radius: number): boolean {
  if (annotation.type === 'line') {
    const [x1, y1, x2, y2] = annotation.points
    const distance = distanceToSegment(center, { x: x1, y: y1 }, { x: x2, y: y2 })
    return distance <= radius + annotation.width / 2
  }
  if (annotation.type === 'markup') {
    return annotation.rects.some(
      (r) =>
        center.x >= r.x - radius &&
        center.x <= r.x + r.width + radius &&
        center.y >= r.y - radius &&
        center.y <= r.y + r.height + radius,
    )
  }
  if (annotation.type === 'stroke') return false

  const { width, height } = localSize(annotation)
  const p = pageToLocal(center, annotation)
  const inside = p.x >= -radius && p.x <= width + radius && p.y >= -radius && p.y <= height + radius
  if (!inside) return false
  // Unfilled shapes are only hit on their outline, so their interior can be erased in.
  if (annotation.type === 'shape' && !annotation.fill) {
    const reach = radius + annotation.strokeWidth / 2
    if (annotation.shape === 'rectangle') {
      return !(p.x > reach && p.x < width - reach && p.y > reach && p.y < height - reach)
    }
    const rx = width / 2
    const ry = height / 2
    const normalized = Math.hypot((p.x - rx) / rx, (p.y - ry) / ry)
    return Math.abs(normalized - 1) * Math.min(rx, ry) <= reach
  }
  return true
}

/**
 * Removes annotation data under the eraser. Freehand strokes are cut when `partial`;
 * every other object is removed as a whole. Returns the same array if nothing changed.
 */
export function eraseAt(
  annotations: Annotation[],
  center: Point,
  radius: number,
  partial: boolean,
): Annotation[] {
  let changed = false
  const result: Annotation[] = []
  for (const annotation of annotations) {
    if (annotation.type === 'stroke') {
      const pieces = cutPolyline(annotation.points, center, radius + annotation.width / 2)
      if (!pieces) {
        result.push(annotation)
        continue
      }
      changed = true
      if (partial) {
        pieces.forEach((points, i) =>
          result.push({ ...annotation, id: i ? createId() : annotation.id, points }),
        )
      }
      continue
    }
    if (touches(annotation, center, radius)) changed = true
    else result.push(annotation)
  }
  return changed ? result : annotations
}
