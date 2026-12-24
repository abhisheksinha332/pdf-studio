/** Tool choice, tool settings and view preferences. */
import { create } from 'zustand'
import type {
  CommentAnnotation,
  EditorTool,
  FitMode,
  MarkupStyle,
  PendingStamp,
  ShapeAnnotation,
  TextAnnotation,
  ViewMode,
} from '../types'
import { clampZoom } from '../utils/coordinates'

export interface ToolSettings {
  pencil: { color: string; width: number; opacity: number; smoothing: number }
  highlighter: { color: string; width: number; opacity: number }
  eraser: { size: number; partial: boolean }
  text: Pick<
    TextAnnotation,
    | 'fontFamily'
    | 'fontSize'
    | 'color'
    | 'bold'
    | 'italic'
    | 'underline'
    | 'align'
    | 'background'
    | 'opacity'
  >
  shape: Pick<ShapeAnnotation, 'stroke' | 'fill' | 'strokeWidth' | 'opacity'>
  markup: Record<MarkupStyle, { color: string; opacity: number }>
  note: { color: string; fontSize: number }
  comment: Pick<CommentAnnotation, 'color'>
}

export type Theme = 'light' | 'dark'

export interface UiState {
  tool: EditorTool
  settings: ToolSettings
  zoom: number
  fitMode: FitMode
  viewMode: ViewMode
  theme: Theme
  sidebarTab: 'pages' | 'tools'
  leftOpen: boolean
  rightOpen: boolean
  /** Text, note or comment currently being typed. */
  editingId: string | null
  /** Its page stays mounted while typing, even if scrolled away. */
  editingPageId: string | null
  stamp: PendingStamp | null
  signatureDialogOpen: boolean
  compressOpen: boolean
  busy: { message: string; progress?: number } | null
  passwordRequest: { wasIncorrect: boolean; resolve: (password: string | null) => void } | null

  setTool: (tool: EditorTool) => void
  updateSettings: <K extends keyof ToolSettings>(key: K, patch: Partial<ToolSettings[K]>) => void
  setZoom: (zoom: number, fitMode?: FitMode) => void
  set: (patch: Partial<UiState>) => void
  toggleTheme: () => void
}

function initialTheme(): Theme {
  const stored = globalThis.localStorage?.getItem('pdf-studio:theme')
  if (stored === 'light' || stored === 'dark') return stored
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export const defaultSettings: ToolSettings = {
  pencil: { color: '#1d4ed8', width: 2, opacity: 1, smoothing: 0.6 },
  highlighter: { color: '#fde047', width: 14, opacity: 0.45 },
  eraser: { size: 16, partial: true },
  text: {
    fontFamily: 'sans',
    fontSize: 16,
    color: '#111827',
    bold: false,
    italic: false,
    underline: false,
    align: 'left',
    background: null,
    opacity: 1,
  },
  shape: { stroke: '#dc2626', fill: null, strokeWidth: 2, opacity: 1 },
  markup: {
    highlight: { color: '#fde047', opacity: 0.45 },
    underline: { color: '#16a34a', opacity: 1 },
    strikethrough: { color: '#dc2626', opacity: 1 },
  },
  note: { color: '#fef08a', fontSize: 12 },
  comment: { color: '#f59e0b' },
}

const wide = () => (globalThis.innerWidth ?? 1280) >= 1100

export const useUiStore = create<UiState>()((set, get) => ({
  tool: 'select',
  settings: defaultSettings,
  zoom: 1,
  fitMode: 'width',
  viewMode: 'continuous',
  theme: initialTheme(),
  sidebarTab: 'tools',
  leftOpen: true,
  rightOpen: wide(),
  editingId: null,
  editingPageId: null,
  stamp: null,
  signatureDialogOpen: false,
  compressOpen: false,
  busy: null,
  passwordRequest: null,

  setTool: (tool) => set({ tool, stamp: null }),
  updateSettings: (key, patch) =>
    set((state) => ({
      settings: { ...state.settings, [key]: { ...state.settings[key], ...patch } },
    })),
  setZoom: (zoom, fitMode = null) => set({ zoom: clampZoom(zoom), fitMode }),
  set: (patch) => set(patch),
  toggleTheme: () => {
    const theme = get().theme === 'dark' ? 'light' : 'dark'
    globalThis.localStorage?.setItem('pdf-studio:theme', theme)
    set({ theme })
  },
}))
