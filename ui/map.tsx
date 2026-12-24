import dagre from '@dagrejs/dagre'
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, addEdge,
  useEdgesState, useNodesState, type Connection, type Edge, type Node, type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Facts, Link, Module, Project } from '../src/types.ts'
import { FileDialog } from './code.tsx'
import { compareLinks, type Verdict } from './compare.ts'
import { api } from './session.ts'
import './map.css'

type Mode = 'choose' | 'draw' | 'compare' | 'view'
type ModuleNode = Node<{ module: Module }, 'module'>
type DrawnLink = Link & { verdict?: Verdict }

const WIDTH = 230
const HEIGHT = 68
const BADGES: Record<string, string> = {
  TypeScript: 'TS', JavaScript: 'JS', Python: 'PY', 'C#': 'C#', 'C++': 'C++', Shell: 'SH', PowerShell: 'PS', Kotlin: 'KT', Ruby: 'RB', Rust: 'RS',
}
const badge = (language: string) => BADGES[language] ?? language.slice(0, 4)
const shortName = (id: string) => id.split('/').slice(-2).join('/')
const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`

function ModuleCard({ data: { module } }: NodeProps<ModuleNode>) {
  return (
    <div className="card" title={module.id}>
      <Handle type="target" position={Position.Left} />
      <span className="badge" data-language={module.language}>{badge(module.language)}</span>
      <span className="text">
        <strong>{shortName(module.id)}</strong>
        <small>{module.files > 1 && `${count(module.files, 'file')} · `}{count(module.lines, 'line')}</small>
      </span>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
const nodeTypes = { module: ModuleCard }

/** Flows from modules that import to modules that are imported. */
function layered(modules: Module[], links: Pick<Link, 'from' | 'to'>[]): ModuleNode[] {
  const graph = new dagre.graphlib.Graph().setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 80 }).setDefaultEdgeLabel(() => ({}))
  for (const { id } of modules) graph.setNode(id, { width: WIDTH, height: HEIGHT })
  for (const { from, to } of links) graph.setEdge(from, to)
  dagre.layout(graph)
  return modules.map((module) => {
    const { x, y } = graph.node(module.id)
    return node(module, x - WIDTH / 2, y - HEIGHT / 2)
  })
}

/** Alphabetical, so positions give nothing away while drawing. */
function grid(modules: Module[]): ModuleNode[] {
  const columns = Math.ceil(Math.sqrt(modules.length))
  return modules.map((module, i) => node(module, (i % columns) * (WIDTH + 110), Math.floor(i / columns) * (HEIGHT + 60)))
}

const node = (module: Module, x: number, y: number): ModuleNode =>
  ({ id: module.id, type: 'module', position: { x, y }, data: { module }, width: WIDTH, height: HEIGHT })

const edge = ({ from, to, imports, verdict }: DrawnLink): Edge => ({
  id: `${from}→${to}`,
  source: from,
  target: to,
  className: verdict,
  label: imports > 1 ? String(imports) : undefined,
  markerEnd: { type: MarkerType.ArrowClosed },
})

export default function MapPage({ id }: { id: string }) {
  const [project, setProject] = useState<Project>()
  const [facts, setFacts] = useState<Facts | null>()
  const [error, setError] = useState('')
  const [mode, setMode] = useState<Mode>('choose')
  const [drawn, setDrawn] = useState<Pick<Link, 'from' | 'to'>[]>([])

  useEffect(() => {
    const fail = (e: Error) => setError(e.message)
    api<Project>('GET', `/projects/${id}`).then(setProject, fail)
    api<Facts | null>('GET', `/projects/${id}/facts`).then(setFacts, fail)
  }, [id])

  const results = useMemo(() => (facts ? compareLinks(drawn, facts.links) : []), [drawn, facts])
  const total = (verdict: Verdict) => results.filter((r) => r.verdict === verdict).length

  return (
    <div className="map-page">
      <header className="map-bar">
        <a href={`#/projects/${id}`}>{project?.name ?? 'Back'}</a>
        <h1>Architecture map</h1>
        {mode === 'draw' && (
          <>
            <p>Drag from the right dot of a module to one it imports. Select a link and press Backspace to delete it.</p>
            <button onClick={() => setMode('compare')} disabled={!drawn.length}>Compare</button>
          </>
        )}
        {mode === 'compare' && (
          <>
            <p role="status">
              You found {total('found')} of {count(facts!.links.length, 'link')}.{' '}
              <span className="key found">Found</span>{' '}
              <span className="key missed">Missed: {total('missed')}</span>{' '}
              <span className="key wrong">Not in the code: {total('wrong')}</span>
            </p>
            <button onClick={() => { setDrawn([]); setMode('draw') }}>Try again</button>
          </>
        )}
        {mode === 'view' && facts && <p>Arrows point from a module to what it imports. Select a module for details.</p>}
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {facts === null && <p className="centered">Analyze this repo on its <a href={`#/projects/${id}`}>project page</a> first.</p>}
      {facts && mode === 'choose' && (
        <div className="centered">
          <h2>Can you draw it from memory?</h2>
          {facts.links.length ? (
            <>
              <p>
                You'll get {count(facts.modules.length, 'module')} with no links. Connect the ones that depend on each other,
                then compare with the real imports.
              </p>
              <div className="row">
                <button onClick={() => setMode('draw')}>Draw it first</button>
                <button className="quiet" onClick={() => setMode('view')}>Just show the map</button>
              </div>
            </>
          ) : (
            <>
              <p>Reps found no imports between modules here, so there's nothing to draw yet.</p>
              <button onClick={() => setMode('view')}>Show the modules</button>
            </>
          )}
          <Unlinked facts={facts} />
        </div>
      )}
      {facts && mode !== 'choose' && (
        <Canvas key={mode} projectId={id} facts={facts} links={mode === 'draw' ? [] : mode === 'compare' ? results : facts.links} onDraw={mode === 'draw' ? setDrawn : undefined} />
      )}
    </div>
  )
}

