import { basename } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { currentBranch, lastCommit, repoRoot } from './git.ts'
import type { Project } from './types.ts'

interface Row {
  id: number
  path: string
  opened_at: number
}

export class Projects {
  private db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        opened_at INTEGER NOT NULL
      )
    `)
  }

  /** Adds the repo containing `path`, or moves it to the top of the list. */
  async open(path: string): Promise<Project> {
    const root = await repoRoot(path)
    const row = this.db
      .prepare(`
        INSERT INTO projects (path, opened_at) VALUES (?, ?)
        ON CONFLICT (path) DO UPDATE SET opened_at = excluded.opened_at
        RETURNING *
      `)
      .get(root, Date.now())
    return describe(row as unknown as Row)
  }

  list(): Promise<Project[]> {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY opened_at DESC, id DESC').all()
    return Promise.all((rows as unknown as Row[]).map(describe))
  }

  async get(id: number): Promise<Project | null> {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id)
    return row ? describe(row as unknown as Row) : null
  }

  /** Forgets the project. The folder itself is never touched. */
  remove(id: number): void {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }

  close(): void {
    this.db.close()
  }
}

async function describe({ id, path, opened_at }: Row): Promise<Project> {
  // Compare roots so a deleted repo nested in another repo isn't reported as available.
  const available = await repoRoot(path).then((root) => root === path, () => false)
  const [branch, commit] = available
    ? await Promise.all([currentBranch(path), lastCommit(path)])
    : [null, null]
  return { id, name: basename(path), path, openedAt: opened_at, available, branch, lastCommit: commit }
}
