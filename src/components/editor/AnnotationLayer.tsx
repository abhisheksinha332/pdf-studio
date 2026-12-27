/** Tool interaction for one page: drawing, erasing, placing, selecting and transforming. */
import type Konva from 'konva'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Circle, Group, Layer, Rect, Stage, Transformer } from 'react-konva'
import {
  addAnnotations,
  annotationsInRect,
  applyTransform,
  deleteAnnotations,
  eraseAt,
  setPageAnnotations,
  updateAnnotations,
  type NodeTransform,
} from '../../features/annotations/annotations'
import { fitTextHeight } from '../../features/text/fit'
import { textBoxHeight } from '../../features/text/layout'
import { useEditorStore } from '../../stores/editorStore'
import { useUiStore } from '../../stores/uiStore'
import type { Annotation, EditorTool, Point } from '../../types'
import {
  clientToPage,
  displaySize,
  normalizeRotation,
  pageToScreen,
  pageTransform,
  screenToPage,
  type PageGeometry,
} from '../../utils/coordinates'
import { rectFromPoints, smoothPoints } from '../../utils/geometry'
import { createId } from '../../utils/ids'
import { AnnotationNode } from './AnnotationNode'
import { InlineEditor, type Editable } from './InlineEditor'

interface Props {
  pageId: string
  geometry: PageGeometry
  annotations: Annotation[]
}

type Gesture =
  | { kind: 'draw'; stroke: Extract<Annotation, { type: 'stroke' }> }
  | { kind: 'erase'; original: Annotation[]; current: Annotation[]; last: Point }
  | { kind: 'shape'; start: Point; shape: Annotation | null }
  | { kind: 'marquee'; start: Point; end: Point; keep: string[] }
  | { kind: 'place'; start: Point }

const SHAPE_TOOLS: EditorTool[] = ['rectangle', 'circle', 'ellipse', 'line', 'arrow']
const PLACE_TOOLS: EditorTool[] = ['text', 'note', 'comment', 'signature', 'image']
/** Tools for which dragging on the page must not scroll it on touch screens. */
const CAPTURING_TOOLS: EditorTool[] = ['pencil', 'highlighter', 'eraser', ...SHAPE_TOOLS]

const isHighlight = (a: Annotation) =>
  (a.type === 'stroke' && a.kind === 'highlighter') ||
  (a.type === 'markup' && a.style === 'highlight')

function annotationId(target: Konva.Node): string | undefined {
  return target.findAncestor('.annotation', true)?.id()
}

/** A shape dragged from `start` to `end`, upright as seen on the (rotated) screen. */
function shapeFromDrag(
  tool: EditorTool,
  start: Point,
  end: Point,
  geometry: PageGeometry,
): Annotation | null {
  const settings = useUiStore.getState().settings.shape
  const a = pageToScreen(start, geometry)
  const b = pageToScreen(end, geometry)
  let dx = b.x - a.x
  let dy = b.y - a.y
  if (Math.hypot(dx, dy) < 4) return null
  if (tool === 'line' || tool === 'arrow') {
    return {
      id: createId(),
      type: 'line',
      arrow: tool === 'arrow',
      points: [start.x, start.y, end.x, end.y],
      color: settings.stroke,
      width: settings.strokeWidth,
      opacity: settings.opacity,
    }
  }
  if (tool === 'circle') {
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    dx = side * (dx < 0 ? -1 : 1)
    dy = side * (dy < 0 ? -1 : 1)
  }
  const corner = screenToPage({ x: a.x + Math.min(0, dx), y: a.y + Math.min(0, dy) }, geometry)
  return {
    id: createId(),
    type: 'shape',
    shape: tool as 'rectangle' | 'circle' | 'ellipse',
    x: corner.x,
    y: corner.y,
    width: Math.abs(dx) / geometry.scale,
    height: Math.abs(dy) / geometry.scale,
    rotation: normalizeRotation(-geometry.rotation),
    ...settings,
  }
}

