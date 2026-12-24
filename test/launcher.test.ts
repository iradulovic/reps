import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

// Runs the real CLI and server against a throwaway home folder.
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'reps-')))
const env = { ...process.env, REPS_HOME: join(dir, 'home'), REPS_PORT: '0' }
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const reps = (cwd: string, ...args: string[]) =>
  promisify(execFile)(process.execPath, [cli, ...args], { cwd, env })

const repo = join(dir, 'my repo')
const sub = join(repo, 'src')
const file = join(sub, 'a.txt')
const plain = join(dir, 'plain')
mkdirSync(sub, { recursive: true })
mkdirSync(plain)
writeFileSync(file, 'hello')
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' })
git('init', '-b', 'main')
git('add', '.')
git('-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'First')

const info = () => JSON.parse(readFileSync(join(env.REPS_HOME, 'server.json'), 'utf8'))
const get = (path: string, headers: Record<string, string>) =>
  new Promise<{ status: number; body: any }>((resolve, reject) => {
    request({ host: '127.0.0.1', port: info().port, path, headers }, async (res) => {
      let text = ''
      for await (const chunk of res) text += chunk
      resolve({ status: res.statusCode!, body: JSON.parse(text) })
    }).on('error', reject).end()
  })

after(async () => {
  await reps(dir, '--stop')
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

test('opens a repo from ".", a subfolder or a file as one project on one server', async () => {
  const first = await reps(repo, '.', '--no-open')
  const { pid, token } = info()
  assert.match(first.stdout, /#\/projects\/1\?token=/)

  await reps(dir, sub, '--no-open')
  await reps(sub, 'a.txt', '--no-open')
  assert.equal(info().pid, pid)

  const { body } = await get('/api/projects', { 'x-reps-token': token })
  assert.equal(body.length, 1)
  assert.equal(body[0].path, repo)
  assert.equal(body[0].branch, 'main')
  assert.equal(body[0].lastCommit.subject, 'First')
})

test('explains paths it cannot open', async () => {
  await assert.rejects(reps(plain, '.', '--no-open'), /Not a git repo/)
  await assert.rejects(reps(dir, 'nope', '--no-open'), /Path not found/)
})

test('rejects missing tokens, foreign hosts and foreign origins', async () => {
  const auth = { 'x-reps-token': info().token }
  assert.equal((await get('/api/projects', {})).status, 401)
  assert.equal((await get('/api/projects', { ...auth, host: 'evil.example' })).status, 403)
  assert.equal((await get('/api/projects', { ...auth, origin: 'https://evil.example' })).status, 403)
  assert.equal((await get('/..%5cpackage.json', {})).status, 404)
})

test('keeps recent projects across restarts and reports missing folders', async () => {
  assert.match((await reps(dir, '--stop')).stdout, /stopped/)
  rmSync(repo, { recursive: true, force: true })
  await reps(dir, '--no-open')
  const { body } = await get('/api/projects', { 'x-reps-token': info().token })
  assert.equal(body.length, 1)
  assert.equal(body[0].available, false)
})
