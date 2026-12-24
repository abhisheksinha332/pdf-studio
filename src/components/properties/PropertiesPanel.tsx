/** Contextual settings: for the selection if there is one, otherwise for the active tool. */
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Copy,
  Italic,
  PencilLine,
  Trash2,
  Underline,
} from 'lucide-react'
import { rotateAboutCentre, updateAnnotations } from '../../features/annotations/annotations'
import { fitTextHeight } from '../../features/text/fit'
import { FONT_LABELS } from '../../features/text/layout'
import { deleteSelection, duplicateSelection } from '../../services/editorActions'
import { useEditorStore } from '../../stores/editorStore'
import { useUiStore, type ToolSettings } from '../../stores/uiStore'
import type { Annotation, FontFamily, MarkupStyle } from '../../types'
import { percent } from '../../utils/format'
import { IconButton } from '../IconButton'
import { toolInfo } from '../sidebar/tools'
import { ColorField, Field, Slider } from './fields'

const INK = ['#111827', '#1d4ed8', '#dc2626', '#16a34a', '#9333ea']
const MARKER = ['#fde047', '#86efac', '#f9a8d4', '#93c5fd']
const PAPER = ['#fef08a', '#bbf7d0', '#fbcfe8', '#bfdbfe', '#ffffff']

type Patch = Record<string, string | number | boolean | null>

