import { HttpError } from './errors.ts'
import { git, readBlobs } from './git.ts'
import { SAFE } from './commits.ts'
import type { CodeFile, DiffFile, DiffLine } from './types.ts'

const MAX_SIZE = 1_000_000

/** Reads a tracked file at the latest commit. Never touches the working tree. */
export async function readFileAtHead(root: string, path: string): Promise<CodeFile> {
  // --literal-pathspecs: the path is a name, not a pattern.
  const entry = path && !path.includes('\0')
    ? await git(root, '--literal-pathspecs', 'ls-tree', '-l', '-z', '--full-tree', 'HEAD', '--', path).catch(() => '')
    : ''
  const [meta, name] = entry.replace(/\0$/, '').split('\t')
  const [mode, type, hash, size] = meta.split(/\s+/)
  if (name !== path || type !== 'blob' || mode === '120000') throw new HttpError(404, `${path} isn't a file in the latest commit.`)
  if (Number(size) > MAX_SIZE) throw new HttpError(413, `${path} is too large to show.`)
  const text = (await readBlobs(root, [[path, hash]])).get(path)!
  if (text.includes('\0')) throw new HttpError(415, `${path} isn't a text file.`)
  return { path, text }
}

export async function readDiff(root: string, hash: string): Promise<DiffFile[]> {
  const out = await git(
    root, '-c', 'core.quotePath=false', 'show', '--format=', '-U3', '--src-prefix=a/', '--dst-prefix=b/', ...SAFE, hash,
  )
  return parseDiff(out)
}

export function parseDiff(out: string): DiffFile[] {
  return out.split(/^diff --git /m).slice(1).map((section) => {
    const [header, ...rest] = section.split('\n')
    // Renames are off, so the header is the same path twice: a/<path> b/<path>.
    const half = header.slice(0, (header.length - 1) / 2)
    const path = half.startsWith('"') ? half.slice(3, -1) : half.slice(2)
    const start = rest.findIndex((line) => line.startsWith('@@'))
    const head = start < 0 ? rest : rest.slice(0, start)

    const hunks: DiffFile['hunks'] = []
    let before = 0
    let after = 0
    for (const line of start < 0 ? [] : rest.slice(start)) {
      const position = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/)
      if (position) {
        before = Number(position[1])
        after = Number(position[2])
        hunks.push({ lines: [] })
        continue
      }
      const text = line.slice(1).replace(/\r$/, '')
      const lines: DiffLine[] = hunks.at(-1)!.lines
      if (line[0] === '+') lines.push({ kind: 'added', before: null, after: after++, text })
      else if (line[0] === '-') lines.push({ kind: 'deleted', before: before++, after: null, text })
      else if (line[0] === ' ') lines.push({ kind: 'same', before: before++, after: after++, text })
    }
    return {
      path,
      status: head.some((l) => l.startsWith('new file')) ? 'added' : head.some((l) => l.startsWith('deleted file')) ? 'deleted' : 'changed',
      binary: head.some((l) => l.startsWith('Binary files')),
      hunks,
    }
  })
}
