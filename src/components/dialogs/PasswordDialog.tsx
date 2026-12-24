import { useState } from 'react'
import { useUiStore } from '../../stores/uiStore'
import { Modal } from './Modal'

export function PasswordDialog() {
  const request = useUiStore((s) => s.passwordRequest)
  const [password, setPassword] = useState('')
  if (!request) return null

  const answer = (value: string | null) => {
    setPassword('')
    request.resolve(value)
  }

  return (
    <Modal title="This PDF is password protected" onClose={() => answer(null)}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          answer(password)
        }}
      >
        {request.wasIncorrect && (
          <p role="alert" className="mb-2 text-sm text-red-600">
            Incorrect password. Try again.
          </p>
        )}
        <label className="block text-sm">
          Password
          <input
            type="password"
            className="input mt-1 w-full"
            value={password}
            autoFocus
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <p className="mt-2 text-xs text-slate-500">The password is not stored.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn btn-outline" onClick={() => answer(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Open
          </button>
        </div>
      </form>
    </Modal>
  )
}
