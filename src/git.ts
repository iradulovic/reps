import { execFile, spawn } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import type { Commit } from './types.ts'

const run = promisify(execFile)

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], {
    timeout: 15_000,
    maxBuffer: 50 * 1024 * 1024,
    windowsHide: true,
  })
  // Only the final newline: a diff can end in lines of plain spaces.
  return stdout.replace(/\r?\n$/, '')
}

/** Reads many files from git's object store in one process. */
export async function readBlobs(root: string, files: [path: string, hash: string][]): Promise<Map<string, string>> {
  const child = spawn('git', ['-C', root, 'cat-file', '--batch'], { windowsHide: true, timeout: 60_000 })
  const closed = new Promise<void>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git cat-file failed (${code})`))))
  })
  const chunks: Buffer[] = []
  child.stdout.on('data', (chunk) => chunks.push(chunk))
  child.stderr.resume()
  child.stdin.on('error', () => {}) // Reported through the exit code.
  child.stdin.end(files.map(([, hash]) => `${hash}\n`).join(''))
  await closed

  const output = Buffer.concat(chunks)
  const texts = new Map<string, string>()
  let position = 0
  for (const [path] of files) {
    // Each entry is "<hash> blob <size>\n<content>\n".
    const start = output.indexOf('\n', position) + 1
    const size = Number(output.toString('utf8', position, start).split(' ')[2])
    if (!Number.isInteger(size)) throw new Error(`Could not read ${path} from git`)
    texts.set(path, output.toString('utf8', start, start + size))
    position = start + size + 1
  }
  return texts
}

/** Finds the root of the repo containing a file or folder. */
export async function repoRoot(path: string): Promise<string> {
  const stat = statSync(path, { throwIfNoEntry: false })
  if (!stat) throw new Error(`Path not found: ${path}`)
  const folder = stat.isDirectory() ? path : dirname(path)

  try {
    return realpathSync.native(await git(folder, 'rev-parse', '--show-toplevel'))
  } catch (error) {
    const { code, stderr = '' } = error as { code?: unknown; stderr?: string }
    if (code === 'ENOENT') throw new Error('Git is not installed or not on your PATH.')
    if (stderr.includes('not a git repository')) {
      throw new Error(`Not a git repo: ${folder}. Reps practises on git history, so run "git init" there first.`)
    }
    throw new Error(stderr.trim() || `Could not read the git repo at ${folder}`)
  }
}

/** Current branch, or null when HEAD is detached. */
export const currentBranch = (root: string): Promise<string | null> =>
  git(root, 'symbolic-ref', '--short', 'HEAD').catch(() => null)

/** Latest commit, or null when there are none yet. */
export async function lastCommit(root: string): Promise<Commit | null> {
  try {
    // --no-show-signature: otherwise a repo's own config could make git run a program.
    const out = await git(root, 'log', '-1', '--no-show-signature', '--format=%h%x00%s%x00%cI')
    const [hash, subject, date] = out.split('\0')
    return { hash, subject, date }
  } catch {
    return null
  }
}
