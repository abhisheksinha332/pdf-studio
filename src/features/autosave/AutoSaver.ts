/** Debounced, serialised saving with an explicit status. */
import type { SaveStatus } from '../../types'

export const AUTOSAVE_DELAY = 1000

export function describeSaveError(error: unknown): string {
  const { name, inner } = (error ?? {}) as { name?: string; inner?: { name?: string } }
  if (name === 'QuotaExceededError' || inner?.name === 'QuotaExceededError') {
    return 'Browser storage is full. Download your PDF to keep your work, or delete old documents from the start screen.'
  }
  return `Your changes could not be stored in this browser: ${error instanceof Error ? error.message : String(error)}`
}

export class AutoSaver {
  private timer: ReturnType<typeof setTimeout> | undefined
  private changed = 0
  private stored = 0
  private running: Promise<void> | null = null
  private readonly save: () => Promise<void>
  private readonly onStatus: (status: SaveStatus, error?: string) => void
  private readonly delay: number

  constructor(
    save: () => Promise<void>,
    onStatus: (status: SaveStatus, error?: string) => void,
    delay = AUTOSAVE_DELAY,
  ) {
    this.save = save
    this.onStatus = onStatus
    this.delay = delay
  }

  get pending(): boolean {
    return this.changed !== this.stored
  }

  markDirty(): void {
    this.changed++
    this.onStatus('unsaved')
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), this.delay)
  }

  /** Saves now. Resolves to true when nothing is left unsaved. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer)
    while (this.running) await this.running
    if (this.pending) {
      this.running = this.write().finally(() => {
        this.running = null
      })
      await this.running
    }
    return !this.pending
  }

  reset(): void {
    clearTimeout(this.timer)
    this.changed = 0
    this.stored = 0
    this.onStatus('saved')
  }

  private async write(): Promise<void> {
    const version = this.changed
    this.onStatus('saving')
    try {
      await this.save()
      this.stored = version
      this.onStatus(this.pending ? 'unsaved' : 'saved')
    } catch (error) {
      console.error(error)
      this.onStatus('error', describeSaveError(error))
    }
  }
}
