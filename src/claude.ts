import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { home } from './config.ts'
import { HttpError } from './errors.ts'
import type { Provider } from './provider.ts'
import type { ProviderStatus } from './types.ts'

const NAME = 'Claude Code'
const KEEP = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH']

/** Drops every variable that could switch Claude from the subscription to paid API usage. */
export function subscriptionEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => {
      const name = key.toUpperCase()
      return KEEP.includes(name) || !/^(ANTHROPIC|CLAUDE)/.test(name)
    }),
  )
}

export function readStatus(json: string): ProviderStatus {
  let auth: Record<string, unknown>
  try {
    auth = JSON.parse(json)
  } catch {
    return { name: NAME, ready: false, detail: 'Could not read the login status. Try updating Claude Code.' }
  }
  if (!auth.loggedIn) return { name: NAME, ready: false, detail: 'Not signed in. Run "claude auth login".' }
  if (auth.authMethod !== 'claude.ai' || auth.apiProvider !== 'firstParty' || !auth.subscriptionType) {
    return {
      name: NAME,
      ready: false,
      detail: 'Claude Code is not using a subscription login, so Reps will not run it. Run "claude auth login".',
    }
  }
  return { name: NAME, ready: true, detail: `Using your ${auth.subscriptionType} subscription` }
}

export const claude: Provider = {
  async status() {
    try {
      return readStatus((await run(['auth', 'status', '--json'], '', 15_000)).stdout)
    } catch (error) {
      return { name: NAME, ready: false, detail: (error as Error).message }
    }
  },

  async ask<T>({ system, prompt, schema, timeout = 120_000 }: { system: string; prompt: string; schema: object; timeout?: number }) {
    const status = await this.status()
    if (!status.ready) throw new HttpError(503, status.detail)

    const { stdout } = await run([
      '-p', '--model', 'sonnet',
      // Isolated: no tools, hooks, plugins, MCP servers, settings or CLAUDE.md.
      '--safe-mode', '--setting-sources', '', '--tools', '', '--strict-mcp-config',
      '--disallowedTools', 'mcp__*', '--disable-slash-commands',
      '--permission-mode', 'dontAsk', '--no-session-persistence',
      '--system-prompt', system,
      '--output-format', 'json', '--json-schema', JSON.stringify(schema),
    ], prompt, timeout)

    let answer: { is_error?: boolean; result?: string; structured_output?: T }
    try {
      answer = JSON.parse(stdout)
    } catch {
      throw new HttpError(502, 'Claude Code gave no usable answer. Try again.')
    }
    if (answer.is_error) throw new HttpError(502, `Claude Code: ${answer.result ?? 'the request failed.'}`)
    if (!answer.structured_output) throw new HttpError(502, 'Claude Code gave no usable answer. Try again.')
    return answer.structured_output
  },
}

function run(args: string[], input: string, timeout: number): Promise<{ stdout: string }> {
  const cwd = join(home, 'work') // Empty, so no repo's config is picked up.
  mkdirSync(cwd, { recursive: true })
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd, env: subscriptionEnv(process.env), windowsHide: true, timeout })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text })
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text })
    child.on('error', (error: NodeJS.ErrnoException) => {
      reject(new HttpError(503, error.code === 'ENOENT' ? 'Claude Code is not installed or not on your PATH.' : error.message))
    })
    child.on('close', (_code, signal) => {
      if (signal) return reject(new HttpError(504, 'Claude Code took too long. Try again.'))
      // Failures such as a usage limit still print JSON, so only empty output is fatal here.
      if (!stdout.trim()) return reject(new HttpError(502, `Claude Code failed: ${stderr.trim().slice(0, 300)}`))
      resolve({ stdout })
    })
    child.stdin.on('error', () => {}) // The process can exit before reading its input.
    child.stdin.end(input)
  })
}
