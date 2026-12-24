import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { createResolver, importsOf } from '../src/imports.ts'
import { factsFor, isAnalyzed } from '../src/record.ts'
import { groupFiles, introOf } from '../src/scan.ts'
import { compareLinks } from '../ui/compare.ts'

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'reps-')))
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

function makeRepo(name: string) {
  const root = join(dir, name)
  execFileSync('git', ['init', '-b', 'main', root], { stdio: 'pipe' })
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe', encoding: 'utf8' })
  const commit = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    git('add', '.')
    git('-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'x')
  }
  return { root, git, commit }
}

test('finds real imports and ignores comments', () => {
  const code = `
import a, { b } from './a'
import type { C } from "./c"
import {
  d,
} from './d'
import './e.css'
export * from './f'
const url = 'https://example.com' // import x from './no1'
/* require('./no2') */
const g = await import('./g'), h = require('./h')`
  assert.deepEqual(importsOf('x.ts', code).sort(), ['./a', './c', './d', './e.css', './f', './g', './h'])
  assert.deepEqual(importsOf('x.go', 'import (\n\t"fmt"\n\tq "m/q" // "no"\n)\nimport "m/z"\n'), ['fmt', 'm/q', 'm/z'])
})

test('resolves relative paths, aliases, workspace packages and Go packages', () => {
  const texts = new Map([
    ['tsconfig.json', '{ // note\n "compilerOptions": { "paths": { "@/*": ["./src/*"], }, }, }'],
    ['packages/ui/package.json', '{"name":"@me/ui"}'],
    ['go.mod', 'module example.com/m\n'],
  ])
  const paths = new Set([...texts.keys(), 'src/a.ts', 'src/lib/index.ts', 'packages/ui/src/button.tsx', 'q/q.go'])
  const resolve = createResolver({ paths, texts })
  assert.equal(resolve('src/b.ts', './a.js'), 'src/a.ts')
  assert.equal(resolve('src/b.ts', '@/lib'), 'src/lib/index.ts')
  assert.equal(resolve('src/b.ts', '@me/ui/button'), 'packages/ui/src/button.tsx')
  assert.equal(resolve('src/b.ts', '@me/ui'), 'packages/ui/package.json')
  assert.equal(resolve('main.go', 'example.com/m/q'), 'q/q.go')
  assert.equal(resolve('src/b.ts', 'react'), null)
})

test('splits big folders into a readable number of modules', () => {
  const paths = ['a', 'b', 'c', 'd'].flatMap((name) => Array.from({ length: 12 }, (_, i) => `src/${name}/${i}.ts`)).concat('main.ts')
  const groupOf = groupFiles(paths)
  assert.deepEqual([...new Set(paths.map(groupOf))], ['src/a', 'src/b', 'src/c', 'src/d', '(root)'])
})

test('takes the intro from the README and skips headings and badges', () => {
  assert.equal(introOf('# T\n\n[![ci](x)](y)\n\nA **good** [tool](z).\n\nMore'), 'A good tool.')
  assert.equal(introOf('# Only a title'), null)
})

test('records facts in an ignored .reps folder and tells structure from content', async () => {
  const { root, git, commit } = makeRepo('repo')
  await assert.rejects(factsFor(root), /no commits/)
  commit({ 'README.md': '# R\n\nHello.', 'a.ts': "import { b } from './b'\nexport const a = b", 'b.ts': 'export const b = 1' })
  assert.equal(isAnalyzed(root), false)

  const first = await factsFor(root)
  assert.deepEqual(first.links, [{ from: 'a.ts', to: 'b.ts', imports: 1 }])
  assert.equal(first.intro, 'Hello.')
  assert.equal(git('status', '--porcelain'), '')
  const saved = () => JSON.parse(readFileSync(join(root, '.reps', 'facts.json'), 'utf8')).commit
  assert.equal(saved(), first.commit)

  const b = (facts: typeof first) => facts.modules.find((m) => m.id === 'b.ts')!
  commit({ 'b.ts': 'export const b = 2' })
  const second = await factsFor(root)
  assert.notEqual(b(second).contentHash, b(first).contentHash)
  assert.equal(b(second).structureHash, b(first).structureHash)

  git('checkout', '-q', '-b', 'feature')
  commit({ 'b.ts': 'export const b = 2\nexport const c = 3' })
  const third = await factsFor(root)
  assert.notEqual(b(third).structureHash, b(second).structureHash)
  assert.equal(saved(), second.commit, 'feature branches leave the saved facts alone')
})

test('will not write through a .reps that is not a folder', async () => {
  const { root, commit } = makeRepo('odd')
  commit({ 'a.ts': '', '.reps': 'a file' })
  await assert.rejects(factsFor(root), /isn't a regular folder/)
  assert.equal(existsSync(join(root, '.reps', 'facts.json')), false)
})

test('grades drawn links, including direction', () => {
  const real = [{ from: 'a', to: 'b', imports: 2 }, { from: 'b', to: 'c', imports: 1 }]
  const verdicts = compareLinks([{ from: 'a', to: 'b' }, { from: 'c', to: 'b' }], real).map((r) => `${r.from}${r.to} ${r.verdict}`)
  assert.deepEqual(verdicts, ['ab found', 'bc missed', 'cb wrong'])
  assert.deepEqual(compareLinks([{ from: 'c', to: 'b' }], real, true).map((r) => r.verdict), ['missed', 'found'])
})
