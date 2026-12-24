/** Text entry placed exactly over a text box, sticky note or comment. */
import { useEffect, useRef, useState } from 'react'
import { cssFamily, useFontFace } from '../../features/text/fonts'
import { LINE_HEIGHT, TEXT_PADDING } from '../../features/text/layout'
import type { CommentAnnotation, NoteAnnotation, TextAnnotation } from '../../types'
import { pageToScreen, type PageGeometry } from '../../utils/coordinates'

export type Editable = TextAnnotation | NoteAnnotation | CommentAnnotation

interface Props {
  annotation: Editable
  geometry: PageGeometry
  onDone: (text: string) => void
}

export function InlineEditor({ annotation, geometry, onDone }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [value, setValue] = useState(annotation.text)
  const { scale } = geometry
  const origin = pageToScreen(annotation, geometry)
  const comment = annotation.type === 'comment'
  const styled = annotation.type === 'text' ? annotation : null
  // Loaded while typing, so the box is measured with the right font when committed.
  useFontFace(styled?.fontFamily ?? 'sans', !!styled?.bold, !!styled?.italic)

  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const area = ref.current
    if (!area || comment) return
    area.style.height = '0px'
    area.style.height = `${area.scrollHeight}px`
  }, [value, scale, comment])

  const isText = annotation.type === 'text'
  return (
    <textarea
      ref={ref}
      aria-label={comment ? 'Comment text' : isText ? 'Text box' : 'Note text'}
      data-testid="inline-editor"
      value={value}
      placeholder={comment ? 'Write a comment…' : 'Type here…'}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => onDone(value)}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
      className="absolute z-20 resize-none overflow-hidden outline-2 outline-blue-500"
      style={
        comment
          ? {
              left: origin.x,
              top: origin.y + 26 * scale,
              width: 220,
              height: 90,
              padding: 8,
              fontSize: 13,
              background: '#fffbeb',
              color: '#111827',
              overflow: 'auto',
            }
          : {
              left: origin.x,
              top: origin.y,
              width: annotation.width * scale,
              minHeight: (annotation.type === 'note' ? annotation.height : 0) * scale,
              padding: TEXT_PADDING * scale,
              transform: `rotate(${annotation.rotation + geometry.rotation}deg)`,
              transformOrigin: 'top left',
              fontFamily: cssFamily(isText ? annotation.fontFamily : 'sans'),
              fontSize: annotation.fontSize * scale,
              fontWeight: isText && annotation.bold ? 'bold' : 'normal',
              fontStyle: isText && annotation.italic ? 'italic' : 'normal',
              textDecoration: isText && annotation.underline ? 'underline' : 'none',
              textAlign: isText ? annotation.align : 'left',
              lineHeight: LINE_HEIGHT,
              color: isText ? annotation.color : '#111827',
              background: annotation.type === 'note' ? annotation.color : (annotation.background ?? 'transparent'),
            }
      }
    />
  )
}
