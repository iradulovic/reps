import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HttpError } from './errors.ts'
import { currentBranch, git } from './git.ts'
import { scan, type Snapshot } from './scan.ts'
import type { Facts } from './types.ts'

const cache = new Map<string, Snapshot>()

export const isAnalyzed = (root: string) => existsSync(join(root, '.reps', 'facts.json'))

/** The repo at its latest commit. The scan is cheap and local, so nothing old is ever trusted. */
export async function snapshotFor(root: string): Promise<Snapshot> {
  const head = await git(root, 'rev-parse', '--verify', '--quiet', 'HEAD').catch(() => {
    throw new HttpError(422, 'This repo has no commits yet. Make one, then analyze it.')
  })
  let snapshot = cache.get(root)
  if (snapshot?.facts.commit !== head) {
    snapshot = await scan(root)
    cache.set(root, snapshot)
  }
  return snapshot
}

export async function factsFor(root: string): Promise<Facts> {
  const { facts } = await snapshotFor(root)
  // The saved copy follows the main branch, so feature branches don't overwrite it.
  if (!isAnalyzed(root) || (await onMainBranch(root))) writeRecord(root, 'facts.json', facts)
  return facts
}

async function onMainBranch(root: string): Promise<boolean> {
  const branch = await currentBranch(root)
  const remote = await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => '')
  return remote ? remote === `origin/${branch}` : branch === 'main' || branch === 'master'
}

/** Reads a file from .reps, or null if it's missing, damaged or not a regular file. */
export function readRecord(root: string, name: string): unknown {
  const folder = join(root, '.reps')
  const file = join(folder, name)
  try {
    if (!lstatSync(folder).isDirectory() || !lstatSync(file).isFile() || lstatSync(file).size > 10_000_000) return null
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** Writes knowledge about the code. Anything about the user belongs in ~/.reps instead. */
export function writeRecord(root: string, name: string, value: unknown) {
  const folder = join(root, '.reps')
  const stat = lstatSync(folder, { throwIfNoEntry: false })
  // A link could lead outside the repo.
  if (stat && !stat.isDirectory()) throw new HttpError(409, `${folder} exists but isn't a regular folder.`)
  if (!stat) {
    mkdirSync(folder)
    writeFileSync(join(folder, '.gitignore'), '# Keeps this folder out of git. Delete this file to share it with your team.\n*\n')
  }
  // Renaming replaces the file in one step, and never writes through a link.
  const temporary = join(folder, `${name}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' })
    renameSync(temporary, join(folder, name))
  } finally {
    rmSync(temporary, { force: true })
  }
}
