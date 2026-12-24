import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { checkMap, getArchitecture, writeArchitecture } from '../src/architecture.ts'
import { isExcluded } from '../src/commits.ts'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'reps-')))
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe', encoding: 'utf8' })
const commit = (files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  git('add', '-A')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'x')
}
git('init', '-b', 'main')
const component = (id: string, kind: string, paths: string[] = []) =>
  ({ id, name: id, kind, technology: '', boundary: 'B', responsibility: '', paths })
const answer = {
  summary: 's',
  components: [component('api', 'service', ['src/api/']), component('web', 'frontend', ['src/web.ts', 'made/up']), component('db', 'datastore')],
  connections: [
    { from: 'web', to: 'api', label: 'calls', evidence: ['src/web.ts', 'nope.ts'] },
    { from: 'api', to: 'ghost', label: 'x', evidence: [] },
    { from: 'api', to: 'db', label: 'reads', evidence: [] },
  ],
  flows: [{ name: 'Load', steps: [{ from: 'web', to: 'api', text: '1' }, { from: 'web', to: 'db', text: 'no such link' }, { from: 'api', to: 'web', text: '2' }] }],
  conflicts: [], unsure: [],
}

test('drops anything the AI made up', () => {
  const map = checkMap(answer, ['src/api/a.ts', 'src/web.ts'])
  assert.deepEqual(map.components.map((c) => c.paths), [['src/api'], ['src/web.ts'], []])
  assert.deepEqual(map.connections.map((c) => [c.from, c.to, c.evidence]), [['web', 'api', ['src/web.ts']], ['api', 'db', []]])
  assert.deepEqual(map.flows[0].steps.map((s) => s.text), ['1', '2'])
  assert.deepEqual(checkMap('nonsense', []).components, [])
})

test('recognises files and folders that must not be sent', () => {
  for (const path of ['.env.local', 'a/secrets/x.json', 'deploy/prod.PEM', 'pnpm-lock.yaml']) assert.equal(isExcluded(path), true, path)
  for (const path of ['src/env.ts', 'src/keyboard.ts', 'README.md']) assert.equal(isExcluded(path), false, path)
})

test('writes a map, notices what changed and applies corrections', async () => {
  const prompts: string[] = []
  const provider = {
    status: async () => ({ name: 'Fake', ready: true, detail: '' }),
    ask: async <T>({ prompt }: { prompt: string }) => { prompts.push(prompt); return answer as T },
  }
  commit({
    'README.md': '# T\n\nIMPORTANT_DOC', 'src/api/index.ts': 'export const a = 1 // ENTRY_CODE', 'src/api/b.ts': 'export const b = 1',
    'src/api/c.ts': 'export const c = 1', 'src/api/d.ts': 'export const d = 1', 'src/web.ts': 'export {}', '.env': 'HIDDEN=1', 'secrets/index.ts': 'HIDDEN',
  })
  assert.equal((await getArchitecture(root)).view, null)
  assert.equal(prompts.length, 0)

  const { view } = await writeArchitecture(provider, root)
  assert.match(prompts[0], /IMPORTANT_DOC/)
  assert.match(prompts[0], /ENTRY_CODE/)
  assert.doesNotMatch(prompts[0], /HIDDEN/)
  assert.deepEqual(view!.changes, {})
  assert.equal(git('status', '--porcelain'), '')

  const changes = async () => (await getArchitecture(root)).view!.changes
  commit({ 'src/api/b.ts': 'export const b = 2' })
  assert.deepEqual(await changes(), { api: { files: 1, outdated: false } })
  commit({ 'src/api/b.ts': 'export const b = 2\nexport const extra = 1' })
  assert.deepEqual(await changes(), { api: { files: 1, outdated: true } })
  rmSync(join(root, 'src/web.ts'))
  commit({})
  assert.equal((await changes()).web.outdated, true)

  const updated = await writeArchitecture(provider, root, 'The db is Postgres')
  assert.match(prompts[1], /The db is Postgres/)
  assert.match(prompts[1], /previous_map/)
  assert.deepEqual(updated.view!.corrections, ['The db is Postgres'])
  assert.deepEqual(updated.view!.changes, {})
})
