import type { LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes } from 'react'

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon
  /** Accessible name and tooltip. */
  label: string
  showLabel?: boolean
  active?: boolean
}

export function IconButton({ icon: Icon, label, showLabel, active, className = '', ...rest }: Props) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={`btn ${active ? 'btn-active' : ''} ${className}`}
      {...rest}
    >
      <Icon size={17} aria-hidden="true" />
      {showLabel && <span className="max-xl:hidden">{label}</span>}
    </button>
  )
}
