export interface SizeComparison {
  saved: number
  percent: number
  reduced: boolean
}

/** Returns null when either size is unusable, so that no percentage is ever invented. */
export function compareSizes(original: number, compressed: number): SizeComparison | null {
  if (![original, compressed].every((size) => Number.isFinite(size) && size > 0)) return null
  const saved = original - compressed
  return { saved, percent: (saved / original) * 100, reduced: saved > 0 }
}
