import { create } from 'zustand'
import type { SaveStatus } from '../types'

export const SAVE_LABELS: Record<SaveStatus, string> = {
  saving: 'Saving…',
  saved: 'All changes saved',
  unsaved: 'Unsaved changes',
  error: 'Save failed',
}

interface SaveState {
  status: SaveStatus
  error: string | null
  setStatus: (status: SaveStatus, error?: string) => void
}

export const useSaveStore = create<SaveState>()((set) => ({
  status: 'saved',
  error: null,
  setStatus: (status, error) => set({ status, error: error ?? null }),
}))
