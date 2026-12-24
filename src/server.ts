// Background process started by the CLI. One per user.
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { createApp } from './app.ts'
import { claude } from './claude.ts'
import { findServer, readServerInfo } from './client.ts'
import { dbFile, preferredPort, serverFile } from './config.ts'
import { Projects } from './projects.ts'

const IDLE_MINUTES = 10

const token = randomBytes(32).toString('hex')
const projects = new Projects(dbFile)
let idleMinutes = 0

const server = createApp({
  projects,
  provider: claude,
  token,
  onActivity: () => { idleMinutes = 0 },
  onShutdown: shutdown,
})

async function listen(port: number) {
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
}

try {
  await listen(preferredPort)
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
  // Either another Reps just won the race to start, or an unrelated app has the port.
  for (let i = 0; i < 10; i++) {
    if (await findServer()) process.exit(0)
    await sleep(100)
  }
  await listen(0)
}

const { port } = server.address() as AddressInfo
writeFileSync(serverFile, JSON.stringify({ port, token, pid: process.pid }), { mode: 0o600 })

// Counting ticks instead of comparing clocks means a laptop waking from sleep isn't "idle".
setInterval(() => {
  if (++idleMinutes >= IDLE_MINUTES) shutdown()
}, 60_000)

function shutdown() {
  if (readServerInfo()?.pid === process.pid) rmSync(serverFile, { force: true })
  projects.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
