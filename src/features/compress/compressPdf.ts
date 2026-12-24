/**
 * The compression engine. It edits the PDF's objects in place, so text, fonts, vector
 * graphics, links and annotations are carried over; pages are never rasterised.
 */
import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFInvalidObject,
  PDFName,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from 'pdf-lib'
import { collectGarbage } from '../export/arrangePages'
import { optimiseImages } from './images'
import { LEVELS, type CompressionLevel, type CompressionProgress, type CompressionReport } from './levels'
import { findPlacements } from './placements'
import { decodeStream, deflate, filterNames } from './streams'

const key = (value: string) => PDFName.of(value)
const LOSSLESS_FILTERS = ['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode']

function rawStreams(doc: PDFDocument): [PDFRef, PDFRawStream][] {
  return doc.context
    .enumerateIndirectObjects()
    .filter((entry): entry is [PDFRef, PDFRawStream] => entry[1] instanceof PDFRawStream)
}

function dictOf(object: PDFObject): PDFDict | null {
  if (object instanceof PDFDict) return object
  return object instanceof PDFStream ? object.dict : null
}

/** Removes data that viewers do not need: thumbnails, editor private data and, optionally, XMP. */
function stripExtras(doc: PDFDocument, stripMetadata: boolean) {
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    const dict = dictOf(object)
    // Document-level metadata stays: it holds the title and any PDF/A declaration.
    if (!dict || dict === doc.catalog) continue
    dict.delete(key('PieceInfo'))
    if (dict.get(key('Type')) === key('Page')) dict.delete(key('Thumb'))
    if (stripMetadata) dict.delete(key('Metadata'))
  }
}

/** XObjects, font programs and colour profiles can safely be shared. */
function sharable(doc: PDFDocument): Set<PDFRef> {
  const refs = new Set<PDFRef>()
  const add = (value: PDFObject | undefined) => {
    if (value instanceof PDFRef) refs.add(value)
  }
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    const dict = dictOf(object)
    if (dict) {
      const subtype = dict.get(key('Subtype'))
      if (subtype === key('Image') || subtype === key('Form')) refs.add(ref)
      for (const entry of ['FontFile', 'FontFile2', 'FontFile3', 'ToUnicode']) add(dict.get(key(entry)))
    } else if (object instanceof PDFArray && object.size() > 1 && object.get(0) === key('ICCBased')) {
      add(object.get(1))
    }
  }
  return refs
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

function replaceRefs(object: PDFObject, replacements: Map<PDFObject, PDFRef>) {
  if (object instanceof PDFStream) replaceRefs(object.dict, replacements)
  else if (object instanceof PDFDict) {
    for (const [name, value] of object.entries()) {
      const target = replacements.get(value)
      if (target) object.set(name, target)
      else replaceRefs(value, replacements)
    }
  } else if (object instanceof PDFArray) {
    for (const [i, value] of object.asArray().entries()) {
      const target = replacements.get(value)
      if (target) object.set(i, target)
      else replaceRefs(value, replacements)
    }
  }
}

/** Merges byte-identical resources. Repeats, because merging a soft mask can unify images. */
function deduplicate(doc: PDFDocument): number {
  let removed = 0
  for (let pass = 0; pass < 3; pass++) {
    const candidates = sharable(doc)
    const seen = new Map<string, [PDFRef, PDFRawStream][]>()
    const replacements = new Map<PDFObject, PDFRef>()
    for (const [ref, stream] of rawStreams(doc)) {
      const { dict } = stream
      // Structure tree keys tie an object to one place in a tagged PDF.
      if (!candidates.has(ref) || dict.has(key('StructParent')) || dict.has(key('StructParents'))) continue
      const signature = `${stream.contents.length} ${dict
        .entries()
        .filter(([name]) => name !== key('Length'))
        .map(([name, value]) => `${name} ${value}`)
        .sort()
        .join()}`
      const group = seen.get(signature) ?? []
      const match = group.find(([, other]) => sameBytes(stream.contents, other.contents))
      if (match) replacements.set(ref, match[0])
      else seen.set(signature, [...group, [ref, stream]])
    }
    if (!replacements.size) break
    for (const [, object] of doc.context.enumerateIndirectObjects()) replaceRefs(object, replacements)
    for (const ref of replacements.keys()) doc.context.delete(ref as PDFRef)
    removed += replacements.size
  }
  return removed
}

/** Compresses uncompressed or weakly compressed streams without changing their contents. */
function recompressStreams(doc: PDFDocument) {
  for (const [ref, stream] of rawStreams(doc)) {
    const { dict } = stream
    const filters = filterNames(dict)
    if (
      dict.get(key('Subtype')) === key('Image') ||
      // XMP must stay readable as plain text.
      dict.get(key('Type')) === key('Metadata') ||
      dict.has(key('F')) ||
      !filters.every((f) => LOSSLESS_FILTERS.includes(f)) ||
      // Predictor data is already well packed; decoding it would inflate it.
      dict.has(key('DecodeParms')) ||
      stream.contents.length < 64
    ) continue
    const data = filters.length ? decodeStream(stream) : stream.contents
    if (!data) continue
    const packed = deflate(data)
    if (packed.length >= stream.contents.length) continue
    const next = dict.clone(doc.context)
    next.set(key('Filter'), key('FlateDecode'))
    doc.context.assign(ref, PDFRawStream.of(next, packed))
  }
}

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    doc.getPageCount()
    return doc
  } catch (error) {
    if (error instanceof RangeError) throw error
    // pdf-lib's error classes do not survive `instanceof`, so the message is checked too.
    if (error instanceof EncryptedPDFError || /encrypted/i.test(String(error))) {
      throw new Error('This PDF is password-protected or encrypted and cannot be compressed.', { cause: error })
    }
    throw new Error('This PDF is damaged or uses a structure that cannot be compressed.', { cause: error })
  }
}

export async function compressPdf(
  bytes: Uint8Array,
  level: CompressionLevel,
  onProgress: (progress: CompressionProgress) => void = () => undefined,
): Promise<{ bytes: Uint8Array; report: CompressionReport }> {
  const settings = LEVELS[level]
  onProgress({ message: 'Reading the document' })
  const doc = await load(bytes)
  const signed = doc.context
    .enumerateIndirectObjects()
    .some(([, object]) => dictOf(object)?.has(key('ByteRange')))

  onProgress({ message: 'Removing unused data' })
  stripExtras(doc, settings.stripMetadata)
  // References inside an object pdf-lib could not parse are invisible to it, so in that
  // case nothing is deleted as "unused".
  const parsedFully = !doc.context
    .enumerateIndirectObjects()
    .some(([, object]) => object instanceof PDFInvalidObject)
  const removeUnused = () => parsedFully && collectGarbage(doc)
  removeUnused()
  const duplicatesRemoved = deduplicate(doc)

  onProgress({ message: 'Analysing images' })
  const placements = findPlacements(doc)
  const images = await optimiseImages(doc, settings, placements, (done, total) => {
    if (total) onProgress({ message: 'Optimising images', done, total })
  })

  onProgress({ message: 'Optimising document structure' })
  recompressStreams(doc)
  removeUnused()
  const output = await doc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  })
  return { bytes: output, report: { ...images, duplicatesRemoved, signed } }
}
