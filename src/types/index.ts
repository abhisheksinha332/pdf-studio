export type Rotation = 0 | 90 | 180 | 270

export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * One page of the edited document.
 *
 * Annotation coordinates are "page space": PDF units, origin at the top-left of the
 * unrotated visible box, y pointing down. Rotation never changes stored coordinates.
 */
export interface EditorPage {
  id: string
  /** Zero-based page index in the original PDF, or null for an inserted blank page. */
  source: number | null
  /** Visible box in PDF user space (bottom-left origin). */
  box: Rect
  /** Rotation already stored in the original PDF. */
  baseRotation: Rotation
  /** Rotation applied by the user on top of baseRotation. */
  rotation: Rotation
  userUnit: number
}

interface BaseAnnotation {
  id: string
  opacity: number
}

export interface DrawingStroke extends BaseAnnotation {
  type: 'stroke'
  kind: 'pencil' | 'highlighter'
  /** Flat [x1, y1, x2, y2, ...] list. */
  points: number[]
  color: string
  width: number
}

export interface LineAnnotation extends BaseAnnotation {
  type: 'line'
  arrow: boolean
  /** [x1, y1, x2, y2] */
  points: number[]
  color: string
  width: number
}

export interface Placement {
  x: number
  y: number
  width: number
  height: number
  /** Degrees, clockwise, around (x, y) in page space. */
  rotation: number
}

export interface ShapeAnnotation extends BaseAnnotation, Placement {
  type: 'shape'
  shape: 'rectangle' | 'circle' | 'ellipse'
  stroke: string
  fill: string | null
  strokeWidth: number
}

export type FontFamily = 'sans' | 'serif' | 'mono'
export type TextAlign = 'left' | 'center' | 'right'

export interface TextAnnotation extends BaseAnnotation, Placement {
  type: 'text'
  text: string
  fontFamily: FontFamily
  fontSize: number
  color: string
  bold: boolean
  italic: boolean
  underline: boolean
  align: TextAlign
  background: string | null
}

export interface ImageAnnotation extends BaseAnnotation, Placement {
  type: 'image'
  role: 'image' | 'signature'
  /** PNG or JPEG data URL. */
  src: string
}

export type MarkupStyle = 'highlight' | 'underline' | 'strikethrough'

export interface MarkupAnnotation extends BaseAnnotation {
  type: 'markup'
  style: MarkupStyle
  rects: Rect[]
  color: string
  /** Page-space direction of "screen up" when the text was marked. */
  rotation: number
  /** The marked text, kept for the exported annotation's contents. */
  text: string
}

export interface NoteAnnotation extends BaseAnnotation, Placement {
  type: 'note'
  text: string
  color: string
  fontSize: number
}

export interface CommentAnnotation extends BaseAnnotation {
  type: 'comment'
  x: number
  y: number
  rotation: number
  text: string
  color: string
}

export type Annotation =
  | DrawingStroke
  | LineAnnotation
  | ShapeAnnotation
  | TextAnnotation
  | ImageAnnotation
  | MarkupAnnotation
  | NoteAnnotation
  | CommentAnnotation

export interface EditorDocument {
  pages: EditorPage[]
  /** Keyed by page id so that editing one page leaves other pages' arrays untouched. */
  annotations: Record<string, Annotation[]>
}

export type EditorTool =
  | 'select'
  | 'pan'
  | 'textSelect'
  | 'pencil'
  | 'highlighter'
  | 'eraser'
  | 'text'
  | 'rectangle'
  | 'circle'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'signature'
  | 'image'
  | 'note'
  | 'comment'
  | 'highlightText'
  | 'underline'
  | 'strikethrough'

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error'

export type ViewMode = 'continuous' | 'single'
export type FitMode = 'width' | 'page' | null

export interface ViewState {
  currentPageId: string
  zoom: number
  fitMode: FitMode
  viewMode: ViewMode
}

/** An image or signature waiting for the user to click where it should go. */
export interface PendingStamp {
  role: 'image' | 'signature'
  src: string
  width: number
  height: number
}
