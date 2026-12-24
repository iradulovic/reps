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
