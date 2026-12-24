import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, isAbsolute, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getArchitecture, writeArchitecture } from './architecture.ts'
import { writeBrief } from './brief.ts'
import { readDiff, readFileAtHead } from './code.ts'
import { recentCommits } from './commits.ts'
import { version } from './config.ts'
import { HttpError } from './errors.ts'
import { pickCommits } from './pick.ts'
import { factsFor, isAnalyzed } from './record.ts'
import type { Projects } from './projects.ts'
import type { Provider } from './provider.ts'
import type { ArchitectureInfo, Brief, Project } from './types.ts'

const dist = fileURLToPath(new URL('../dist', import.meta.url))
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
}

interface Options {
  projects: Projects
  provider: Provider
  token: string
  onActivity?: () => void
  onShutdown?: () => void
}

export function createApp({ projects, provider, token, onActivity, onShutdown }: Options): Server {
  const pending = new Map<string, Promise<Brief>>()
  const drawing = new Map<string, Promise<ArchitectureInfo>>()
  const server = createServer(async (req, res) => {
    try {
      assertLocal(req, (server.address() as AddressInfo).port)
      const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost')
      if (!pathname.startsWith('/api/')) return await sendStatic(pathname, res)

      if (!sameToken(req.headers['x-reps-token'], token)) {
        throw new HttpError(401, 'This session has expired. Run "reps" again.')
      }
      onActivity?.()
      await api(req, res, pathname, searchParams)
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error)
      const status = error instanceof HttpError ? error.status : 500
      sendJson(res, status, { error: status === 500 ? 'Something went wrong.' : (error as Error).message })
    }
  })

  async function api(req: IncomingMessage, res: ServerResponse, pathname: string, query: URLSearchParams) {
    const route = `${req.method} ${pathname}`
    if (route === 'GET /api/health') return sendJson(res, 200, { version, pid: process.pid })
    if (route === 'POST /api/shutdown') {
      res.once('finish', () => onShutdown?.())
      return sendJson(res, 200, {})
    }
    if (route === 'GET /api/provider') return sendJson(res, 200, await provider.status())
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

    const commits = pathname.match(/^\/api\/projects\/(\d+)\/commits(?:\/([0-9a-f]{40,64})\/brief)?$/)
    if (commits) {
      const project = await findProject(Number(commits[1]))
      if (!project.available) throw new HttpError(404, 'This folder is gone or is no longer a git repo.')
      const hash = commits[2]
      if (!hash && req.method === 'GET') {
        return sendJson(res, 200, pickCommits(await recentCommits(project.path)))
      }
      if (hash && req.method === 'GET') return sendJson(res, 200, projects.getBrief(project.id, hash))
      if (hash && req.method === 'POST') return sendJson(res, 200, await getOrWriteBrief(project, hash))
    }

    const code = pathname.match(/^\/api\/projects\/(\d+)\/(?:file|commits\/([0-9a-f]{40,64})\/diff)$/)
    if (code && req.method === 'GET') {
      const { path, available } = await findProject(Number(code[1]))
      if (!available) throw new HttpError(404, 'This folder is gone or is no longer a git repo.')
      return sendJson(res, 200, code[2] ? await readDiff(path, code[2]) : await readFileAtHead(path, query.get('path') ?? ''))
    }

    const architecture = pathname.match(/^\/api\/projects\/(\d+)\/architecture$/)
    if (architecture) {
      const { path, available } = await findProject(Number(architecture[1]))
      if (!available) throw new HttpError(404, 'This folder is gone or is no longer a git repo.')
      if (req.method === 'GET') return sendJson(res, 200, await getArchitecture(path))
      if (req.method === 'POST') {
        const { correction } = await readJson(req)
        if (correction !== undefined && (typeof correction !== 'string' || !correction.trim() || correction.length > 1000)) {
          throw new HttpError(400, 'Write a correction of up to 1,000 characters.')
        }
        if (drawing.has(path)) throw new HttpError(409, 'Claude is already working on this map.')
        const task = writeArchitecture(provider, path, correction?.trim())
        drawing.set(path, task)
        return sendJson(res, 200, await task.finally(() => drawing.delete(path)))
      }
    }

    const analysis = pathname.match(/^\/api\/projects\/(\d+)\/facts$/)
    if (analysis) {
      const { path, available } = await findProject(Number(analysis[1]))
      if (!available) throw new HttpError(404, 'This folder is gone or is no longer a git repo.')
      // Only POST may create the .reps folder; GET answers null until then.
      if (req.method === 'POST') return sendJson(res, 200, await factsFor(path))
      if (req.method === 'GET') return sendJson(res, 200, isAnalyzed(path) ? await factsFor(path) : null)
    }

    const id = Number(pathname.match(/^\/api\/projects\/(\d+)$/)?.[1])
    if (id && req.method === 'GET') return sendJson(res, 200, await findProject(id))
    if (id && req.method === 'DELETE') {
      projects.remove(id)
      return sendJson(res, 200, {})
    }
    throw new HttpError(404, 'Not found.')
  }

  async function findProject(id: number): Promise<Project> {
    const project = await projects.get(id)
    if (!project) throw new HttpError(404, 'Project not found.')
    return project
  }

  /** Each brief uses subscription quota, so it is saved and never requested twice at once. */
  function getOrWriteBrief({ id, path }: Project, hash: string): Promise<Brief> {
    const saved = projects.getBrief(id, hash)
    if (saved) return Promise.resolve(saved)
    const key = `${id}:${hash}`
    let task = pending.get(key)
    if (!task) {
      task = writeBrief(provider, path, hash)
        .then((brief) => {
          projects.saveBrief(id, hash, brief)
          return brief
        })
        .finally(() => pending.delete(key))
      pending.set(key, task)
    }
    return task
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
