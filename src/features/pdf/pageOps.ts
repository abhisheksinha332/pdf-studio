/** Pure page manipulation. Annotations follow their page. */
import type { EditorDocument, EditorPage } from '../../types'
import { normalizeRotation, totalRotation } from '../../utils/coordinates'
import { createId } from '../../utils/ids'

export const A4 = { width: 595.28, height: 841.89 }

export function createBlankPage(like?: EditorPage): EditorPage {
  // A new page matches the neighbouring page as it is currently displayed.
  const sideways = like ? totalRotation(like) % 180 !== 0 : false
  const width = like ? (sideways ? like.box.height : like.box.width) : A4.width
  const height = like ? (sideways ? like.box.width : like.box.height) : A4.height
  return {
    id: createId(),
    source: null,
    box: { x: 0, y: 0, width, height },
    baseRotation: 0,
    rotation: 0,
    userUnit: like?.userUnit ?? 1,
  }
}

export function addBlankPage(
  doc: EditorDocument,
  afterPageId?: string,
): { doc: EditorDocument; pageId: string } {
  const found = doc.pages.findIndex((page) => page.id === afterPageId)
  const index = found < 0 ? doc.pages.length - 1 : found
  const page = createBlankPage(doc.pages[index])
  const pages = [...doc.pages]
  pages.splice(index + 1, 0, page)
  return { doc: { ...doc, pages }, pageId: page.id }
}

/** Deletes the given pages. A document always keeps at least one page. */
export function deletePages(doc: EditorDocument, pageIds: readonly string[]): EditorDocument {
  const doomed = new Set(pageIds)
  const pages = doc.pages.filter((page) => !doomed.has(page.id))
  if (!pages.length || pages.length === doc.pages.length) return doc
  const annotations = { ...doc.annotations }
  for (const id of doomed) delete annotations[id]
  return { pages, annotations }
}

export function duplicatePages(doc: EditorDocument, pageIds: readonly string[]): EditorDocument {
  const wanted = new Set(pageIds)
  const annotations = { ...doc.annotations }
  const pages = doc.pages.flatMap((page) => {
    if (!wanted.has(page.id)) return [page]
    const copy = { ...page, id: createId() }
    const own = doc.annotations[page.id]
    if (own) annotations[copy.id] = own.map((a) => ({ ...a, id: createId() }))
    return [page, copy]
  })
  return pages.length === doc.pages.length ? doc : { pages, annotations }
}

export function rotatePages(
  doc: EditorDocument,
  pageIds: readonly string[],
  degrees: number,
): EditorDocument {
  const wanted = new Set(pageIds)
  if (!doc.pages.some((page) => wanted.has(page.id))) return doc
  const pages = doc.pages.map((page) =>
    wanted.has(page.id)
      ? { ...page, rotation: normalizeRotation(page.rotation + degrees) }
      : page,
  )
  return { ...doc, pages }
}

/** Moves pages (keeping their relative order) so they start before `toIndex`. */
export function movePages(
  doc: EditorDocument,
  pageIds: readonly string[],
  toIndex: number,
): EditorDocument {
  const wanted = new Set(pageIds)
  const moving = doc.pages.filter((page) => wanted.has(page.id))
  if (!moving.length) return doc
  const staying = doc.pages.filter((page) => !wanted.has(page.id))
  const insertAt = doc.pages.slice(0, toIndex).filter((page) => !wanted.has(page.id)).length
  const pages = [...staying.slice(0, insertAt), ...moving, ...staying.slice(insertAt)]
  return pages.every((page, i) => page === doc.pages[i]) ? doc : { ...doc, pages }
}
