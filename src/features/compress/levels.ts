/** Compression settings and the messages exchanged with the worker. Kept free of PDF libraries. */

export type CompressionLevel = 'low' | 'medium' | 'high'

export interface LevelSettings {
  label: string
  description: string
  /** Images shown at a noticeably higher resolution than this are downsampled to it. */
  maxDpi: number
  jpegQuality: number
  /** Whether photo-like lossless images may be converted to JPEG. */
  lossyForLossless: boolean
  /** A JPEG that keeps its resolution is only replaced if it shrinks by at least this much. */
  minSaving: number
  /** Whether XMP metadata attached to pages and images is removed. */
  stripMetadata: boolean
}

export const LEVELS: Record<CompressionLevel, LevelSettings> = {
  low: {
    label: 'Low compression: high quality',
    description:
      'Keeps lossless images lossless and downsamples only images above 300 DPI. For detailed graphics.',
    maxDpi: 300,
    jpegQuality: 90,
    lossyForLossless: false,
    minSaving: 0.2,
    stripMetadata: false,
  },
  medium: {
    label: 'Medium compression: balanced',
    description: 'Downsamples images above 150 DPI and recompresses them at good quality.',
    maxDpi: 150,
    jpegQuality: 78,
    lossyForLossless: true,
    minSaving: 0.1,
    stripMetadata: true,
  },
  high: {
    label: 'High compression: smallest file',
    description: 'Downsamples images above 110 DPI and recompresses them strongly.',
    maxDpi: 110,
    jpegQuality: 60,
    lossyForLossless: true,
    minSaving: 0.05,
    stripMetadata: true,
  },
}

export interface CompressionProgress {
  message: string
  /** Present only when the amount of work is actually known. */
  done?: number
  total?: number
}

export interface CompressionReport {
  images: number
  optimisedImages: number
  downsampledImages: number
  /** Images left untouched, counted by reason. */
  skipped: Record<string, number>
  duplicatesRemoved: number
  signed: boolean
}

export type WorkerRequest = { bytes: Uint8Array; level: CompressionLevel }

export type WorkerResponse =
  | { type: 'progress'; progress: CompressionProgress }
  | { type: 'done'; bytes: Uint8Array; report: CompressionReport }
  | { type: 'error'; message: string }
