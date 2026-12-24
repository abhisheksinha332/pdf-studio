import { useId, type ReactNode } from 'react'

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mb-3" role="group" aria-label={label}>
      <div className="mb-1 text-xs font-medium text-slate-600 dark:text-slate-300">{label}</div>
      {children}
    </div>
  )
}

export function ColorField({
  label,
  value,
  swatches,
  onChange,
}: {
  label: string
  value: string
  swatches: string[]
  onChange: (color: string) => void
}) {
  return (
    <Field label={label}>
      <div className="flex flex-wrap items-center gap-1.5">
        {swatches.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={`${label} ${color}`}
            aria-pressed={value === color}
            onClick={() => onChange(color)}
            className={`size-6 rounded-full border border-slate-300 ${
              value === color ? 'ring-2 ring-blue-500 ring-offset-1' : ''
            }`}
            style={{ background: color }}
          />
        ))}
        <input
          type="color"
          aria-label={`Custom ${label.toLowerCase()}`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-7 w-9 cursor-pointer rounded border border-slate-300 bg-transparent"
        />
      </div>
    </Field>
  )
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  format = (v) => String(v),
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  format?: (value: number) => string
  onChange: (value: number) => void
}) {
  const id = useId()
  return (
    <div className="mb-3">
      <label htmlFor={id} className="mb-1 flex justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
        <span>{label}</span>
        <span>{format(value)}</span>
      </label>
      <input
        id={id}
        type="range"
        className="w-full accent-blue-600"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  )
}
