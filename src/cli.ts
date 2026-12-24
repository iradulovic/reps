#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { openSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { call, findServer, type ServerInfo } from './client.ts'
import { logFile, version } from './config.ts'
import type { Project } from './types.ts'

const help = `Usage:
  reps           Show recent projects
  reps <path>    Open the git repo containing a folder or file, e.g. "reps ."
  reps --stop    Stop the background server

Options:
  --no-open      Print the address instead of opening the browser
  -v, --version
  -h, --help`

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      stop: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(help)
  if (values.version) return console.log(version)
  if (positionals.length > 1) throw new Error('Open one path at a time. Put quotes around paths with spaces.')

  if (values.stop) {
    const running = await findServer()
    if (running) await call(running, 'POST', '/api/shutdown')
    return console.log(running ? 'Reps stopped.' : 'Reps is not running.')
  }

  const server = await ensureServer()
  let route = '/'
  if (positionals[0] !== undefined) {
    const project = await call<Project>(server, 'POST', '/api/projects', { path: resolve(positionals[0]) })
    route = `/projects/${project.id}`
    console.log(`Opened ${project.name} (${project.path})`)
  }

  // The token goes in the fragment, which browsers never send over the network.
  const url = `http://127.0.0.1:${server.port}/#${route}?token=${server.token}`
  if (values['no-open']) console.log(url)
  else openBrowser(url)
}

async function ensureServer(): Promise<ServerInfo> {
  const running = await findServer()
  if (running?.version === version) return running
  if (running) {
    await call(running, 'POST', '/api/shutdown')
    while (await findServer()) await sleep(50)
  }

  const log = openSync(logFile, 'w')
  spawn(process.execPath, [fileURLToPath(new URL('./server.ts', import.meta.url))], {
    cwd: homedir(), // Otherwise Windows would lock the folder Reps was started from.
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
  }).unref()

  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const server = await findServer()
    if (server) return server
    await sleep(100)
  }
  throw new Error(`The Reps server did not start. See ${logFile}`)
}

function openBrowser(url: string) {
  const [command, ...args] =
    process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url]
    : process.platform === 'darwin' ? ['open', url]
    : ['xdg-open', url]
  spawn(command, args, { detached: true, stdio: 'ignore' })
    .on('error', () => console.log(`Open this address in your browser:\n${url}`))
    .unref()
}

main().catch((error: Error) => {
  console.error(`reps: ${error.message}`)
  process.exitCode = 1
})
