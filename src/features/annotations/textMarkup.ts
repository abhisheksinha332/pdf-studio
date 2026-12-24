/** Turns the current text selection into highlight, underline or strikethrough annotations. */
import { useEditorStore } from '../../stores/editorStore'
import { useUiStore } from '../../stores/uiStore'
import type { MarkupStyle, Rect } from '../../types'
import { clientRectToPageRect, normalizeRotation, pageGeometry } from '../../utils/coordinates'
import { mergeLineRects } from '../../utils/geometry'
import { createId } from '../../utils/ids'
import { addAnnotations } from './annotations'

/** Selected fragments grouped by page, in browser viewport coordinates. */
function selectedFragments(range: Range) {
  const root = range.commonAncestorContainer
  const nodes: Text[] = []
  if (root instanceof Text) nodes.push(root)
  else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (range.intersectsNode(node)) nodes.push(node as Text)
    }
  }
  const pages = new Map<HTMLElement, { rects: Rect[]; text: string }>()
  for (const node of nodes) {
    const page = node.parentElement?.closest('.textLayer')?.closest<HTMLElement>('[data-page-id]')
    if (!page) continue
    const start = node === range.startContainer ? range.startOffset : 0
    const end = node === range.endContainer ? range.endOffset : node.length
    if (end <= start) continue
    const part = document.createRange()
    part.setStart(node, start)
    part.setEnd(node, end)
    const entry = pages.get(page) ?? { rects: [], text: '' }
    entry.text += node.data.slice(start, end)
    for (const r of part.getClientRects()) {
      entry.rects.push({ x: r.left, y: r.top, width: r.width, height: r.height })
    }
    pages.set(page, entry)
  }
  return pages
}

export function markSelection(style: MarkupStyle): boolean {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false
  const { doc, commit } = useEditorStore.getState()
  const { zoom, settings } = useUiStore.getState()
  const added = [...selectedFragments(selection.getRangeAt(0))].flatMap(([element, found]) => {
    const page = doc?.pages.find((p) => p.id === element.dataset.pageId)
    if (!page) return []
    const geometry = pageGeometry(page, zoom)
    const bounds = element.getBoundingClientRect()
    const rects = mergeLineRects(found.rects).map((r) =>
      clientRectToPageRect(
        { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height },
        bounds,
        geometry,
      ),
    )
    if (!rects.length) return []
    return {
      pageId: page.id,
      annotation: {
        id: createId(),
        type: 'markup' as const,
        style,
        rects,
        rotation: normalizeRotation(-geometry.rotation),
        text: found.text,
        ...settings.markup[style],
      },
    }
  })
  if (!added.length) return false
  commit(`Add ${style}`, (current) =>
    added.reduce((next, a) => addAnnotations(next, a.pageId, [a.annotation]), current),
  )
  selection.removeAllRanges()
  return true
}
