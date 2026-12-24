import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'reps-')))
process.env.REPS_HOME = join(dir, 'home')
const { createApp } = await import('../src/app.ts')
const { readStatus, subscriptionEnv } = await import('../src/claude.ts')
const { redact } = await import('../src/commits.ts')
const { Projects } = await import('../src/projects.ts')

const repo = join(dir, 'repo')
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' })
const commit = (subject: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text)
  git('add', '.')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', subject)
}
execFileSync('git', ['init', '-b', 'main', repo], { stdio: 'pipe' })

const prompts: string[] = []
const brief = { goal: 'g', context: 'c', constraints: ['x'], questions: ['y'] }
const provider = {
  status: async () => ({ name: 'Fake', ready: true, detail: '' }),
  async ask<T>({ prompt }: { prompt: string }) {
    prompts.push(prompt)
    return brief as T
  },
}
const projects = new Projects(':memory:')
const { id } = await projects.open(repo)
const server = createApp({ projects, provider, token: 't' })
await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
const api = async (method: string, path: string) => {
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/projects/${id}${path}`
  const res = await fetch(url, { method, headers: { 'x-reps-token': 't' } })
  return { status: res.status, body: await res.json() as any }
}

after(() => {
  server.close()
  server.closeAllConnections()
  projects.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

test('lists commits, writes a brief once and keeps secrets out of the prompt', async () => {
  assert.deepEqual((await api('GET', '/commits')).body, [])

  commit('Add ünïcode', { 'a file.ts': 'export const visible = 1\n', '.env': 'HIDDEN=1\n', 'package-lock.json': '{"noise":1}\n' })
  commit('Bump lockfile', { 'package-lock.json': '{"noise":2}\n' })
  const { body: commits } = await api('GET', '/commits')
  assert.deepEqual(commits.map((c: any) => c.subject), ['Bump lockfile', 'Add ünïcode'])
  assert.deepEqual(commits[1].files.find((f: any) => f.path === 'a file.ts'), { path: 'a file.ts', added: 1, deleted: 0 })

  const path = `/commits/${commits[1].hash}/brief`
  assert.equal((await api('GET', path)).body, null)
  const both = await Promise.all([api('POST', path), api('POST', path)])
  assert.deepEqual(both.map((r) => r.body), [brief, brief])
  assert.deepEqual((await api('GET', path)).body, brief)
  assert.equal(prompts.length, 1)
  assert.match(prompts[0], /visible = 1/)
  assert.doesNotMatch(prompts[0], /HIDDEN|noise/)

  assert.equal((await api('POST', `/commits/${commits[0].hash}/brief`)).status, 422)
  assert.equal(prompts.length, 1)
})

test('redacts common secrets and leaves ordinary code alone', () => {
  const key = 'ghp_' + 'a'.repeat(36)
  assert.equal(redact(`x ${key} y`), 'x [redacted] y')
  assert.equal(redact('password: "hunter22"'), 'password: "[redacted]"')
  assert.equal(redact('postgres://me:pw123@db/x'), 'postgres://me:[redacted]@db/x')
  assert.equal(redact('const token = readToken()'), 'const token = readToken()')
})

test('only runs Claude on a subscription login', () => {
  const env = { PATH: 'p', ANTHROPIC_API_KEY: 'k', anthropic_auth_token: 'k', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CONFIG_DIR: 'd' }
  assert.deepEqual(subscriptionEnv(env), { PATH: 'p', CLAUDE_CONFIG_DIR: 'd' })

  const ready = (auth: object) => readStatus(JSON.stringify(auth)).ready
  const subscription = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'pro' }
  assert.equal(ready(subscription), true)
  assert.equal(ready({ ...subscription, authMethod: 'api_key' }), false)
  assert.equal(ready({ ...subscription, apiProvider: 'bedrock' }), false)
  assert.equal(ready({ loggedIn: false }), false)
  assert.equal(readStatus('oops').ready, false)
})
