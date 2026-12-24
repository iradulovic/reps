// Shapes shared by the server and the UI.
export interface Commit {
  hash: string
  subject: string
  date: string
}

export interface Project {
  id: number
  name: string
  path: string
  openedAt: number
  /** False when the folder was moved, deleted, or is no longer a git repo. */
  available: boolean
  branch: string | null
  lastCommit: Commit | null
}

export interface FileChange {
  path: string
  /** Null for binary files. */
  added: number | null
  deleted: number | null
}

/** A commit that could become an exercise. `hash` is the full hash. */
export interface Candidate extends Commit {
  files: FileChange[]
}

/** The task as it stood before the change, without giving the solution away. */
export interface Brief {
  goal: string
  context: string
  constraints: string[]
  questions: string[]
}

export interface ProviderStatus {
  name: string
  ready: boolean
  detail: string
}

/** A folder (or a single file in small repos) shown as one box on the map. */
export interface Module {
  id: string
  language: string
  files: number
  paths: string[]
  lines: number
  /** Most often changed files in recent history, busiest first. */
  busiest: { path: string; changes: number }[]
  /** Changes when any file in the module changes. */
  contentHash: string
  /** Changes only when files, exports or links to other modules change. */
  structureHash: string
}

export interface Link {
  from: string
  to: string
  imports: number
}

/** What Reps can work out about a repo locally, without AI. Describes one commit. */
export interface Facts {
  version: 1
  commit: string
  intro: string | null
  languages: { name: string; files: number; lines: number }[]
  stack: string[]
  scripts: { name: string; command: string }[]
  docs: string[]
  modules: Module[]
  links: Link[]
  /** Languages found in the repo whose imports Reps can't follow yet. */
  unlinked: string[]
}

export interface CodeFile {
  path: string
  text: string
}

export interface DiffLine {
  kind: 'same' | 'added' | 'deleted'
  /** Line numbers before and after the change. */
  before: number | null
  after: number | null
  text: string
}

export interface DiffFile {
  path: string
  status: 'added' | 'deleted' | 'changed'
  binary: boolean
  hunks: { lines: DiffLine[] }[]
}
