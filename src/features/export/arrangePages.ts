/**
 * Rebuilds the page tree of a pdf-lib document to match the editor's page list.
 * Pages are moved rather than copied into a new file, so outlines, links, forms and
 * metadata survive. Removed pages are purged so their content is not left in the file.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFPage,
  PDFPageLeaf,
  PDFRef,
  PDFStream,
} from 'pdf-lib'
import type { EditorPage } from '../../types'
import { totalRotation } from '../../utils/coordinates'

const INHERITABLE = ['Resources', 'MediaBox', 'CropBox', 'Rotate']

function copyArray(doc: PDFDocument, node: PDFDict, key: string) {
  const value = node.lookup(PDFName.of(key))
  if (value instanceof PDFArray) {
    node.set(PDFName.of(key), doc.context.obj(value.asArray()))
  }
}

/** A second page sharing content streams, but safe to modify independently. */
function clonePage(doc: PDFDocument, leaf: PDFPageLeaf): PDFPageLeaf {
  const clone = leaf.clone(doc.context) as PDFPageLeaf
  copyArray(doc, clone, 'Annots')
  copyArray(doc, clone, 'Contents')
  const resources = clone.lookup(PDFName.of('Resources'))
  if (resources instanceof PDFDict) {
    const own = resources.clone(doc.context)
    for (const key of ['XObject', 'Font', 'ExtGState']) {
      const entry = own.lookup(PDFName.of(key))
      if (entry instanceof PDFDict) own.set(PDFName.of(key), entry.clone(doc.context))
    }
    clone.set(PDFName.of('Resources'), own)
  }
  return clone
}

/** Deletes objects that nothing in the document refers to any more. */
export function collectGarbage(doc: PDFDocument) {
  const { context } = doc
  const reached = new Set<PDFRef>()
  const queue: (PDFObject | undefined)[] = [context.trailerInfo.Root, context.trailerInfo.Info]
  while (queue.length) {
    const object = queue.pop()
    if (object instanceof PDFRef) {
      if (reached.has(object)) continue
      reached.add(object)
      queue.push(context.lookup(object))
    } else if (object instanceof PDFDict) {
      for (const [, value] of object.entries()) queue.push(value)
    } else if (object instanceof PDFArray) {
      for (const value of object.asArray()) queue.push(value)
    } else if (object instanceof PDFStream) {
      queue.push(object.dict)
    }
  }
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reached.has(ref)) context.delete(ref)
  }
}

/** Returns one pdf-lib page per editor page, in order, with rotation applied. */
export function arrangePages(doc: PDFDocument, pages: EditorPage[]): PDFPage[] {
  const { context } = doc
  const originals = doc.getPages()
  const unchanged =
    pages.length === originals.length && pages.every((page, i) => page.source === i)

  let result: PDFPage[]
  if (unchanged) {
    result = originals
  } else {
    const rootRef = doc.catalog.get(PDFName.of('Pages')) as PDFRef
    for (const { node } of originals) {
      for (const key of INHERITABLE) {
        const name = PDFName.of(key)
        const inherited = node.getInheritableAttribute(name)
        if (inherited && !node.get(name)) node.set(name, inherited)
      }
    }
    const used = new Set<number>()
    result = pages.map((page) => {
      let leaf: PDFPageLeaf
      let ref: PDFRef
      if (page.source === null) {
        leaf = PDFPageLeaf.withContextAndParent(context, rootRef)
        const { x, y, width, height } = page.box
        leaf.set(PDFName.of('MediaBox'), context.obj([x, y, x + width, y + height]))
        if (page.userUnit !== 1) leaf.set(PDFName.of('UserUnit'), PDFNumber.of(page.userUnit))
        ref = context.register(leaf)
      } else {
        const original = originals[page.source]
        if (!original) throw new Error('A page no longer matches the original document.')
        if (used.has(page.source)) {
          leaf = clonePage(doc, original.node)
          ref = context.register(leaf)
        } else {
          used.add(page.source)
          leaf = original.node
          ref = original.ref
        }
      }
      leaf.set(PDFName.of('Parent'), rootRef)
      return PDFPage.of(leaf, ref, doc)
    })

    const root = doc.catalog.Pages()
    root.set(PDFName.of('Kids'), context.obj(result.map((page) => page.ref)))
    root.set(PDFName.of('Count'), PDFNumber.of(result.length))
    originals.forEach((original, i) => {
      if (!used.has(i)) context.delete(original.ref)
    })
    collectGarbage(doc)
  }

  result.forEach((page, i) => {
    page.node.set(PDFName.of('Rotate'), PDFNumber.of(totalRotation(pages[i])))
  })
  return result
}
