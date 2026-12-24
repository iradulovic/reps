import { posix } from 'node:path'

const JS = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte)$/
const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.json', '.css']

/** Paths in the repo at one commit, with the contents of the files worth reading. */
export interface Source {
  paths: Set<string>
  texts: Map<string, string>
}

export const followsImports = (path: string) => JS.test(path) || path.endsWith('.go')

/** Removes comments without touching strings such as "https://…". */
function stripComments(code: string): string {
  return code.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_, text) => text ?? ' ')
}

export function importsOf(path: string, text: string): string[] {
  const code = stripComments(text)
  if (path.endsWith('.go')) {
    const blocks = [...code.matchAll(/^import\s*(?:\(([\s\S]*?)\)|([^\n(]+))/gm)].map((m) => m[1] ?? m[2])
    return blocks.flatMap((block) => [...block.matchAll(/["`]([^"`]+)["`]/g)].map((m) => m[1]))
  }
  const patterns = [
    /(?:^|[;}>\n])\s*(?:import|export)\s[^'"`;()]*?\bfrom\s*(['"])([^'"\n]+)\1/g,
    /(?:^|[;}>\n])\s*import\s*(['"])([^'"\n]+)\1/g,
    /\b(?:import|require)\s*\(\s*(['"])([^'"\n]+)\1/g,
  ]
  return patterns.flatMap((pattern) => [...code.matchAll(pattern)].map((m) => m[2]))
}

export function exportsOf(path: string, text: string): string[] {
  const code = stripComments(text)
  if (path.endsWith('.go')) {
    return [...code.matchAll(/^(?:func|type|var|const)\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm)].map((m) => m[1])
  }
  const named = /\bexport\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([\w$]+)/g
  const lists = /\bexport\s+(?:type\s+)?(\{[^}]*\}|\*[^\n;]*|default\b)/g
  return [...code.matchAll(named), ...code.matchAll(lists)].map((m) => m[1].replace(/\s+/g, ' '))
}

interface Alias {
  folder: string
  patterns: { prefix: string; suffix: string; exact: boolean; targets: string[] }[]
}

/** Returns a function that finds the repo path an import points to, or null if it's external. */
export function createResolver({ paths, texts }: Source) {
  const aliases: Alias[] = []
  const packages = new Map<string, string>()
  const goModules: { name: string; folder: string }[] = []

  for (const [path, text] of texts) {
    const folder = parent(path)
    const file = posix.basename(path)
    if (file === 'package.json') {
      const name = parseJson(text)?.name
      if (typeof name === 'string') packages.set(name, folder)
    } else if (file === 'tsconfig.json' || file === 'jsconfig.json') {
      const options = parseJson(text)?.compilerOptions
      const base = posix.join(folder, typeof options?.baseUrl === 'string' ? options.baseUrl : '.')
      const patterns = Object.entries(options?.paths ?? {}).filter(([, to]) => Array.isArray(to)).map(([key, to]) => {
        const [prefix, suffix] = key.split('*')
        return { prefix, suffix: suffix ?? '', exact: suffix === undefined, targets: (to as string[]).map((t) => posix.join(base, t)) }
      })
      if (patterns.length) aliases.push({ folder, patterns })
    } else if (file === 'go.mod') {
      const name = text.match(/^module\s+(\S+)/m)?.[1]
      if (name) goModules.push({ name, folder })
    }
  }
  aliases.sort((a, b) => b.folder.length - a.folder.length) // Nearest config wins.
  const goFolders = new Map<string, string>()
  for (const path of paths) if (path.endsWith('.go')) goFolders.set(parent(path), path)

  function file(base: string): string | null {
    const path = posix.normalize(base).replace(/^\.\/|\/$/g, '')
    // TypeScript sources import "./x.js" when they mean "./x.ts".
    const stem = path.replace(/\.(m|c)?jsx?$/, '')
    const options = [
      path,
      ...EXTENSIONS.map((ext) => path + ext),
      ...(stem === path ? [] : ['.ts', '.tsx', '.mts', '.cts'].map((ext) => stem + ext)),
      ...EXTENSIONS.map((ext) => posix.join(path, `index${ext}`)),
    ]
    return options.find((option) => paths.has(option)) ?? null
  }

  return (from: string, name: string): string | null => {
    if (from.endsWith('.go')) {
      const mod = goModules.find((m) => name === m.name || name.startsWith(`${m.name}/`))
      return mod ? goFolders.get(clean(posix.join(mod.folder, name.slice(mod.name.length)))) ?? null : null
    }
    const spec = name.replace(/\?.*$/, '')
    if (spec.startsWith('.')) return file(posix.join(posix.dirname(from), spec))

    const config = aliases.find((a) => !a.folder || from.startsWith(`${a.folder}/`))
    for (const { prefix, suffix, exact, targets } of config?.patterns ?? []) {
      if (exact ? spec !== prefix : !(spec.startsWith(prefix) && spec.endsWith(suffix))) continue
      const rest = spec.slice(prefix.length, spec.length - suffix.length)
      for (const target of targets) {
        const found = file(target.replace('*', () => rest))
        if (found) return found
      }
    }

    const scope = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
    const folder = packages.get(scope)
    if (folder === undefined) return null
    const rest = spec.slice(scope.length + 1)
    return file(posix.join(folder, 'src', rest)) ?? file(posix.join(folder, rest)) ?? posix.join(folder, 'package.json')
  }
}

const clean = (path: string) => path.replace(/^\.?\/?|\/$/g, '')
const parent = (path: string) => (path.includes('/') ? posix.dirname(path) : '')

/** Parses JSON that may have comments and trailing commas, as tsconfig files do. */
export function parseJson(text: string): any {
  try {
    return JSON.parse(text)
  } catch {
    const noComments = text.replace(/("(?:\\.|[^"\\])*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_, s) => s ?? '')
    try {
      return JSON.parse(noComments.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, s) => s ?? ''))
    } catch {
      return null
    }
  }
}
