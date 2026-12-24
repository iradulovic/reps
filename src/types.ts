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

export type ComponentKind = 'user' | 'frontend' | 'service' | 'job' | 'module' | 'datastore' | 'external'

/** A real part of the system, such as an app, API, job, database or outside service. */
export interface Component {
  id: string
  name: string
  kind: ComponentKind
  technology: string
  /** Where it runs or who owns it, e.g. "Browser". Drawn as a frame. */
  boundary: string
  responsibility: string
  /** Folders and files that implement it. Only paths that exist are kept. */
  paths: string[]
}

export interface Connection {
  from: string
  to: string
  label: string
  /** Files that show this connection. Only files that exist are kept. */
  evidence: string[]
}

export interface Flow {
  name: string
  steps: { from: string; to: string; text: string }[]
}

export interface Architecture {
  summary: string
  components: Component[]
  connections: Connection[]
  flows: Flow[]
  /** Places where the docs and the code disagree. */
  conflicts: string[]
  /** What the AI could not tell from what it was given. */
  unsure: string[]
}

export interface ArchitectureView extends Architecture {
  commit: string
  corrections: string[]
  /** Tracked files behind each component. */
  files: Record<string, string[]>
  /** Components whose code changed since the map was written. */
  changes: Record<string, { files: number; outdated: boolean }>
}

export interface ArchitectureInfo {
  view: ArchitectureView | null
  /** Rough size of the request to write or update the map. */
  tokens: number
}
