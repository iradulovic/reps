import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HttpError } from './errors.ts'
import { currentBranch, git } from './git.ts'
import { scan } from './scan.ts'
import type { Facts } from './types.ts'

const cache = new Map<string, Facts>()

export const isAnalyzed = (root: string) => existsSync(join(root, '.reps', 'facts.json'))

/**
 * Facts for the current commit. The scan is cheap and local, so it is always redone
 * instead of trusting .reps/facts.json, which may be old or come from someone else.
 */
export async function factsFor(root: string): Promise<Facts> {
  const head = await git(root, 'rev-parse', '--verify', '--quiet', 'HEAD').catch(() => {
    throw new HttpError(422, 'This repo has no commits yet. Make one, then analyze it.')
  })
  let facts = cache.get(root)
  if (facts?.commit !== head) {
    facts = await scan(root)
    cache.set(root, facts)
  }
  // The saved copy follows the main branch, so feature branches don't overwrite it.
  if (!isAnalyzed(root) || (await onMainBranch(root))) save(root, facts)
  return facts
}

async function onMainBranch(root: string): Promise<boolean> {
  const branch = await currentBranch(root)
  const remote = await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => '')
  return remote ? remote === `origin/${branch}` : branch === 'main' || branch === 'master'
}

/** Writes knowledge about the code. Anything about the user belongs in ~/.reps instead. */
function save(root: string, facts: Facts) {
  const folder = join(root, '.reps')
  const stat = lstatSync(folder, { throwIfNoEntry: false })
  // A link could lead outside the repo.
  if (stat && !stat.isDirectory()) throw new HttpError(409, `${folder} exists but isn't a regular folder.`)
  if (!stat) {
    mkdirSync(folder)
    writeFileSync(join(folder, '.gitignore'), '# Keeps this folder out of git. Delete this file to share it with your team.\n*\n')
  }
  // Renaming replaces the file in one step, and never writes through a link.
  const temporary = join(folder, `facts.${randomBytes(6).toString('hex')}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(facts, null, 2)}\n`, { flag: 'wx' })
    renameSync(temporary, join(folder, 'facts.json'))
  } finally {
    rmSync(temporary, { force: true })
  }
}
