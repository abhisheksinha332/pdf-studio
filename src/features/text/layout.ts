/**
 * Text layout shared by the on-screen editor and the PDF export, so that line breaks,
 * line heights and baselines are the same in both.
 */
import type { FontFamily, TextAlign } from '../../types'

export const LINE_HEIGHT = 1.2
export const TEXT_PADDING = 4
// DejaVu (all three families) has ascender 0.928em and descender 0.236em.
const ASCENT = 0.928
const DESCENT = 0.236

export const FONT_LABELS: Record<FontFamily, string> = {
  sans: 'Sans serif (DejaVu Sans)',
  serif: 'Serif (DejaVu Serif)',
  mono: 'Monospace (DejaVu Sans Mono)',
}

export type Measure = (text: string) => number

/** Distance from the top of a line box to its baseline. */
export function baselineOffset(fontSize: number): number {
  return (fontSize * LINE_HEIGHT) / 2 + (fontSize * (ASCENT - DESCENT)) / 2
}

/** Greedy word wrap that keeps explicit newlines and splits words longer than the box. */
export function wrapText(text: string, maxWidth: number, measure: Measure): string[] {
  const lines: string[] = []
  for (const paragraph of text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')) {
    let line = ''
    for (const token of paragraph.split(/(\s+)/)) {
      if (!token) continue
      if (measure(line + token) <= maxWidth) {
        line += token
        continue
      }
      if (/^\s+$/.test(token)) {
        lines.push(line.trimEnd())
        line = ''
        continue
      }
      if (line.trim()) lines.push(line.trimEnd())
      line = ''
      for (const char of token) {
        if (line && measure(line + char) > maxWidth) {
          lines.push(line)
          line = ''
        }
        line += char
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}

export function alignedOffset(
  lineWidth: number,
  boxWidth: number,
  align: TextAlign,
): number {
  if (align === 'center') return (boxWidth - lineWidth) / 2
  if (align === 'right') return boxWidth - TEXT_PADDING - lineWidth
  return TEXT_PADDING
}

export function textBoxHeight(lineCount: number, fontSize: number): number {
  return Math.max(1, lineCount) * fontSize * LINE_HEIGHT + TEXT_PADDING * 2
}
