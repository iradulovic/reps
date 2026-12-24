import { lazy, StrictMode, Suspense, useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import type { Brief, Candidate, DiffFile, Facts, Project, ProviderStatus } from '../src/types.ts'
import { Diff, FileDialog } from './code.tsx'
import { api, useRoute } from './session.ts'
import './style.css'

const MapPage = lazy(() => import('./map.tsx'))
const message = (error: unknown) => (error as Error).message

function App() {
  const route = useRoute()
  const [, id, hash] = route.match(/^\/projects\/(\d+)(?:\/commits\/([0-9a-f]+))?$/) ?? []
  const map = route.match(/^\/projects\/(\d+)\/map(\/code)?$/)
  if (map) return <Suspense><MapPage key={route} id={map[1]} code={Boolean(map[2])} /></Suspense>
  return (
    <>
      <header><a className="brand" href="#/">Reps</a></header>
      <main className={hash && 'wide'}>
        {hash ? <CommitPage key={route} id={id} hash={hash} /> : id ? <ProjectPage key={id} id={id} /> : <Home />}
      </main>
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
      {project.available && <Overview id={id} />}
      {project.available && <CommitList id={id} />}
    </>
  )
}

function Overview({ id }: { id: string }) {
  const [facts, setFacts] = useState<Facts | null>()
  const [file, setFile] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<Facts | null>('GET', `/projects/${id}/facts`).then(setFacts, (e) => setError(message(e)))
  }, [id])

  async function analyze() {
    setBusy(true)
    setError('')
    try {
      setFacts(await api<Facts>('POST', `/projects/${id}/facts`))
    } catch (e) {
      setError(message(e))
    }
    setBusy(false)
  }

  return (
    <section>
      <h2>About this repo</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {facts === null && (
        <>
          <p>Find the languages, stack, documents and how the code fits together.</p>
          <p className="muted">Runs on your machine without AI. Results go in a <code>.reps</code> folder in this repo, which git ignores.</p>
          <button onClick={analyze} disabled={busy}>{busy ? 'Analyzing…' : 'Analyze this repo'}</button>
        </>
      )}
      {facts && (
        <>
          {facts.intro && <p>{facts.intro}</p>}
          <p><a className="button" href={`#/projects/${id}/map`}>Open the architecture map</a></p>
          <dl>
            <dt>Languages</dt>
            <dd>{facts.languages.slice(0, 5).map((l) => `${l.name} (${l.lines.toLocaleString()} lines)`).join(', ') || 'None found'}</dd>
            {facts.stack.length > 0 && <><dt>Stack</dt><dd>{facts.stack.join(', ')}</dd></>}
            {facts.docs.length > 0 && (
              <><dt>Documents</dt><dd>
                {facts.docs.slice(0, 6).map((path) => <button className="link path doc" key={path} onClick={() => setFile(path)}>{path}</button>)}
                {facts.docs.length > 6 && <span className="muted">and {facts.docs.length - 6} more</span>}
              </dd></>
            )}
          </dl>
          {facts.scripts.length > 0 && (
            <details>
              <summary>Scripts ({facts.scripts.length})</summary>
              <dl>{facts.scripts.map((s) => <div className="pair" key={s.name}><dt><code>{s.name}</code></dt><dd><code>{s.command}</code></dd></div>)}</dl>
            </details>
          )}
        </>
      )}
      {file && <FileDialog key={file} projectId={id} path={file} onClose={() => setFile(undefined)} />}
    </section>
  )
}

function CommitList({ id }: { id: string }) {
  const [commits, setCommits] = useState<Candidate[]>()
  const [error, setError] = useState('')

  useEffect(() => {
    api<Candidate[]>('GET', `/projects/${id}/commits`).then(setCommits, (e) => setError(message(e)))
  }, [id])

  return (
    <>
      <h2>Pick a commit to practise on</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {commits?.length === 0 && <p className="muted">No commits to practise on yet.</p>}
      <ul className="projects">
        {commits?.map((c) => (
          <li key={c.hash}>
            <div className="info">
              <a href={`#/projects/${id}/commits/${c.hash}`}>{c.subject || c.hash.slice(0, 7)}</a>
              <span className="muted">{size(c)} · {new Date(c.date).toLocaleDateString()}</span>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

function size({ files }: Candidate): string {
  const lines = files.reduce((sum, f) => sum + (f.added ?? 0) + (f.deleted ?? 0), 0)
  const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`
  return `${count(files.length, 'file')}, ${count(lines, 'line')} changed`
}

function CommitPage({ id, hash }: { id: string; hash: string }) {
  const [brief, setBrief] = useState<Brief | null>()
  const [provider, setProvider] = useState<ProviderStatus>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [diff, setDiff] = useState<DiffFile[]>()
  const path = `/projects/${id}/commits/${hash}/brief`

  useEffect(() => {
    api<Brief | null>('GET', path).then(setBrief, (e) => setError(message(e)))
    api<ProviderStatus>('GET', '/provider').then(setProvider, (e) => setError(message(e)))
  }, [path])

  async function write() {
    setBusy(true)
    setError('')
    try {
      setBrief(await api<Brief>('POST', path))
    } catch (e) {
      setError(message(e))
    }
    setBusy(false)
  }

  function reveal() {
    setError('')
    api<DiffFile[]>('GET', `/projects/${id}/commits/${hash}/diff`).then(setDiff, (e) => setError(message(e)))
  }

  return (
    <>
      <p><a href={`#/projects/${id}`}>All commits</a></p>
      <h1>Predict first</h1>
      {brief === null && (
        <>
          <p>Get a brief for this commit that explains the problem but not the solution.</p>
          <p className="muted">
            This sends the commit message and diff to Claude. Lockfiles and files that look like secrets
            are left out, but check that you're allowed to share this code.
          </p>
          <button onClick={write} disabled={busy || !provider?.ready}>{busy ? 'Writing the brief…' : 'Write the brief'}</button>
          {provider && <p className={provider.ready ? 'muted' : 'error'}>{provider.name}: {provider.detail}</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {brief && (
        <>
          <p className="goal">{brief.goal}</p>
          <h2>Context</h2>
          <p>{brief.context}</p>
          <h2>Constraints</h2>
          <ul>{brief.constraints.map((text, i) => <li key={i}>{text}</li>)}</ul>
          <h2>Decide before you look</h2>
          <ul>{brief.questions.map((text, i) => <li key={i}>{text}</li>)}</ul>
          {diff ? <h2>The real change</h2> : (
            <div className="note">
              <p>Sketch your design on paper first. Writing it here and getting a critique comes next.</p>
              <button onClick={reveal}>Reveal the real change</button>
            </div>
          )}
        </>
      )}
      {diff && <Diff files={diff} />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