export default function AnnotationLayer({ pageId, geometry, annotations }: Props) {
  const tool = useUiStore((s) => s.tool)
  const eraser = useUiStore((s) => s.settings.eraser)
  const editingId = useUiStore((s) => s.editingId)
  const selectedIds = useEditorStore((s) => s.selectedIds)

  const stageRef = useRef<Konva.Stage>(null)
  const highlightLayerRef = useRef<Konva.Layer>(null)
  const transformerRef = useRef<Konva.Transformer>(null)
  const gesture = useRef<Gesture | null>(null)
  const pinching = useRef(false)
  const transforms = useRef(new Map<string, NodeTransform>())

  const [draft, setDraft] = useState<Gesture | null>(null)
  const [newBox, setNewBox] = useState<Editable | null>(null)
  const [hover, setHover] = useState<Point | null>(null)

  const size = displaySize(geometry)
  const transform = pageTransform(geometry)
  const selecting = tool === 'select'
  const passive = ['pan', 'textSelect', 'highlightText', 'underline', 'strikethrough'].includes(tool)

  const toPage = useCallback(
    (event: { clientX: number; clientY: number }) =>
      clientToPage(
        { x: event.clientX, y: event.clientY },
        stageRef.current!.container().getBoundingClientRect(),
        geometry,
      ),
    [geometry],
  )

  // Highlights blend with the PDF underneath instead of covering it.
  useEffect(() => {
    const canvas = highlightLayerRef.current?.getNativeCanvasElement()
    if (canvas) canvas.style.mixBlendMode = 'multiply'
  }, [])

  useEffect(() => {
    const transformer = transformerRef.current
    const stage = stageRef.current
    if (!transformer || !stage) return
    const nodes = selecting
      ? selectedIds.flatMap((id) => stage.findOne(`#${id}`) ?? [])
      : []
    transformer.nodes(nodes)
    transformer.forceUpdate()
  }, [selectedIds, annotations, selecting, geometry.scale, geometry.rotation])

  const update = (next: Gesture | null) => {
    gesture.current = next
    setDraft(next && { ...next })
  }

  const erase = (state: Extract<Gesture, { kind: 'erase' }>, to: Point) => {
    const radius = eraser.size / 2
    const distance = Math.hypot(to.x - state.last.x, to.y - state.last.y)
    const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius / 2)))
    let current = state.current
    for (let i = 1; i <= steps; i++) {
      const center = {
        x: state.last.x + ((to.x - state.last.x) * i) / steps,
        y: state.last.y + ((to.y - state.last.y) * i) / steps,
      }
      current = eraseAt(current, center, radius, eraser.partial)
    }
    update({ ...state, current, last: to })
  }

  const move = (event: PointerEvent) => {
    if (pinching.current) return
    const state = gesture.current
    if (!state) return
    const point = toPage(event)
    switch (state.kind) {
      case 'draw':
        state.stroke = { ...state.stroke, points: [...state.stroke.points, point.x, point.y] }
        update(state)
        break
      case 'erase':
        setHover(point)
        erase(state, point)
        break
      case 'shape':
        update({ ...state, shape: shapeFromDrag(tool, state.start, point, geometry) })
        break
      case 'marquee':
        update({ ...state, end: point })
        break
    }
  }

  const place = (point: Point) => {
    const ui = useUiStore.getState()
    const editor = useEditorStore.getState()
    const rotation = normalizeRotation(-geometry.rotation)
    const screen = pageToScreen(point, geometry)
    const room = (size.width - screen.x) / geometry.scale

    const startTyping = (box: Editable) => {
      setNewBox(box)
      ui.set({ editingId: box.id, editingPageId: pageId })
    }

    if (tool === 'text') {
      const settings = ui.settings.text
      startTyping({
        id: createId(),
        type: 'text',
        x: point.x,
        y: point.y,
        width: Math.max(60, Math.min(240, room)),
        height: textBoxHeight(1, settings.fontSize),
        rotation,
        text: '',
        ...settings,
      })
    } else if (tool === 'note') {
      startTyping({
        id: createId(),
        type: 'note',
        x: point.x,
        y: point.y,
        width: Math.max(60, Math.min(160, room)),
        height: 90,
        rotation,
        text: '',
        opacity: 1,
        ...ui.settings.note,
      })
    } else if (tool === 'comment') {
      const id = createId()
      editor.commit('Add comment', (doc) =>
        addAnnotations(doc, pageId, [
          {
            id,
            type: 'comment',
            x: point.x,
            y: point.y,
            rotation,
            text: '',
            opacity: 1,
            color: ui.settings.comment.color,
          },
        ]),
      )
      editor.select([id])
      ui.set({ editingId: id, editingPageId: pageId })
    } else {
      const stamp = ui.stamp
      if (!stamp) return
      const id = createId()
      // Centre the stamp on the click, upright on screen.
      const corner = screenToPage(
        {
          x: screen.x - (stamp.width * geometry.scale) / 2,
          y: screen.y - (stamp.height * geometry.scale) / 2,
        },
        geometry,
      )
      editor.commit(`Insert ${stamp.role}`, (doc) =>
        addAnnotations(doc, pageId, [
          {
            id,
            type: 'image',
            role: stamp.role,
            src: stamp.src,
            x: corner.x,
            y: corner.y,
            width: stamp.width,
            height: stamp.height,
            rotation,
            opacity: 1,
          },
        ]),
      )
      ui.setTool('select')
      editor.select([id])
    }
  }

  const finish = () => {
    if (pinching.current) return
    const state = gesture.current
    if (!state) return
    gesture.current = null
    setDraft(null)
    const { commit, select } = useEditorStore.getState()
    switch (state.kind) {
      case 'draw': {
        const { pencil } = useUiStore.getState().settings
        const stroke =
          state.stroke.kind === 'pencil'
            ? { ...state.stroke, points: smoothPoints(state.stroke.points, pencil.smoothing) }
            : state.stroke
        commit('Draw', (doc) => addAnnotations(doc, pageId, [stroke]))
        break
      }
      case 'erase':
        if (state.current !== state.original) {
          commit('Erase', (doc) => setPageAnnotations(doc, pageId, state.current))
        }
        break
      case 'shape':
        if (state.shape) {
          const shape = state.shape
          commit('Add shape', (doc) => addAnnotations(doc, pageId, [shape]))
        }
        break
      case 'marquee': {
        const area = rectFromPoints(state.start, state.end)
        if (area.width > 2 || area.height > 2) {
          select([...new Set([...state.keep, ...annotationsInRect(annotations, area)])])
        }
        break
      }
      case 'place':
        place(state.start)
        break
    }
  }

  // Window listeners keep a gesture alive when the pointer leaves the page.
  const handlers = useRef({ move, finish })
  useEffect(() => {
    handlers.current = { move, finish }
  })
  useEffect(() => {
    const onMove = (event: PointerEvent) => handlers.current.move(event)
    const onUp = () => handlers.current.finish()
    const onPinchState = (event: Event) => {
      const active = (event as CustomEvent<{ active: boolean }>).detail.active
      pinching.current = active
      if (active) {
        gesture.current = null
        setDraft(null)
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('pdfStudioPinchState', onPinchState)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('pdfStudioPinchState', onPinchState)
    }
  }, [])

  const onPointerDown = (event: Konva.KonvaEventObject<PointerEvent>) => {
    const native = event.evt
    if (pinching.current || (native.pointerType === 'touch' && !native.isPrimary)) return
    if (native.button > 0 || passive) return
    const editor = useEditorStore.getState()
    const ui = useUiStore.getState()
    editor.setCurrentPage(pageId)
    if (ui.editingId) {
      ;(document.activeElement as HTMLElement | null)?.blur()
      return
    }
    const point = toPage(native)
    const hit = annotationId(event.target)

    if (tool === 'select') {
      if (event.target.getParent()?.className === 'Transformer') return
      if (hit) {
        if (native.shiftKey) {
          editor.select(
            editor.selectedIds.includes(hit)
              ? editor.selectedIds.filter((id) => id !== hit)
              : [...editor.selectedIds, hit],
          )
        } else if (!editor.selectedIds.includes(hit)) editor.select([hit])
      } else {
        const keep = native.shiftKey ? editor.selectedIds : []
        editor.select(keep)
        if (native.pointerType !== 'touch') {
          update({ kind: 'marquee', start: point, end: point, keep })
        }
      }
      return
    }

    native.preventDefault()
    editor.select([])
    if (tool === 'pencil' || tool === 'highlighter') {
      const { color, width, opacity } = ui.settings[tool]
      update({
        kind: 'draw',
        stroke: {
          id: createId(),
          type: 'stroke',
          kind: tool,
          points: [point.x, point.y],
          color,
          width,
          opacity,
        },
      })
    } else if (tool === 'eraser') {
      setHover(point)
      erase({ kind: 'erase', original: annotations, current: annotations, last: point }, point)
    } else if (SHAPE_TOOLS.includes(tool)) {
      update({ kind: 'shape', start: point, shape: null })
    } else if (PLACE_TOOLS.includes(tool)) {
      if (tool === 'text' && hit && annotations.find((a) => a.id === hit)?.type === 'text') {
        // Placing on an existing text box edits it (after the click has finished).
        setTimeout(() => ui.set({ editingId: hit, editingPageId: pageId }))
        return
      }
      gesture.current = { kind: 'place', start: point }
    }
  }

  const onDoubleClick = (event: Konva.KonvaEventObject<Event>) => {
    const hit = annotationId(event.target)
    const found = annotations.find((a) => a.id === hit)
    if (!selecting || !found) return
    if (found.type === 'text' || found.type === 'note' || found.type === 'comment') {
      useUiStore.getState().set({ editingId: found.id, editingPageId: pageId })
    }
  }

  /** Several nodes can move at once; they are recorded as one history step. */
  const onNodeChange = useCallback((node: Konva.Node) => {
    const pending = transforms.current
    if (!pending.size) {
      queueMicrotask(() => {
        const changes = new Map(pending)
        pending.clear()
        useEditorStore
          .getState()
          .commit('Move or resize', (doc) =>
            updateAnnotations(doc, [...changes.keys()], (annotation) =>
              fitTextHeight(applyTransform(annotation, changes.get(annotation.id)!)),
            ),
          )
      })
    }
    pending.set(node.id(), {
      x: node.x(),
      y: node.y(),
      rotation: node.rotation(),
      scaleX: node.scaleX(),
      scaleY: node.scaleY(),
    })
    node.scale({ x: 1, y: 1 })
    // Point-based annotations bake the transform into their points.
    if (node.getAttr('baked')) {
      node.position({ x: 0, y: 0 })
      node.rotation(0)
    }
  }, [])

  const commitText = (target: Editable, isNew: boolean, text: string) => {
    const { commit } = useEditorStore.getState()
    useUiStore.getState().set({ editingId: null })
    setNewBox(null)
    if (isNew) {
      if (text.trim()) {
        commit('Add text', (doc) =>
          addAnnotations(doc, pageId, [fitTextHeight({ ...target, text })]),
        )
      }
      return
    }
    if (!text.trim() && target.type === 'text') {
      commit('Delete text', (doc) => deleteAnnotations(doc, [target.id]))
    } else if (text !== target.text) {
      commit('Edit text', (doc) =>
        updateAnnotations(doc, [target.id], () => fitTextHeight({ ...target, text })),
      )
    }
  }

  const visible = draft?.kind === 'erase' ? draft.current : annotations
  const editing =
    newBox ??
    (annotations.find((a) => a.id === editingId) as Editable | undefined) ??
    null

  const extra =
    draft?.kind === 'draw' ? draft.stroke : draft?.kind === 'shape' ? draft.shape : null
  const all = extra ? [...visible, extra] : visible

  const node = (annotation: Annotation) => (
    <AnnotationNode
      key={annotation.id}
      annotation={annotation}
      draggable={selecting}
      hidden={annotation.id === editing?.id && annotation.type !== 'comment'}
      onChange={onNodeChange}
    />
  )

  const selected = annotations.filter((a) => selectedIds.includes(a.id))
  const fixed = selected.some((a) => a.type === 'markup' || a.type === 'comment')
  const onlyText = selected.length > 0 && selected.every((a) => a.type === 'text')
  const keepRatio = selected.some(
    (a) => a.type === 'image' || (a.type === 'shape' && a.shape === 'circle'),
  )

  return (
    <>
      <div
        className="absolute inset-0"
        data-testid="annotation-layer"
        data-annotation-count={annotations.length}
        style={{
          pointerEvents: passive ? 'none' : 'auto',
          touchAction: CAPTURING_TOOLS.includes(tool) ? 'none' : 'auto',
          cursor: selecting ? 'default' : tool === 'eraser' ? 'none' : 'crosshair',
        }}
      >
        <Stage
          ref={stageRef}
          width={size.width}
          height={size.height}
          onPointerDown={onPointerDown}
          onPointerMove={(event) => {
            if (tool === 'eraser' && !gesture.current) setHover(toPage(event.evt))
          }}
          onPointerLeave={() => !gesture.current && setHover(null)}
          onDblClick={onDoubleClick}
          onDblTap={onDoubleClick}
        >
          <Layer ref={highlightLayerRef}>
            <Group {...transform}>{all.filter(isHighlight).map(node)}</Group>
          </Layer>
          <Layer>
            <Group {...transform}>
              {all.filter((a) => !isHighlight(a)).map(node)}
              {draft?.kind === 'marquee' && (
                <Rect
                  {...rectFromPoints(draft.start, draft.end)}
                  fill="rgba(37,99,235,0.1)"
                  stroke="#2563eb"
                  strokeWidth={1}
                  strokeScaleEnabled={false}
                  listening={false}
                />
              )}
              {tool === 'eraser' && hover && (
                <Circle
                  {...hover}
                  radius={eraser.size / 2}
                  stroke="#475569"
                  strokeWidth={1}
                  strokeScaleEnabled={false}
                  fill="rgba(255,255,255,0.35)"
                  listening={false}
                />
              )}
            </Group>
            <Transformer
              ref={transformerRef}
              flipEnabled={false}
              ignoreStroke
              resizeEnabled={!fixed}
              rotateEnabled={!fixed}
              keepRatio={keepRatio}
              enabledAnchors={
                onlyText
                  ? ['middle-left', 'middle-right']
                  : keepRatio
                    ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
                    : undefined
              }
              rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
              boundBoxFunc={(before, after) =>
                after.width < 5 || after.height < 5 ? before : after
              }
            />
          </Layer>
        </Stage>
      </div>
      {editing && editingId && (
        <InlineEditor
          key={editing.id}
          annotation={editing}
          geometry={geometry}
          onDone={(text) => commitText(editing, editing === newBox, text)}
        />
      )}
    </>
  )
}
