import type { Candidate } from './types.ts'

/**
 * Decides which commits are worth practising on, best first.
 *
 * Gets recent non-merge commits, newest first. For now it returns them as they are.
 * Worth deciding: what to filter out (lockfiles, formatting, huge diffs), and what
 * makes a change a good design exercise.
 */
export function pickCommits(commits: Candidate[]): Candidate[] {
  return commits
}
