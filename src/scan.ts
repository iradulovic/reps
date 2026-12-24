import { createHash } from 'node:crypto'
import { extname, posix } from 'node:path'
import { git, readBlobs } from './git.ts'
import { createResolver, exportsOf, followsImports, importsOf, parseJson } from './imports.ts'
import type { Facts, Link, Module } from './types.ts'

const LANGUAGES: Record<string, string> = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.mts': 'TypeScript', '.cts': 'TypeScript',
  '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
  '.vue': 'Vue', '.svelte': 'Svelte', '.py': 'Python', '.go': 'Go', '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin',
  '.cs': 'C#', '.rb': 'Ruby', '.php': 'PHP', '.swift': 'Swift', '.c': 'C', '.h': 'C', '.cpp': 'C++',
  '.css': 'CSS', '.scss': 'CSS', '.html': 'HTML', '.sql': 'SQL', '.sh': 'Shell', '.ps1': 'PowerShell',
}
const SKIP = /(^|\/)(node_modules|dist|build|vendor|\.reps|coverage)\/|\.min\.|\.d\.ts$|\.(generated|gen)\./
const MANIFEST = /(^|\/)(package|tsconfig|jsconfig)\.json$|(^|\/)go\.mod$/
const MAX_FILE = 500_000

const PACKAGES: Record<string, string> = {
  react: 'React', next: 'Next.js', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte', '@angular/core': 'Angular', astro: 'Astro',
  express: 'Express', fastify: 'Fastify', hono: 'Hono', '@nestjs/core': 'NestJS', electron: 'Electron', vite: 'Vite',
  tailwindcss: 'Tailwind CSS', prisma: 'Prisma', '@prisma/client': 'Prisma', 'drizzle-orm': 'Drizzle', pg: 'PostgreSQL',
  mongoose: 'MongoDB', ioredis: 'Redis', redis: 'Redis', '@supabase/supabase-js': 'Supabase', graphql: 'GraphQL',
  '@trpc/server': 'tRPC', phaser: 'Phaser', three: 'Three.js', vitest: 'Vitest', jest: 'Jest', '@playwright/test': 'Playwright', wrangler: 'Cloudflare Workers',
}
const FILES: [RegExp, string][] = [
  [/(^|\/)Dockerfile$/, 'Docker'],
  [/(^|\/)(docker-)?compose\.ya?ml$/, 'Docker Compose'],
  [/^\.github\/workflows\//, 'GitHub Actions'],
  [/\.tf$/, 'Terraform'],
  [/(^|\/)pnpm-workspace\.yaml$/, 'pnpm workspaces'],
]

/** Facts plus the raw material behind them, kept in memory only. */
export interface Snapshot {
  facts: Facts
  blobs: Map<string, { hash: string; size: number }>
  exports: Map<string, string[]>
}

/** Works out facts about the latest commit. Reads git objects only, so no repo code runs. */
export async function scan(root: string): Promise<Snapshot> {
  const commit = await git(root, 'rev-parse', 'HEAD')
  const [tree, log] = await Promise.all([
    git(root, 'ls-tree', '-r', '-l', '-z', commit),
    git(root, 'log', '-n500', '--no-merges', '--no-show-signature', '--no-renames', '--no-ext-diff', '--name-only', '-z', '--format=', commit),
  ])

  const blobs = new Map<string, { hash: string; size: number }>()
  for (const entry of tree.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t')
    const [mode, type, hash, size] = entry.slice(0, tab).split(/\s+/)
    if (type === 'blob' && mode !== '120000') blobs.set(entry.slice(tab + 1), { hash, size: Number(size) })
  }
  const all = [...blobs.keys()]
  const source = all.filter((path) => LANGUAGES[extname(path).toLowerCase()] && !SKIP.test(path) && blobs.get(path)!.size <= MAX_FILE)
  const readme = all.find((path) => /^readme\.md$/i.test(path))
  const wanted = [...new Set([...source, ...all.filter((p) => MANIFEST.test(p) && !SKIP.test(p)), ...(readme ? [readme] : [])])]
  const texts = await readBlobs(root, wanted.map((path) => [path, blobs.get(path)!.hash]))

  const changes = new Map<string, number>()
  for (const path of log.split('\0')) changes.set(path.trim(), (changes.get(path.trim()) ?? 0) + 1)

  const language = (path: string) => LANGUAGES[extname(path).toLowerCase()]
  const lines = (path: string) => texts.get(path)?.split('\n').length ?? 0
  const moduleOf = groupFiles(source)
  const members = Map.groupBy(source, moduleOf)

  const resolve = createResolver({ paths: new Set(all), texts })
  const counts = new Map<string, Link>()
  for (const path of source) {
    if (!followsImports(path)) continue
    const from = moduleOf(path)
    for (const name of new Set(importsOf(path, texts.get(path)!))) {
      const target = resolve(path, name)
      const to = target && moduleOf(target)
      if (!to || to === from || !members.has(to)) continue
      const link = counts.get(`${from}\0${to}`) ?? { from, to, imports: 0 }
      link.imports++
      counts.set(`${from}\0${to}`, link)
    }
  }
  const exports = new Map(source.filter(followsImports).map((path) => [path, exportsOf(path, texts.get(path)!).sort()]))
  const links = [...counts.values()].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to))

  const modules = [...members].map(([id, files]): Module => ({
    id,
    language: tally(files, language, lines)[0].name,
    files: files.length,
    paths: files.toSorted(compare),
    lines: files.reduce((sum, path) => sum + lines(path), 0),
    busiest: files
      .map((path) => ({ path, changes: changes.get(path) ?? 0 }))
      .filter((file) => file.changes > 0)
      .sort((a, b) => b.changes - a.changes || compare(a.path, b.path))
      .slice(0, 5),
    contentHash: digest(files.map((path) => [path, blobs.get(path)!.hash]).sort()),
    structureHash: digest([
      files.map((path) => [path, exports.get(path) ?? []]).sort(),
      links.filter((link) => link.from === id).map((link) => link.to),
    ]),
  })).sort((a, b) => compare(a.id, b.id))

  const manifests = [...texts].filter(([path]) => posix.basename(path) === 'package.json').map(([, text]) => parseJson(text))
  const dependencies = manifests.flatMap((m) => Object.keys({ ...m?.dependencies, ...m?.devDependencies }))
  const scripts = parseJson(texts.get('package.json') ?? '')?.scripts ?? {}
  const languages = tally(source, language, lines)

  const facts: Facts = {
    version: 1,
    commit,
    intro: readme ? introOf(texts.get(readme)!) : null,
    languages,
    stack: [...new Set([
      ...dependencies.filter((name) => Object.hasOwn(PACKAGES, name)).map((name) => PACKAGES[name]),
      ...FILES.filter(([pattern]) => all.some((path) => pattern.test(path))).map(([, name]) => name),
    ])].sort(),
    scripts: Object.entries(scripts).map(([name, command]) => ({ name, command: String(command) })),
    docs: all.filter((path) => /\.mdx?$/i.test(path) && !SKIP.test(path)).sort((a, b) => docRank(a) - docRank(b) || compare(a, b)),
    modules,
    links,
    unlinked: languages.map((l) => l.name).filter((name) => ['Python', 'Rust', 'Java', 'Kotlin', 'C#', 'Ruby', 'PHP', 'Swift', 'C', 'C++'].includes(name)),
  }
  return { facts, blobs, exports }
}

