import {
  ArrowUpRight,
  Circle,
  CircleDashed,
  Eraser,
  Hand,
  Highlighter,
  ImagePlus,
  MessageSquare,
  Minus,
  MousePointer2,
  Pencil,
  Signature,
  Square,
  StickyNote,
  Strikethrough,
  TextCursor,
  TextSelect,
  Type,
  Underline,
  type LucideIcon,
} from 'lucide-react'
import type { EditorTool } from '../../types'

export interface ToolInfo {
  id: EditorTool
  label: string
  icon: LucideIcon
  hint: string
}

export const TOOL_GROUPS: { title: string; tools: ToolInfo[] }[] = [
  {
    title: 'Navigate',
    tools: [
      { id: 'select', label: 'Select', icon: MousePointer2, hint: 'Click or drag to select. Double-click text to edit it.' },
      { id: 'pan', label: 'Pan', icon: Hand, hint: 'Drag to move around the document.' },
      { id: 'textSelect', label: 'Select text', icon: TextCursor, hint: 'Select the document’s own text to copy it.' },
    ],
  },
  {
    title: 'Draw',
    tools: [
      { id: 'pencil', label: 'Pencil', icon: Pencil, hint: 'Draw freehand.' },
      { id: 'highlighter', label: 'Highlighter', icon: Highlighter, hint: 'Highlight freehand.' },
      { id: 'eraser', label: 'Eraser', icon: Eraser, hint: 'Erase your annotations. The original PDF content cannot be erased.' },
    ],
  },
  {
    title: 'Mark up text',
    tools: [
      { id: 'highlightText', label: 'Text highlight', icon: TextSelect, hint: 'Select text to highlight it.' },
      { id: 'underline', label: 'Underline', icon: Underline, hint: 'Select text to underline it.' },
      { id: 'strikethrough', label: 'Strikethrough', icon: Strikethrough, hint: 'Select text to strike it through.' },
    ],
  },
  {
    title: 'Insert',
    tools: [
      { id: 'text', label: 'Text', icon: Type, hint: 'Click on a page and type. Ctrl+Enter or click away to finish.' },
      { id: 'note', label: 'Sticky note', icon: StickyNote, hint: 'Click to place a note that is visible on the page.' },
      { id: 'comment', label: 'Comment', icon: MessageSquare, hint: 'Click to pin a comment.' },
      { id: 'signature', label: 'Signature', icon: Signature, hint: 'Create a visual signature, then click to place it.' },
      { id: 'image', label: 'Image', icon: ImagePlus, hint: 'Choose a PNG or JPEG, then click to place it.' },
    ],
  },
  {
    title: 'Shapes',
    tools: [
      { id: 'rectangle', label: 'Rectangle', icon: Square, hint: 'Drag to draw a rectangle.' },
      { id: 'circle', label: 'Circle', icon: Circle, hint: 'Drag to draw a circle.' },
      { id: 'ellipse', label: 'Ellipse', icon: CircleDashed, hint: 'Drag to draw an ellipse.' },
      { id: 'line', label: 'Line', icon: Minus, hint: 'Drag to draw a straight line.' },
      { id: 'arrow', label: 'Arrow', icon: ArrowUpRight, hint: 'Drag from the tail to the tip.' },
    ],
  },
]

export const toolInfo = (id: EditorTool) =>
  TOOL_GROUPS.flatMap((group) => group.tools).find((tool) => tool.id === id)!
