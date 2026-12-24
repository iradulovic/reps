import { StrictMode, useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import type { Project } from '../src/types.ts'
import { api, useRoute } from './session.ts'
import './style.css'

const message = (error: unknown) => (error as Error).message

function App() {
  const route = useRoute()
  const id = route.match(/^\/projects\/(\d+)$/)?.[1]
  return (
    <>
      <header><a className="brand" href="#/">Reps</a></header>
      <main>{id ? <ProjectPage key={id} id={id} /> : <Home />}</main>
    </>
  )
}

function Home() {
  const [projects, setProjects] = useState<Project[]>()
  const [error, setError] = useState('')

  useEffect(() => {
    api<Project[]>('GET', '/projects').then(setProjects, (e) => setError(message(e)))
  }, [])

  async function remove(id: number) {
    try {
      await api('DELETE', `/projects/${id}`)
      setProjects((list) => list?.filter((p) => p.id !== id))
    } catch (e) {
      setError(message(e))
    }
  }

  return (
    <>
      <h1>Recent projects</h1>
      {error && <p className="error" role="alert">{error}</p>}
      {projects?.length === 0 && (
        <p className="muted">Nothing here yet. Run <code>reps .</code> in a repo, or paste its path below.</p>
      )}
      <ul className="projects">
        {projects?.map((p) => (
          <li key={p.id}>
            <div className="info">
              {p.available ? <a href={`#/projects/${p.id}`}>{p.name}</a> : <span className="name">{p.name}</span>}
              <span className="path">{p.path}</span>
              <span className="muted">{p.available ? summary(p) : 'Folder or git repo not found'}</span>
            </div>
            <button className="quiet" onClick={() => remove(p.id)} aria-label={`Remove ${p.name} from the list`}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <OpenForm />
    </>
  )
}

function summary({ branch, lastCommit }: Project): string {
  const commit = lastCommit ? lastCommit.subject : 'No commits yet'
  return `${branch ?? 'Detached HEAD'} · ${commit}`
}

function OpenForm() {
  const [path, setPath] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      // Explorer's "Copy as path" wraps the path in quotes.
      const project = await api<Project>('POST', '/projects', { path: path.trim().replace(/^"(.*)"$/, '$1') })
      location.hash = `/projects/${project.id}`
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <label htmlFor="path">Open a repo by path</label>
      <div className="row">
        <input id="path" value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} required />
        <button disabled={busy}>Open</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

function ProjectPage({ id }: { id: string }) {
  const [project, setProject] = useState<Project>()
  const [error, setError] = useState('')

  useEffect(() => {
    api<Project>('GET', `/projects/${id}`).then(setProject, (e) => setError(message(e)))
  }, [id])

  useEffect(() => {
    if (!project) return
    document.title = `${project.name} · Reps`
    return () => { document.title = 'Reps' }
  }, [project])

  if (error) return <p className="error" role="alert">{error}</p>
  if (!project) return null
  const { lastCommit } = project
  return (
    <>
      <h1>{project.name}</h1>
      <p className="path">{project.path}</p>
      {project.available ? (
        <dl>
          <dt>Branch</dt>
          <dd>{project.branch ?? 'Detached HEAD'}</dd>
          <dt>Last commit</dt>
          <dd>
            {lastCommit
              ? <>{lastCommit.subject} <span className="muted">{lastCommit.hash}, {new Date(lastCommit.date).toLocaleDateString()}</span></>
              : 'No commits yet'}
          </dd>
        </dl>
      ) : (
        <p className="error">This folder is gone or is no longer a git repo.</p>
      )}
      <p className="note">Exercises aren't built yet. The commit picker comes next.</p>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
