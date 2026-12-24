import { git } from './git.ts'
import type { Candidate } from './types.ts'

const MAX_DIFF = 60_000

// Never sent to an AI provider: likely secrets, plus files that are only noise.
const PATTERNS = [
  '.env*', '*.pem', '*.key', '*.pfx', '*.p12', '*.jks', '*.keystore', 'id_rsa*', 'id_ed25519*',
  '.npmrc', '.pypirc', '.netrc', '*.tfvars', '*.tfstate*', '*secret*', '*credential*',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', '*.lock', 'go.sum', '*.min.js', '*.min.css', '*.map', '*.snap',
]
const EXCLUDED = PATTERNS.flatMap((glob) => [`:(exclude,glob,icase)**/${glob}`, `:(exclude,glob,icase)**/${glob}/**`])
const EXCLUDED_NAMES = PATTERNS.map((glob) => new RegExp(`^${glob.replaceAll('.', '\\.').replaceAll('*', '.*')}$`, 'i'))

/** Whether a file, or a folder it is in, must not be sent to a provider. */
export const isExcluded = (path: string) => path.split('/').some((name) => EXCLUDED_NAMES.some((pattern) => pattern.test(name)))

// Keep the repo's own config from making git run other programs.
export const SAFE = ['--no-show-signature', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color']

export async function recentCommits(root: string, limit = 200): Promise<Candidate[]> {
  // A repo without commits makes `git log` fail.
  if (!(await git(root, 'rev-parse', '--verify', '--quiet', 'HEAD').catch(() => ''))) return []
  const out = await git(
    root, '-c', 'core.quotePath=false', 'log', '--no-merges', `-n${limit}`, ...SAFE,
    '--numstat', '--format=%x1e%H%x00%cI%x00%s',
  )
  return parseLog(out)
}

export function parseLog(out: string): Candidate[] {
  return out.split('\x1e').slice(1).map((record) => {
    const [head, ...lines] = record.trim().split('\n')
    const [hash, date, subject] = head.split('\0')
    const files = lines.filter(Boolean).map((line) => {
      const [added, deleted, ...path] = line.split('\t')
      const count = (value: string) => (value === '-' ? null : Number(value))
      return { path: path.join('\t'), added: count(added), deleted: count(deleted) }
    })
    return { hash, date, subject, files }
  })
}

/** Commit message and diff, with likely secrets removed, ready to send to a provider. */
export async function commitForPrompt(root: string, hash: string): Promise<{ message: string; diff: string }> {
  const [message, diff] = await Promise.all([
    git(root, 'show', '-s', '--no-show-signature', '--format=%B', hash),
    git(root, 'show', '--format=', ...SAFE, hash, '--', ':/', ...EXCLUDED),
  ])
  const safe = redact(diff)
  return {
    message: redact(message),
    diff: safe.length > MAX_DIFF ? `${safe.slice(0, MAX_DIFF)}\n[diff cut short]` : safe,
  }
}

/** A safety net for secrets in ordinary files. It can't catch everything. */
export function redact(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted]')
    .replace(/\b(AKIA[0-9A-Z]{16}|gh[a-z]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|sk-[\w-]{16,}|xox[a-z]-[\w-]{10,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g, '[redacted]')
    .replace(/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1[redacted]@')
    .replace(/((?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*)(["'])[^"'\n]{6,}\2/gi, '$1$2[redacted]$2')
}
