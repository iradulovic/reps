import { execFile } from 'node:child_process'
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
  return stdout.trim()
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
