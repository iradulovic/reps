import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { readDiff, readFileAtHead } from '../src/code.ts'
import { highlight } from '../ui/highlight.ts'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'reps-')))
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe', encoding: 'utf8' }).trim()
const commit = () => {
  git('add', '-A')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'x')
  return git('rev-parse', 'HEAD')
}
git('init', '-b', 'main')
git('config', 'core.autocrlf', 'false')
git('config', 'diff.noprefix', 'true') // The repo's own diff settings must not matter.

test('reads tracked files from the latest commit and nothing else', async () => {
  writeFileSync(join(root, 'a [1].ts'), 'committed')
  writeFileSync(join(root, 'bin'), 'a\0b')
  commit()
  writeFileSync(join(root, 'a [1].ts'), 'edited')
  writeFileSync(join(root, 'untracked.ts'), 'x')
  assert.deepEqual(await readFileAtHead(root, 'a [1].ts'), { path: 'a [1].ts', text: 'committed' })
  for (const path of ['untracked.ts', '../x', '', '*', '.', '.git/config', '-h']) {
    await assert.rejects(readFileAtHead(root, path), /isn't a file in the latest commit/, path)
  }
  await assert.rejects(readFileAtHead(root, 'bin'), /isn't a text file/)
})

test('parses changed, new, deleted and binary files with line numbers', async () => {
  writeFileSync(join(root, 'edit me.ts'), 'one\ntwo\n-- three\n \n')
  writeFileSync(join(root, 'gone.ts'), 'bye\n')
  commit()
  writeFileSync(join(root, 'edit me.ts'), 'one\n2\n++ 3\n \n')
  rmSync(join(root, 'gone.ts'))
  writeFileSync(join(root, 'empty.ts'), '')
  writeFileSync(join(root, 'pic'), 'a\0c')
  const files = await readDiff(root, commit())
  const file = (path: string) => files.find((f) => f.path === path)!
  assert.deepEqual(file('edit me.ts').hunks[0].lines.map((l) => [l.kind, l.before, l.after, l.text]), [
    ['same', 1, 1, 'one'],
    ['deleted', 2, null, 'two'],
    ['deleted', 3, null, '-- three'],
    ['added', null, 2, '2'],
    ['added', null, 3, '++ 3'],
    ['same', 4, 4, ' '],
  ])
  assert.equal(file('gone.ts').status, 'deleted')
  assert.equal(file('empty.ts').status, 'added')
  assert.equal(file('pic').binary, true)
})

test('highlights without losing or changing any text', async () => {
  const code = 'const a = `x${1}` // hi\n\nfunction f() {}'
  const lines = await highlight('a.ts', code)
  assert.equal(lines.map((line) => line.map((t) => t.text).join('')).join('\n'), code)
  assert.match(lines[0][0].style!.color, /^light-dark\(#/)
  assert.deepEqual(await highlight('a.unknown', 'x\ny'), [[{ text: 'x' }], [{ text: 'y' }]])
})
