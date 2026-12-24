import { posix } from 'node:path'
import { isExcluded, redact } from './commits.ts'
import { readBlobs } from './git.ts'
import { parseJson } from './imports.ts'
import type { Snapshot } from './scan.ts'

const TEST = /(^|\/)(tests?|__tests__|e2e|spec|fixtures|mocks?|examples?|templates?)\/|\.(test|spec)\.|_test\.|(^|\/)test_/i
const NOISE = /(^|\/)(node_modules|dist|build|vendor|\.reps|coverage|\.agents|\.claude)\//
const INFRA = /(^|\/)((docker-)?compose[^/]*\.ya?ml|Dockerfile[^/]*|wrangler\.(toml|jsonc?)|vercel\.json|netlify\.toml|fly\.toml|serverless\.ya?ml|go\.mod|pyproject\.toml|requirements\.txt|Cargo\.toml|Procfile)$/
const ENTRY = /(^|\/)(main|index|server|app|worker|cli|routes?|router|schema|models?|handlers?|middleware|jobs?|queue|client|db|database|auth|__main__)\.(tsx?|jsx?|mjs|py|go|rs|java|cs|rb|php|sql)$/i

/**
 * Picks the little that best explains a repo: its main docs, manifests, infrastructure
 * files, folder sizes, imports and the start of likely entry points.
 */
export async function architectureContext(root: string, { facts, blobs }: Snapshot): Promise<string> {
  const usable = [...blobs.keys()].filter((path) => !NOISE.test(path) && !isExcluded(path) && blobs.get(path)!.size < 500_000)
  const docs = facts.docs.filter((path) => usable.includes(path)).filter(isKeyDoc).slice(0, 14)
  const manifests = usable.filter((path) => posix.basename(path) === 'package.json').slice(0, 25)
  const infra = usable.filter((path) => INFRA.test(path) && !TEST.test(path)).slice(0, 15)
  const depth = (path: string) => path.split('/').length
  const entries = usable.filter((path) => ENTRY.test(path) && !TEST.test(path)).sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1)).slice(0, 40)
  const texts = await readBlobs(root, [...new Set([...docs, ...manifests, ...infra, ...entries])].map((path) => [path, blobs.get(path)!.hash]))

  const dependencies = manifests.map((path) => {
    const manifest = parseJson(texts.get(path)!)
    return `${path}: ${manifest?.name ?? ''} uses ${Object.keys(manifest?.dependencies ?? {}).join(', ') || 'nothing at runtime'}`
  })
  const folders = Map.groupBy(usable.filter((path) => !TEST.test(path)), (path) => path.split('/').slice(0, -1).slice(0, 4).join('/') || '(root)')

  const section = (tag: string, text: string) => (text ? `<${tag}>\n${text}\n</${tag}>` : '')
  const files = (paths: string[], each: number, total: number) => {
    let left = total
    return paths.flatMap((path) => {
      const text = texts.get(path)!.slice(0, Math.min(each, left))
      left -= text.length
      return text.trim() ? [`--- ${path}\n${text}${text.length < texts.get(path)!.length ? '\n[cut short]' : ''}`] : []
    }).join('\n\n')
  }

  return redact([
    section('stack', [facts.languages.map((l) => `${l.name} ${l.lines} lines`).join(', '), facts.stack.join(', ')].join('\n')),
    section('packages', dependencies.join('\n').slice(0, 8_000)),
    section('folders', [...folders].map(([folder, paths]) => `${folder} (${paths.length}): ${paths.slice(0, 14).map((p) => posix.basename(p)).join(' ')}${paths.length > 14 ? ' …' : ''}`).join('\n').slice(0, 16_000)),
    section('imports', facts.links.map((l) => `${l.from} -> ${l.to} (${l.imports})`).join('\n').slice(0, 5_000)),
    section('infrastructure', files(infra, 2_500, 14_000)),
    section('code', files(entries, 2_200, 40_000)),
    section('docs', files(docs, 9_000, 40_000)),
  ].filter(Boolean).join('\n\n'))
}

function isKeyDoc(path: string): boolean {
  return /(^|\/)(readme|architecture|design|overview|context|glossary|agents|claude)\.mdx?$|(^|\/)(adrs?|architecture)\//i.test(path)
}
