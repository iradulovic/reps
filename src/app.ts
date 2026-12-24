import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, isAbsolute, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { version } from './config.ts'
import type { Projects } from './projects.ts'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

interface Options {
  projects: Projects
  token: string
  onActivity?: () => void
  onShutdown?: () => void
}

export function createApp({ projects, token, onActivity, onShutdown }: Options): Server {
  const server = createServer(async (req, res) => {
    try {
      assertLocal(req, (server.address() as AddressInfo).port)
      const { pathname } = new URL(req.url ?? '/', 'http://localhost')
      if (!pathname.startsWith('/api/')) return await sendStatic(pathname, res)

      if (!sameToken(req.headers['x-reps-token'], token)) {
        throw new HttpError(401, 'This session has expired. Run "reps" again.')
      }
      onActivity?.()
      await api(req, res, pathname)
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error)
      const status = error instanceof HttpError ? error.status : 500
      sendJson(res, status, { error: status === 500 ? 'Something went wrong.' : (error as Error).message })
    }
  })

  async function api(req: IncomingMessage, res: ServerResponse, pathname: string) {
    const route = `${req.method} ${pathname}`
    if (route === 'GET /api/health') return sendJson(res, 200, { version, pid: process.pid })
    if (route === 'POST /api/shutdown') {
      res.once('finish', () => onShutdown?.())
      return sendJson(res, 200, {})
    }
    if (route === 'GET /api/projects') return sendJson(res, 200, await projects.list())
    if (route === 'POST /api/projects') {
      const { path } = await readJson(req)
      if (typeof path !== 'string' || !isAbsolute(path)) {
        throw new HttpError(400, 'Enter the full path to a folder.')
      }
      const project = await projects.open(path).catch((error: Error) => {
        throw new HttpError(400, error.message)
      })
      return sendJson(res, 200, project)
    }

    const id = Number(pathname.match(/^\/api\/projects\/(\d+)$/)?.[1])
    if (id && req.method === 'GET') {
      const project = await projects.get(id)
      if (!project) throw new HttpError(404, 'Project not found.')
      return sendJson(res, 200, project)
    }
    if (id && req.method === 'DELETE') {
      projects.remove(id)
      return sendJson(res, 200, {})
    }
    throw new HttpError(404, 'Not found.')
  }

  return server
}

/** Blocks other websites, including ones that point their own domain at 127.0.0.1. */
function assertLocal(req: IncomingMessage, port: number) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
  const { host, origin } = req.headers
  if (!host || !hosts.includes(host) || (origin && !hosts.some((h) => origin === `http://${h}`))) {
    throw new HttpError(403, 'Forbidden.')
  }
}

function sameToken(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false
  const hash = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(hash(given), hash(expected))
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 64 * 1024) throw new HttpError(413, 'Request is too large.')
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body && typeof body === 'object') return body
  } catch {}
  throw new HttpError(400, 'Expected a JSON object.')
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function sendStatic(pathname: string, res: ServerResponse) {
  const file = join(dist, pathname === '/' ? 'index.html' : pathname)
  if (!file.startsWith(dist + sep)) throw new HttpError(404, 'Not found.')
  const content = await readFile(file).catch(() => {
    throw new HttpError(404, pathname === '/' ? 'The UI is not built. Run "npm run build".' : 'Not found.')
  })
  res.writeHead(200, {
    'content-type': contentTypes[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  res.end(content)
}
