import { useSyncExternalStore } from 'react'

const KEY = 'reps-token'

/** Moves the token out of the address bar; sessionStorage keeps it across reloads. */
function takeToken() {
  const [path, query] = location.hash.slice(1).split('?')
  const token = new URLSearchParams(query).get('token')
  if (!token) return
  sessionStorage.setItem(KEY, token)
  history.replaceState(null, '', `#${path}`)
}
takeToken()

export function useRoute(): string {
  return useSyncExternalStore(
    (notify) => {
      const onChange = () => { takeToken(); notify() }
      addEventListener('hashchange', onChange)
      return () => removeEventListener('hashchange', onChange)
    },
    () => location.hash.slice(1).split('?')[0] || '/',
  )
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'x-reps-token': sessionStorage.getItem(KEY) ?? '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new Error('Reps is not running. Run "reps" in a terminal to start it.')
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error)
  return data as T
}

// Keeps the server awake while a tab is open.
setInterval(() => void api('GET', '/health').catch(() => {}), 60_000)