function Unlinked({ facts }: { facts: Facts }) {
  if (!facts.unlinked.length) return null
  return <p className="muted">Reps can't follow {facts.unlinked.join(', ')} imports yet, so links there are missing.</p>
}

interface CanvasProps {
  projectId: string
  facts: Facts
  links: DrawnLink[]
  onDraw?: (links: Pick<Link, 'from' | 'to'>[]) => void
}

function Canvas({ projectId, facts, links, onDraw }: CanvasProps) {
  const drawing = Boolean(onDraw)
  const [nodes, , onNodesChange] = useNodesState(drawing ? grid(facts.modules) : layered(facts.modules, facts.links))
  const [edges, setEdges, onEdgesChange] = useEdgesState(links.map(edge))
  const [selected, setSelected] = useState<string>()
  const [file, setFile] = useState<string>()

  useEffect(() => {
    onDraw?.(edges.map(({ source, target }) => ({ from: source, to: target })))
  }, [edges, onDraw])

  const connect = useCallback(({ source, target }: Connection) => {
    setEdges((list) => addEdge(edge({ from: source, to: target, imports: 0 }), list))
  }, [setEdges])

  // Selecting a module fades everything it isn't connected to.
  const near = new Set(selected && !drawing ? links.flatMap((l) => (l.from === selected || l.to === selected ? [l.from, l.to] : [])).concat(selected) : [])
  const faded = (visible: boolean) => (near.size && !visible ? ' faded' : '')
  const module = facts.modules.find((m) => m.id === selected)

  return (
    <div className="canvas">
      <ReactFlow<ModuleNode, Edge>
        nodes={nodes.map((n) => ({ ...n, className: faded(near.has(n.id)) }))}
        edges={edges.map((e) => ({ ...e, className: `${e.className ?? ''}${faded(e.source === selected || e.target === selected)}` }))}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={connect}
        isValidConnection={({ source, target }) => source !== target}
        onNodeClick={(_, n) => setSelected(n.id)}
        onPaneClick={() => setSelected(undefined)}
        nodesConnectable={drawing}
        deleteKeyCode={drawing ? ['Backspace', 'Delete'] : null}
        onBeforeDelete={async ({ edges }) => ({ nodes: [], edges })}
        minZoom={0.1}
        fitView
        fitViewOptions={{ padding: '6%', maxZoom: 1.1 }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
        <Controls showInteractive={false} />
        {nodes.length > 12 && <MiniMap pannable zoomable />}
      </ReactFlow>
      {module && !drawing && <Details module={module} links={facts.links} onSelect={setSelected} onOpen={setFile} onClose={() => setSelected(undefined)} />}
      {file && <FileDialog key={file} projectId={projectId} path={file} onClose={() => setFile(undefined)} />}
      {!drawing && facts.unlinked.length > 0 && <div className="canvas-note"><Unlinked facts={facts} /></div>}
    </div>
  )
}

interface DetailsProps {
  module: Module
  links: Link[]
  onSelect: (id: string) => void
  onOpen: (path: string) => void
  onClose: () => void
}

function Details({ module, links, onSelect, onOpen, onClose }: DetailsProps) {
  const group = (title: string, ids: string[]) => (
    <>
      <h3>{title}</h3>
      {ids.length ? <ul>{ids.map((id) => <li key={id}><button className="link" onClick={() => onSelect(id)}>{id}</button></li>)}</ul> : <p className="muted">Nothing</p>}
    </>
  )
  const open = (path: string) => <button className="link path" onClick={() => onOpen(path)}>{path}</button>
  return (
    <aside aria-label={`Details for ${module.id}`}>
      <button className="quiet close" onClick={onClose}>Close</button>
      <h2>{module.id}</h2>
      <p className="muted">{module.language} · {count(module.files, 'file')} · {count(module.lines, 'line')}</p>
      {group('Imports', links.filter((l) => l.from === module.id).map((l) => l.to))}
      {group('Imported by', links.filter((l) => l.to === module.id).map((l) => l.from))}
      <h3>Changed most often</h3>
      {module.busiest.length ? (
        <ul>{module.busiest.map((f) => <li key={f.path}>{open(f.path)} <span className="muted">{count(f.changes, 'commit')}</span></li>)}</ul>
      ) : <p className="muted">No recent changes</p>}
      <details>
        <summary>All files ({module.files})</summary>
        <ul>{module.paths.map((path) => <li key={path}>{open(path)}</li>)}</ul>
      </details>
    </aside>
  )
}
