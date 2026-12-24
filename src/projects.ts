import { basename } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { currentBranch, lastCommit, repoRoot } from './git.ts'
import type { Brief, Project } from './types.ts'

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
      );
      CREATE TABLE IF NOT EXISTS briefs (
        project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        hash TEXT NOT NULL,
        brief TEXT NOT NULL,
        PRIMARY KEY (project_id, hash)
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

  /** Forgets the project and its briefs. The folder itself is never touched. */
  remove(id: number): void {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }

  getBrief(id: number, hash: string): Brief | null {
    const row = this.db.prepare('SELECT brief FROM briefs WHERE project_id = ? AND hash = ?').get(id, hash)
    return row ? JSON.parse(row.brief as string) : null
  }

  saveBrief(id: number, hash: string, brief: Brief): void {
    this.db.prepare('INSERT OR REPLACE INTO briefs (project_id, hash, brief) VALUES (?, ?, ?)')
      .run(id, hash, JSON.stringify(brief))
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
