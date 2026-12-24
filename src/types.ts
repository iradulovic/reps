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
