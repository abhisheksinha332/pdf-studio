import { useEditorStore } from '../../stores/editorStore'
import { useUiStore } from '../../stores/uiStore'
import type { EditorTool } from '../../types'
import { PagesPanel } from './PagesPanel'
import { TOOL_GROUPS } from './tools'

/** Picks a tool; signature and image also ask for the picture to place. */
function chooseTool(tool: EditorTool, pickImage: () => void) {
  useUiStore.getState().setTool(tool)
  useEditorStore.getState().select([])
  if (tool === 'signature') useUiStore.getState().set({ signatureDialogOpen: true })
  if (tool === 'image') pickImage()
}

export function Sidebar({ pickImage }: { pickImage: () => void }) {
  const tab = useUiStore((s) => s.sidebarTab)
  const active = useUiStore((s) => s.tool)

  return (
    <aside
      aria-label="Pages and tools"
      className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:shadow-xl dark:border-slate-700 dark:bg-slate-900"
    >
      <div role="tablist" className="grid grid-cols-2 gap-1 border-b border-slate-200 p-1.5 dark:border-slate-700">
        {(['tools', 'pages'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`btn justify-center capitalize ${tab === id ? 'btn-active' : ''}`}
            onClick={() => useUiStore.getState().set({ sidebarTab: id })}
          >
            {id}
          </button>
        ))}
      </div>
      {tab === 'pages' ? (
        <PagesPanel />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {TOOL_GROUPS.map((group) => (
            <section key={group.title} className="mb-3">
              <h2 className="panel-title">{group.title}</h2>
              <div className="grid grid-cols-2 gap-1">
                {group.tools.map(({ id, label, icon: Icon, hint }) => (
                  <button
                    key={id}
                    type="button"
                    title={`${label}: ${hint}`}
                    aria-label={label}
                    aria-pressed={active === id}
                    className={`btn flex-col gap-1 py-2 text-xs ${active === id ? 'btn-active' : ''}`}
                    onClick={() => chooseTool(id, pickImage)}
                  >
                    <Icon size={18} aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </aside>
  )
}
