import { createHighlighterCore, type HighlighterCore, type LanguageInput } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'

export interface Token {
  text: string
  style?: { color: string; fontStyle?: string; fontWeight?: string }
}

// Each grammar is its own chunk, loaded the first time it's needed.
const LOADERS: Record<string, LanguageInput> = {
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
}
const EXTENSIONS: Record<string, string> = {
  ts: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', mjs: 'javascript', cjs: 'javascript',
  py: 'python', rs: 'rust', kt: 'kotlin', cs: 'csharp', rb: 'ruby', h: 'c', hpp: 'cpp', cc: 'cpp', htm: 'html', svg: 'html', xml: 'html',
  sh: 'shellscript', bash: 'shellscript', ps1: 'powershell', json: 'jsonc', yml: 'yaml', md: 'markdown', mdx: 'markdown', dockerfile: 'docker',
}
const MAX_LENGTH = 300_000

function languageOf(path: string): string | undefined {
  const extension = path.split('/').at(-1)!.split('.').at(-1)!.toLowerCase()
  const language = EXTENSIONS[extension] ?? extension
  return Object.hasOwn(LOADERS, language) ? language : undefined
}

let highlighter: Promise<HighlighterCore> | undefined

export const plain = (text: string): Token[][] => text.split(/\r?\n/).map((line) => [{ text: line }])

/** Splits code into coloured tokens per line. Falls back to plain text, never throws. */
export async function highlight(path: string, text: string): Promise<Token[][]> {
  const lang = languageOf(path)
  if (!lang || text.length > MAX_LENGTH) return plain(text)
  try {
    highlighter ??= createHighlighterCore({
      themes: [import('shiki/themes/github-light-default.mjs'), import('shiki/themes/github-dark-default.mjs')],
      langs: [],
      // The default engine is WebAssembly, which the page's security policy blocks.
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    })
    const shiki = await highlighter
    await shiki.loadLanguage(LOADERS[lang])
    const lines = shiki.codeToTokensWithThemes(text, {
      lang,
      themes: { light: 'github-light-default', dark: 'github-dark-default' },
      tokenizeMaxLineLength: 2000,
    })
    return lines.map((line) => line.map(({ content, variants: { light, dark } }) => ({
      text: content,
      style: {
        color: `light-dark(${light.color ?? 'inherit'}, ${dark.color ?? 'inherit'})`,
        fontStyle: Number(light.fontStyle) & 1 ? 'italic' : undefined,
        fontWeight: Number(light.fontStyle) & 2 ? 'bold' : undefined,
      },
    })))
  } catch (error) {
    console.warn(`Could not highlight ${path}`, error)
    return plain(text)
  }
}