function TextControls({
  value,
  onChange,
}: {
  value: ToolSettings['text']
  onChange: (patch: Partial<ToolSettings['text']>) => void
}) {
  return (
    <>
      <Field label="Font family">
        <select
          aria-label="Font family"
          className="input"
          value={value.fontFamily}
          onChange={(e) => onChange({ fontFamily: e.target.value as FontFamily })}
        >
          {Object.entries(FONT_LABELS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Slider label="Font size" value={value.fontSize} min={6} max={96} onChange={(fontSize) => onChange({ fontSize })} />
      <ColorField label="Font color" value={value.color} swatches={INK} onChange={(color) => onChange({ color })} />
      <Field label="Style">
        <div className="flex gap-1">
          <IconButton icon={Bold} label="Bold" active={value.bold} onClick={() => onChange({ bold: !value.bold })} />
          <IconButton icon={Italic} label="Italic" active={value.italic} onClick={() => onChange({ italic: !value.italic })} />
          <IconButton icon={Underline} label="Underline text" active={value.underline} onClick={() => onChange({ underline: !value.underline })} />
        </div>
      </Field>
      <Field label="Alignment">
        <div className="flex gap-1">
          <IconButton icon={AlignLeft} label="Align left" active={value.align === 'left'} onClick={() => onChange({ align: 'left' })} />
          <IconButton icon={AlignCenter} label="Align center" active={value.align === 'center'} onClick={() => onChange({ align: 'center' })} />
          <IconButton icon={AlignRight} label="Align right" active={value.align === 'right'} onClick={() => onChange({ align: 'right' })} />
        </div>
      </Field>
      <Field label="Background">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.background !== null}
            onChange={(e) => onChange({ background: e.target.checked ? '#fef9c3' : null })}
          />
          Fill behind text
        </label>
      </Field>
      {value.background !== null && (
        <ColorField label="Background color" value={value.background} swatches={PAPER} onChange={(background) => onChange({ background })} />
      )}
      <Slider label="Opacity" value={value.opacity} min={0.1} max={1} step={0.05} format={percent} onChange={(opacity) => onChange({ opacity })} />
    </>
  )
}

function ShapeControls({
  value,
  closed,
  onChange,
}: {
  value: ToolSettings['shape']
  closed: boolean
  onChange: (patch: Partial<ToolSettings['shape']>) => void
}) {
  return (
    <>
      <ColorField label="Border color" value={value.stroke} swatches={INK} onChange={(stroke) => onChange({ stroke })} />
      {closed && (
        <Field label="Fill">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={value.fill !== null}
              onChange={(e) => onChange({ fill: e.target.checked ? '#fecaca' : null })}
            />
            Fill shape
          </label>
        </Field>
      )}
      {closed && value.fill !== null && (
        <ColorField label="Fill color" value={value.fill} swatches={PAPER} onChange={(fill) => onChange({ fill })} />
      )}
      <Slider label="Border thickness" value={value.strokeWidth} min={1} max={20} onChange={(strokeWidth) => onChange({ strokeWidth })} />
      <Slider label="Opacity" value={value.opacity} min={0.1} max={1} step={0.05} format={percent} onChange={(opacity) => onChange({ opacity })} />
    </>
  )
}

function SelectionProperties({ selected }: { selected: Annotation[] }) {
  const first = selected[0]
  const sameKind = selected.every((a) => a.type === first.type)

  const update = (patch: Patch) => {
    const ids = selected.map((a) => a.id)
    useEditorStore.getState().commit(
      'Change properties',
      (doc) =>
        updateAnnotations(doc, ids, (a) => fitTextHeight({ ...a, ...patch } as Annotation)),
      `${Object.keys(patch).join()}:${ids.join()}`,
    )
  }

  const rotate = (rotation: number) =>
    useEditorStore
      .getState()
      .commit(
        'Rotate',
        (doc) => updateAnnotations(doc, [first.id], (a) => rotateAboutCentre(a, rotation)),
        `rotation:${first.id}`,
      )

  const opacity = (
    <Slider label="Opacity" value={first.opacity} min={0.1} max={1} step={0.05} format={percent} onChange={(v) => update({ opacity: v })} />
  )

  let controls = opacity
  if (sameKind) {
    switch (first.type) {
      case 'stroke':
        controls = (
          <>
            <ColorField label="Color" value={first.color} swatches={first.kind === 'pencil' ? INK : MARKER} onChange={(color) => update({ color })} />
            <Slider label="Stroke width" value={first.width} min={1} max={40} onChange={(width) => update({ width })} />
            {opacity}
          </>
        )
        break
      case 'line':
        controls = (
          <ShapeControls
            closed={false}
            value={{ stroke: first.color, fill: null, strokeWidth: first.width, opacity: first.opacity }}
            onChange={({ stroke, strokeWidth, opacity: value }) =>
              update({
                ...(stroke !== undefined && { color: stroke }),
                ...(strokeWidth !== undefined && { width: strokeWidth }),
                ...(value !== undefined && { opacity: value }),
              })
            }
          />
        )
        break
      case 'shape':
        controls = <ShapeControls closed value={first} onChange={update} />
        break
      case 'text':
        controls = <TextControls value={first} onChange={update} />
        break
      case 'markup':
        controls = (
          <>
            <ColorField label="Color" value={first.color} swatches={first.style === 'highlight' ? MARKER : INK} onChange={(color) => update({ color })} />
            {opacity}
          </>
        )
        break
      case 'note':
        controls = (
          <>
            <ColorField label="Note color" value={first.color} swatches={PAPER} onChange={(color) => update({ color })} />
            <Slider label="Font size" value={first.fontSize} min={6} max={48} onChange={(fontSize) => update({ fontSize })} />
            {opacity}
          </>
        )
        break
      case 'comment':
        controls = (
          <>
            <Field label="Comment">
              <p className="rounded bg-slate-100 p-2 text-sm whitespace-pre-wrap dark:bg-slate-800">
                {first.text || 'No text yet.'}
              </p>
            </Field>
            <ColorField label="Color" value={first.color} swatches={MARKER} onChange={(color) => update({ color })} />
          </>
        )
        break
    }
  }

  const typed = first.type === 'text' || first.type === 'note' || first.type === 'comment'
  const rotatable = 'rotation' in first && first.type !== 'markup' && first.type !== 'comment'
  const pageId = () =>
    Object.entries(useEditorStore.getState().doc!.annotations).find(([, list]) =>
      list.some((a) => a.id === first.id),
    )?.[0]

  return (
    <>
      <h2 className="panel-title">
        {selected.length > 1 ? `${selected.length} objects selected` : `Selected ${first.type === 'image' ? first.role : first.type}`}
      </h2>
      {controls}
      {rotatable && selected.length === 1 && (
        <Slider label="Rotation" value={Math.round(first.rotation)} min={-180} max={360} format={(v) => `${v}°`} onChange={rotate} />
      )}
      <div className="flex gap-1 border-t border-slate-200 pt-2 dark:border-slate-700">
        {typed && selected.length === 1 && (
          <IconButton
            icon={PencilLine}
            label="Edit text"
            onClick={() => useUiStore.getState().set({ editingId: first.id, editingPageId: pageId() ?? null })}
          />
        )}
        <IconButton icon={Copy} label="Duplicate selection" onClick={duplicateSelection} />
        <IconButton icon={Trash2} label="Delete selection" onClick={deleteSelection} />
      </div>
    </>
  )
}

function ToolProperties() {
  const tool = useUiStore((s) => s.tool)
  const settings = useUiStore((s) => s.settings)
  const set = useUiStore((s) => s.updateSettings)
  const info = toolInfo(tool)

  let controls = null
  switch (tool) {
    case 'pencil':
    case 'highlighter': {
      const value = settings[tool]
      controls = (
        <>
          <ColorField label="Color" value={value.color} swatches={tool === 'pencil' ? INK : MARKER} onChange={(color) => set(tool, { color })} />
          <Slider label="Stroke width" value={value.width} min={1} max={40} onChange={(width) => set(tool, { width })} />
          <Slider label="Opacity" value={value.opacity} min={0.1} max={1} step={0.05} format={percent} onChange={(opacity) => set(tool, { opacity })} />
          {tool === 'pencil' && (
            <Slider label="Smoothing" value={settings.pencil.smoothing} min={0} max={1} step={0.1} format={percent} onChange={(smoothing) => set('pencil', { smoothing })} />
          )}
        </>
      )
      break
    }
    case 'eraser':
      controls = (
        <>
          <Slider label="Eraser size" value={settings.eraser.size} min={4} max={80} onChange={(size) => set('eraser', { size })} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.eraser.partial} onChange={(e) => set('eraser', { partial: e.target.checked })} />
            Erase only the touched part of strokes
          </label>
        </>
      )
      break
    case 'text':
      controls = <TextControls value={settings.text} onChange={(patch) => set('text', patch)} />
      break
    case 'rectangle':
    case 'circle':
    case 'ellipse':
    case 'line':
    case 'arrow':
      controls = <ShapeControls closed={tool !== 'line' && tool !== 'arrow'} value={settings.shape} onChange={(patch) => set('shape', patch)} />
      break
    case 'highlightText':
    case 'underline':
    case 'strikethrough': {
      const style: MarkupStyle = tool === 'highlightText' ? 'highlight' : tool
      const value = settings.markup[style]
      controls = (
        <>
          <ColorField label="Color" value={value.color} swatches={style === 'highlight' ? MARKER : INK} onChange={(color) => set('markup', { [style]: { ...value, color } })} />
          <Slider label="Opacity" value={value.opacity} min={0.1} max={1} step={0.05} format={percent} onChange={(opacity) => set('markup', { [style]: { ...value, opacity } })} />
        </>
      )
      break
    }
    case 'note':
      controls = (
        <>
          <ColorField label="Note color" value={settings.note.color} swatches={PAPER} onChange={(color) => set('note', { color })} />
          <Slider label="Font size" value={settings.note.fontSize} min={6} max={48} onChange={(fontSize) => set('note', { fontSize })} />
        </>
      )
      break
    case 'comment':
      controls = <ColorField label="Color" value={settings.comment.color} swatches={MARKER} onChange={(color) => set('comment', { color })} />
      break
    case 'signature':
      controls = (
        <>
          <button type="button" className="btn btn-outline mb-2 w-full justify-center" onClick={() => useUiStore.getState().set({ signatureDialogOpen: true })}>
            Choose signature
          </button>
          <p className="text-xs text-slate-500">A visual signature only, not a cryptographic digital signature.</p>
        </>
      )
      break
  }

  return (
    <>
      <h2 className="panel-title">{info.label}</h2>
      <p className="mb-3 text-xs text-slate-500">{info.hint}</p>
      {controls}
    </>
  )
}

