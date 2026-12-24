/** Lazy loading of the bundled Unicode fonts, used both on screen and in exported PDFs. */
import sans from 'dejavu-fonts-ttf/ttf/DejaVuSans.ttf?url'
import sansBold from 'dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf?url'
import sansBoldItalic from 'dejavu-fonts-ttf/ttf/DejaVuSans-BoldOblique.ttf?url'
import sansItalic from 'dejavu-fonts-ttf/ttf/DejaVuSans-Oblique.ttf?url'
import mono from 'dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf?url'
import monoBold from 'dejavu-fonts-ttf/ttf/DejaVuSansMono-Bold.ttf?url'
import monoBoldItalic from 'dejavu-fonts-ttf/ttf/DejaVuSansMono-BoldOblique.ttf?url'
import monoItalic from 'dejavu-fonts-ttf/ttf/DejaVuSansMono-Oblique.ttf?url'
import serif from 'dejavu-fonts-ttf/ttf/DejaVuSerif.ttf?url'
import serifBold from 'dejavu-fonts-ttf/ttf/DejaVuSerif-Bold.ttf?url'
import serifBoldItalic from 'dejavu-fonts-ttf/ttf/DejaVuSerif-BoldItalic.ttf?url'
import serifItalic from 'dejavu-fonts-ttf/ttf/DejaVuSerif-Italic.ttf?url'
import { useEffect, useState } from 'react'
import type { FontFamily } from '../../types'
import type { Measure } from './layout'

// Order: regular, bold, italic, bold italic.
const URLS: Record<FontFamily, [string, string, string, string]> = {
  sans: [sans, sansBold, sansItalic, sansBoldItalic],
  serif: [serif, serifBold, serifItalic, serifBoldItalic],
  mono: [mono, monoBold, monoItalic, monoBoldItalic],
}

const bytesCache = new Map<string, Promise<Uint8Array>>()
const faceCache = new Map<string, Promise<void>>()
const readyFaces = new Set<string>()

export function cssFamily(family: FontFamily): string {
  return `PdfStudio-${family}`
}

export function canvasFont(
  family: FontFamily,
  bold: boolean,
  italic: boolean,
  size: number,
): string {
  return `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${size}px "${cssFamily(family)}"`
}

export function loadFontBytes(
  family: FontFamily,
  bold: boolean,
  italic: boolean,
): Promise<Uint8Array> {
  const url = URLS[family][(bold ? 1 : 0) + (italic ? 2 : 0)]
  let pending = bytesCache.get(url)
  if (!pending) {
    pending = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`Font could not be loaded (${response.status})`)
      return new Uint8Array(await response.arrayBuffer())
    })
    pending.catch(() => bytesCache.delete(url))
    bytesCache.set(url, pending)
  }
  return pending
}

function ensureFontFace(family: FontFamily, bold: boolean, italic: boolean): Promise<void> {
  const key = `${family}-${bold}-${italic}`
  let pending = faceCache.get(key)
  if (!pending) {
    pending = loadFontBytes(family, bold, italic).then(async (bytes) => {
      if (typeof FontFace === 'undefined') return
      const face = new FontFace(cssFamily(family), bytes.slice().buffer, {
        weight: bold ? 'bold' : 'normal',
        style: italic ? 'italic' : 'normal',
      })
      await face.load()
      document.fonts.add(face)
      readyFaces.add(key)
    })
    pending.catch(() => faceCache.delete(key))
    faceCache.set(key, pending)
  }
  return pending
}

/** Returns true once the face is usable on canvas; re-renders the caller when it arrives. */
export function useFontFace(family: FontFamily, bold: boolean, italic: boolean): boolean {
  const key = `${family}-${bold}-${italic}`
  const [, setLoaded] = useState('')
  useEffect(() => {
    let active = true
    ensureFontFace(family, bold, italic)
      .then(() => active && setLoaded(key))
      .catch((error: unknown) => console.error('Font loading failed', error))
    return () => {
      active = false
    }
  }, [family, bold, italic, key])
  return readyFaces.has(key)
}

let measureContext: CanvasRenderingContext2D | null | undefined

export function createMeasure(
  family: FontFamily,
  bold: boolean,
  italic: boolean,
  size: number,
): Measure {
  measureContext ??= document.createElement('canvas').getContext('2d')
  const context = measureContext
  if (!context) return (text) => text.length * size * 0.6
  const font = canvasFont(family, bold, italic, size)
  return (text) => {
    context.font = font
    return context.measureText(text).width
  }
}
