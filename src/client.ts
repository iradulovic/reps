import { readFileSync } from 'node:fs'
import { serverFile } from './config.ts'

/** How a running server is found: written on start, removed on exit. */
export interface ServerInfo {
  port: number
  token: string
  pid: number
}

export function readServerInfo(): ServerInfo | null {
  try {
    return JSON.parse(readFileSync(serverFile, 'utf8'))
  } catch {
    return null
  }
}

export async function call<T>(server: ServerInfo, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
    method,
    headers: { 'x-reps-token': server.token },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error)
  return data as T
}

/** Returns the running server, or null if there is none or it doesn't answer. */
export async function findServer(): Promise<(ServerInfo & { version: string }) | null> {
  const info = readServerInfo()
  if (!info) return null
  try {
    const health = await call<{ version: string; pid: number }>(info, 'GET', '/api/health')
    return health.pid === info.pid ? { ...info, version: health.version } : null
  } catch {
    return null
  }
}
