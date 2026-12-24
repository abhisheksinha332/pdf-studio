/** Draws one annotation with Konva, in page coordinates. */
import type Konva from 'konva'
import { memo, useEffect, useState } from 'react'
import { Arrow, Circle, Ellipse, Group, Image as KonvaImage, Line, Rect, Text } from 'react-konva'
import { COMMENT_SIZE, updateAnnotations } from '../../features/annotations/annotations'
import { fitTextHeight, textLines } from '../../features/text/fit'
import { createMeasure, cssFamily, useFontFace } from '../../features/text/fonts'
import {
  alignedOffset,
  baselineOffset,
  LINE_HEIGHT,
  TEXT_PADDING,
} from '../../features/text/layout'
import { useEditorStore } from '../../stores/editorStore'
import type { Annotation, NoteAnnotation, TextAnnotation } from '../../types'
import { markupLine } from '../../utils/geometry'

interface Props {
  annotation: Annotation
  draggable: boolean
  hidden?: boolean
  onChange?: (node: Konva.Node) => void
}

function useImage(src: string): HTMLImageElement | undefined {
  const [image, setImage] = useState<HTMLImageElement>()
  useEffect(() => {
    const element = new window.Image()
    element.onload = () => setImage(element)
    element.onerror = () => console.error('A stored image could not be decoded.')
    element.src = src
    return () => {
      element.onload = null
    }
  }, [src])
  return image
}

function Picture({ src, width, height }: { src: string; width: number; height: number }) {
  const image = useImage(src)
  return image ? (
    <KonvaImage image={image} width={width} height={height} />
  ) : (
    <Rect width={width} height={height} fill="#e5e7eb" />
  )
}

/** Lines are positioned one by one with the same maths as the PDF export. */
function TextLines({ annotation }: { annotation: TextAnnotation | NoteAnnotation }) {
  const isText = annotation.type === 'text'
  const family = isText ? annotation.fontFamily : 'sans'
  const bold = isText && annotation.bold
  const italic = isText && annotation.italic
  const fontReady = useFontFace(family, bold, italic)
  const { fontSize, width } = annotation
  const color = isText ? annotation.color : '#111827'
  const measure = createMeasure(family, bold, italic, fontSize)

  // A box measured before its font arrived may be too short.
  useEffect(() => {
    if (!fontReady) return
    const fitted = fitTextHeight(annotation)
    if (fitted !== annotation) {
      useEditorStore
        .getState()
        .amend((doc) => updateAnnotations(doc, [annotation.id], () => fitted))
    }
  }, [fontReady, annotation])

  return textLines(annotation).map((line, i) => {
    const lineWidth = measure(line)
    const x = alignedOffset(lineWidth, width, isText ? annotation.align : 'left')
    const top = TEXT_PADDING + i * fontSize * LINE_HEIGHT
    const under = top + baselineOffset(fontSize) + fontSize * 0.12
    return (
      <Group key={i}>
        <Text
          x={x}
          y={top}
          text={line}
          wrap="none"
          fontFamily={cssFamily(family)}
          fontSize={fontSize}
          fontStyle={`${italic ? 'italic ' : ''}${bold ? 'bold' : 'normal'}`}
          lineHeight={LINE_HEIGHT}
          fill={color}
        />
        {isText && annotation.underline && line && (
          <Line
            points={[x, under, x + lineWidth, under]}
            stroke={color}
            strokeWidth={Math.max(0.5, fontSize / 16)}
          />
        )}
      </Group>
    )
  })
}

function Body({ annotation }: { annotation: Annotation }) {
  switch (annotation.type) {
    case 'stroke': {
      const { points, color, width } = annotation
      if (points.length === 2) {
        return <Circle x={points[0]} y={points[1]} radius={width / 2} fill={color} />
      }
      return (
        <Line
          points={points}
          stroke={color}
          strokeWidth={width}
          hitStrokeWidth={Math.max(width, 12)}
          lineCap="round"
          lineJoin="round"
        />
      )
    }
    case 'line': {
      const common = {
        points: annotation.points,
        stroke: annotation.color,
        fill: annotation.color,
        strokeWidth: annotation.width,
        hitStrokeWidth: Math.max(annotation.width, 12),
        lineCap: 'round' as const,
        lineJoin: 'round' as const,
      }
      const size = Math.max(8, annotation.width * 4)
      return annotation.arrow ? (
        <Arrow {...common} pointerLength={size} pointerWidth={size} />
      ) : (
        <Line {...common} />
      )
    }
    case 'shape': {
      const { width, height, stroke, fill, strokeWidth } = annotation
      const paint = {
        stroke,
        fill: fill ?? undefined,
        strokeWidth,
        hitStrokeWidth: Math.max(strokeWidth, 12),
      }
      return annotation.shape === 'rectangle' ? (
        <Rect width={width} height={height} {...paint} />
      ) : (
        <Ellipse
          x={width / 2}
          y={height / 2}
          radiusX={width / 2}
          radiusY={height / 2}
          {...paint}
        />
      )
    }
    case 'text':
      return (
        <>
          <Rect
            width={annotation.width}
            height={annotation.height}
            fill={annotation.background ?? 'transparent'}
          />
          <TextLines annotation={annotation} />
        </>
      )
    case 'note':
      return (
        <Group
          clipX={-1}
          clipY={-1}
          clipWidth={annotation.width + 2}
          clipHeight={annotation.height + 2}
        >
          <Rect
            width={annotation.width}
            height={annotation.height}
            fill={annotation.color}
            stroke="#a16207"
            strokeWidth={0.75}
          />
          <TextLines annotation={annotation} />
        </Group>
      )
    case 'image':
      return <Picture {...annotation} />
    case 'comment':
      return (
        <>
          <Rect
            x={1}
            y={1}
            width={COMMENT_SIZE - 2}
            height={COMMENT_SIZE - 2}
            fill={annotation.color}
            stroke="#1f2937"
            strokeWidth={1}
            cornerRadius={3}
          />
          {[0.32, 0.5, 0.68].map((t) => (
            <Line
              key={t}
              points={[5, COMMENT_SIZE * t, COMMENT_SIZE - 5, COMMENT_SIZE * t]}
              stroke="#1f2937"
              strokeWidth={1}
            />
          ))}
        </>
      )
    case 'markup':
      return annotation.rects.map((rect, i) =>
        annotation.style === 'highlight' ? (
          <Rect key={i} {...rect} fill={annotation.color} />
        ) : (
          <Group key={i}>
            <Rect {...rect} fill="transparent" />
            <Line
              points={markupLine(rect, annotation.rotation, annotation.style)}
              stroke={annotation.color}
              strokeWidth={Math.max(1, Math.min(rect.width, rect.height) * 0.07)}
            />
          </Group>
        ),
      )
  }
}

export const AnnotationNode = memo(function AnnotationNode({
  annotation,
  draggable,
  hidden,
  onChange,
}: Props) {
  const placed = 'x' in annotation
  return (
    <Group
      id={annotation.id}
      name="annotation"
      baked={!placed}
      x={placed ? annotation.x : 0}
      y={placed ? annotation.y : 0}
      rotation={placed ? annotation.rotation : 0}
      opacity={annotation.opacity}
      visible={!hidden}
      draggable={draggable && annotation.type !== 'markup'}
      onDragEnd={(event) => onChange?.(event.currentTarget)}
      onTransformEnd={(event) => onChange?.(event.currentTarget)}
    >
      <Body annotation={annotation} />
    </Group>
  )
})