/**
 * Splits the biggest folders until there are enough boxes for a readable map.
 * Small repos get one box per file.
 */
export function groupFiles(paths: string[]): (path: string) => string {
  if (paths.length <= 30) return (path) => path

  const open = new Set([''])
  const groupOf = (path: string) => {
    let folder = ''
    for (const part of path.split('/').slice(0, -1)) {
      if (!open.has(folder)) break
      folder = folder ? `${folder}/${part}` : part
    }
    return folder
  }
  const tooWide = new Set<string>()
  for (;;) {
    const groups = Map.groupBy(paths, groupOf)
    const next = [...groups]
      .filter(([id, files]) => id && !open.has(id) && !tooWide.has(id) && files.some((f) => f.slice(id.length + 1).includes('/')))
      .filter(([, files]) => groups.size < 6 || files.length > paths.length * 0.2)
      .sort((a, b) => b[1].length - a[1].length)[0]
    if (!next) break
    open.add(next[0])
    // One box holding most of the code says nothing, so splitting it is worth a busier map.
    const limit = next[1].length > paths.length / 2 ? 40 : 18
    if (new Set(paths.map(groupOf)).size > limit) {
      open.delete(next[0])
      tooWide.add(next[0])
    }
  }
  return (path) => groupOf(path) || '(root)'
}

function tally(files: string[], name: (path: string) => string, lines: (path: string) => number) {
  return [...Map.groupBy(files, name)]
    .map(([key, group]) => ({ name: key, files: group.length, lines: group.reduce((sum, path) => sum + lines(path), 0) }))
    .sort((a, b) => b.lines - a.lines || compare(a.name, b.name))
}

/** The README's first ordinary paragraph, as plain text. */
export function introOf(markdown: string): string | null {
  const paragraph = markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---/, '')
    .replace(/```[\s\S]*?```|<!--[\s\S]*?-->/g, '')
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join(' ').trim())
    .find((block) => block && !/^(<|\[?!\[|[-*+|=]|\d+\.\s)/.test(block))
  if (!paragraph) return null
  const text = paragraph.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]|^>\s*/g, '')
  return text.length > 400 ? `${text.slice(0, 400).trimEnd()}…` : text
}

/** Puts the documents that explain the whole repo first. */
function docRank(path: string): number {
  if (/^readme\.mdx?$/i.test(path)) return 0
  if (/(^|\/)architecture\.mdx?$/i.test(path)) return 1
  if (/^(context|contributing|agents|claude|glossary)\.mdx?$/i.test(path)) return 2
  if (/(^|\/)adrs?\//i.test(path)) return 3
  return 4
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)
