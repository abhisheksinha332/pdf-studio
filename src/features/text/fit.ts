/** Keeps a text box's stored height in step with its wrapped content. */
import type { Annotation, NoteAnnotation, TextAnnotation } from '../../types'
import { createMeasure } from './fonts'
import { TEXT_PADDING, textBoxHeight, wrapText } from './layout'

export function textLines(annotation: TextAnnotation | NoteAnnotation): string[] {
  const isText = annotation.type === 'text'
  const measure = createMeasure(
    isText ? annotation.fontFamily : 'sans',
    isText && annotation.bold,
    isText && annotation.italic,
    annotation.fontSize,
  )
  return wrapText(annotation.text, annotation.width - TEXT_PADDING * 2, measure)
}

export function fitTextHeight(annotation: Annotation): Annotation {
  if (annotation.type !== 'text' && annotation.type !== 'note') return annotation
  const needed = textBoxHeight(textLines(annotation).length, annotation.fontSize)
  // Notes are cards: they grow to fit their text but keep any extra size.
  const height = annotation.type === 'note' ? Math.max(annotation.height, needed) : needed
  return height === annotation.height ? annotation : { ...annotation, height }
}
