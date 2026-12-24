/**
 * Every conversion between screen, page and PDF coordinates lives here.
 *
 * screen: CSS pixels relative to the displayed page's top-left corner (scroll independent)
 * page:   PDF units on the unrotated page, top-left origin, y down (what annotations store)
 * pdf:    PDF user space, bottom-left origin, y up (what pdf-lib writes)
 *
 * High-DPI only affects the backing canvas size (see canvasPixelRatio), never coordinates.
 */
import type { EditorPage, Point, Rect, Rotation } from '../types'

/** CSS pixels per PDF point at 100% zoom ("actual size"). */
export const CSS_UNITS = 96 / 72
export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 5
const MAX_CANVAS_PIXELS = 16_000_000

export interface PageGeometry {
  width: number
  height: number
  rotation: Rotation
  /** CSS pixels per page unit. */
  scale: number
}

export function normalizeRotation(degrees: number): Rotation {
  return ((((Math.round(degrees / 90) * 90) % 360) + 360) % 360) as Rotation
}

export function totalRotation(page: Pick<EditorPage, 'baseRotation' | 'rotation'>): Rotation {
  return normalizeRotation(page.baseRotation + page.rotation)
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

export function pageGeometry(page: EditorPage, zoom: number): PageGeometry {
  return {
    width: page.box.width,
    height: page.box.height,
    rotation: totalRotation(page),
    scale: zoom * CSS_UNITS * page.userUnit,
  }
}

/** Size of the page as shown (width and height swap at 90 and 270 degrees). */
export function displaySize(geometry: PageGeometry): { width: number; height: number } {
  const { width, height, rotation, scale } = geometry
  const sideways = rotation === 90 || rotation === 270
  return {
    width: (sideways ? height : width) * scale,
    height: (sideways ? width : height) * scale,
  }
}

export function pageToScreen(point: Point, geometry: PageGeometry): Point {
  const { width, height, rotation, scale } = geometry
  const { x, y } = point
  switch (rotation) {
    case 90:
      return { x: (height - y) * scale, y: x * scale }
    case 180:
      return { x: (width - x) * scale, y: (height - y) * scale }
    case 270:
      return { x: y * scale, y: (width - x) * scale }
    default:
      return { x: x * scale, y: y * scale }
  }
}

export function screenToPage(point: Point, geometry: PageGeometry): Point {
  const { width, height, rotation, scale } = geometry
  const x = point.x / scale
  const y = point.y / scale
  switch (rotation) {
    case 90:
      return { x: y, y: height - x }
    case 180:
      return { x: width - x, y: height - y }
    case 270:
      return { x: width - y, y: x }
    default:
      return { x, y }
  }
}

/** Converts browser viewport coordinates, given the page element's bounding rect. */
export function clientToPage(
  client: Point,
  pageRect: { left: number; top: number },
  geometry: PageGeometry,
): Point {
  return screenToPage({ x: client.x - pageRect.left, y: client.y - pageRect.top }, geometry)
}

export function clientRectToPageRect(
  client: { left: number; top: number; right: number; bottom: number },
  pageRect: { left: number; top: number },
  geometry: PageGeometry,
): Rect {
  const a = clientToPage({ x: client.left, y: client.top }, pageRect, geometry)
  const b = clientToPage({ x: client.right, y: client.bottom }, pageRect, geometry)
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  }
}

/** Transform to apply to a canvas group so that its children can be drawn in page space. */
export function pageTransform(geometry: PageGeometry) {
  const origin = pageToScreen({ x: 0, y: 0 }, geometry)
  return {
    x: origin.x,
    y: origin.y,
    rotation: geometry.rotation,
    scaleX: geometry.scale,
    scaleY: geometry.scale,
  }
}

export function pageToPdf(point: Point, box: Rect): Point {
  return { x: box.x + point.x, y: box.y + box.height - point.y }
}

export function pdfToPage(point: Point, box: Rect): Point {
  return { x: point.x - box.x, y: box.y + box.height - point.y }
}

/**
 * PDF matrix [a b c d e f] that maps an object's local coordinates (y down, rotated
 * clockwise by `rotation` around (x, y) in page space) into PDF user space.
 */
export function localToPdfMatrix(
  x: number,
  y: number,
  rotation: number,
  box: Rect,
): [number, number, number, number, number, number] {
  const radians = (rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const origin = pageToPdf({ x, y }, box)
  return [cos, -sin, -sin, -cos, origin.x, origin.y]
}

/** Position of a local point of a rotated object, in page space. */
export function localToPage(
  local: Point,
  object: { x: number; y: number; rotation: number },
): Point {
  const radians = (object.rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return {
    x: object.x + local.x * cos - local.y * sin,
    y: object.y + local.x * sin + local.y * cos,
  }
}

export function pageToLocal(
  point: Point,
  object: { x: number; y: number; rotation: number },
): Point {
  const radians = (object.rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const dx = point.x - object.x
  const dy = point.y - object.y
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos }
}

/** Device pixel ratio for the PDF canvas, reduced for huge zoom levels to bound memory. */
export function canvasPixelRatio(cssWidth: number, cssHeight: number, deviceRatio: number): number {
  const limit = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, cssWidth * cssHeight))
  return Math.min(deviceRatio || 1, limit)
}
