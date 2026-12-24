import { mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Reps keeps everything here, never inside the repos it opens. */
export const home = process.env.REPS_HOME ?? join(homedir(), '.reps')
mkdirSync(home, { recursive: true, mode: 0o700 })

export const dbFile = join(home, 'reps.db')
export const serverFile = join(home, 'server.json')
export const logFile = join(home, 'server.log')
export const preferredPort = Number(process.env.REPS_PORT ?? 4747)

export const version: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version