function CommentList() {
  const doc = useEditorStore((s) => s.doc!)
  const entries = doc.pages.flatMap((page, index) =>
    (doc.annotations[page.id] ?? []).flatMap((a) =>
      a.type === 'comment' || a.type === 'note' ? [{ a, page, index }] : [],
    ),
  )
  if (!entries.length) return null
  return (
    <section className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-700">
      <h2 className="panel-title">Comments and notes</h2>
      <ul className="space-y-1">
        {entries.map(({ a, page, index }) => (
          <li key={a.id}>
            <button
              type="button"
              className="w-full rounded p-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
              onClick={() => {
                useUiStore.getState().setTool('select')
                useEditorStore.getState().goToPage(page.id)
                useEditorStore.getState().select([a.id])
              }}
            >
              <span className="block text-xs text-slate-500">
                Page {index + 1} • {a.type}
              </span>
              <span className="line-clamp-3">{a.text || 'No text yet.'}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function PropertiesPanel() {
  const selectedIds = useEditorStore((s) => s.selectedIds)
  const annotations = useEditorStore((s) => s.doc!.annotations)
  const selected = selectedIds.length
    ? Object.values(annotations)
        .flat()
        .filter((a) => selectedIds.includes(a.id))
    : []

  return (
    <aside
      aria-label="Properties"
      className="w-64 shrink-0 overflow-auto border-l border-slate-200 bg-white p-3 max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:shadow-xl dark:border-slate-700 dark:bg-slate-900"
    >
      {selected.length ? <SelectionProperties selected={selected} /> : <ToolProperties />}
      <CommentList />
    </aside>
  )
}
