import dagre from '@dagrejs/dagre'
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, Position, ReactFlow, addEdge,
  useEdgesState, useNodesState, type Connection as Drawn, type Edge, type Node, type NodeProps, type ReactFlowInstance,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import type { ArchitectureInfo, ArchitectureView, Component, ComponentKind, Flow, ProviderStatus } from '../src/types.ts'
import { FileDialog } from './code.tsx'
import { compareLinks, type Verdict } from './compare.ts'
import { MapBar } from './map-bar.tsx'
import { api } from './session.ts'

type Mode = 'choose' | 'draw' | 'compare' | 'view'
type Pair = { from: string; to: string }
type Line = Pair & { label?: string; verdict?: Verdict }
type PartNode = Node<{ component: Component; changed?: 'maybe' | 'yes' }, 'part'>
type FrameNode = Node<{ title: string }, 'frame'>
type AnyNode = PartNode | FrameNode

const WIDTH = 240
const HEIGHT = 76
const KIND_NAMES: Record<ComponentKind, string> = {
  user: 'People', frontend: 'Frontend', service: 'Service', job: 'Background job', module: 'Module', datastore: 'Data store', external: 'Outside service',
}
const ICONS: Record<ComponentKind, ReactNode> = {
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" /></>,
  frontend: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M7 6.5h.01" /></>,
  service: <><rect x="4" y="4" width="16" height="7" rx="1.5" /><rect x="4" y="13" width="16" height="7" rx="1.5" /><path d="M8 7.5h.01M8 16.5h.01" /></>,
  job: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>,
  module: <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Zm0 9 8-4.5M12 12v9M12 12 4 7.5" />,
  datastore: <><ellipse cx="12" cy="5.5" rx="8" ry="3" /><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  external: <path d="M7 19h10a4.5 4.5 0 0 0 .6-9A6 6 0 0 0 6.100 11 4 4 0 0 0 7 19Z" />,
}

const Icon = ({ kind }: { kind: ComponentKind }) => (
  <span className={`icon ${kind}`} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{ICONS[kind]}</svg>
  </span>
)

function PartCard({ data: { component, changed } }: NodeProps<PartNode>) {
  return (
    <div className="card" title={component.name}>
      <Handle type="target" position={Position.Left} />
      <Icon kind={component.kind} />
      <span className="text">
        <strong>{component.name}</strong>
        <small>{component.technology || KIND_NAMES[component.kind]}</small>
      </span>
      {changed && <span className={`changed ${changed}`}>{changed === 'yes' ? 'Outdated' : 'Edited'}</span>}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
const Frame = ({ data }: NodeProps<FrameNode>) => <div className="frame">{data.title}</div>
const nodeTypes = { part: PartCard, frame: Frame }

const changeOf = (view: ArchitectureView, id: string) => {
  const change = view.changes[id]
  return change && (change.outdated ? 'yes' as const : 'maybe' as const)
}

/** Left to right along the calls, with one frame per boundary. */
function layered(view: ArchitectureView): AnyNode[] {
  const graph = new dagre.graphlib.Graph({ compound: true }).setGraph({ rankdir: 'LR', nodesep: 30, ranksep: 95 }).setDefaultEdgeLabel(() => ({}))
  const frames = [...new Set(view.components.map((c) => c.boundary).filter(Boolean))]
  frames.forEach((_, i) => graph.setNode(`frame:${i}`, {}))
  for (const { id, boundary } of view.components) {
    graph.setNode(id, { width: WIDTH, height: HEIGHT })
    if (boundary) graph.setParent(id, `frame:${frames.indexOf(boundary)}`)
  }
  for (const { from, to } of view.connections) graph.setEdge(from, to)
  dagre.layout(graph)

  // Sized from its contents, leaving room for the title.
  const boxes = frames.map((title, i) => {
    const parts = view.components.filter((c) => c.boundary === title).map((c) => graph.node(c.id))
    const left = Math.min(...parts.map((p) => p.x)) - WIDTH / 2 - 22
    const top = Math.min(...parts.map((p) => p.y)) - HEIGHT / 2 - 46
    const right = Math.max(...parts.map((p) => p.x)) + WIDTH / 2 + 22
    const bottom = Math.max(...parts.map((p) => p.y)) + HEIGHT / 2 + 22
    return { id: `frame:${i}`, title, left, top, width: right - left, height: bottom - top }
  })
  return [
    ...boxes.map(({ id, title, left, top, width, height }): FrameNode => ({
      id, type: 'frame', data: { title }, position: { x: left, y: top }, width, height, selectable: false, focusable: false, zIndex: -1,
    })),
    ...view.components.map((component): PartNode => {
      const { x, y } = graph.node(component.id)
      const box = boxes.find((b) => b.title === component.boundary)
      return {
        id: component.id, type: 'part', width: WIDTH, height: HEIGHT, data: { component, changed: changeOf(view, component.id) },
        position: { x: x - WIDTH / 2 - (box?.left ?? 0), y: y - HEIGHT / 2 - (box?.top ?? 0) },
        parentId: box?.id,
      }
    }),
  ]
}

/** Alphabetical, so positions give nothing away while drawing. */
function grid(view: ArchitectureView): AnyNode[] {
  const components = view.components.toSorted((a, b) => a.name.localeCompare(b.name))
  const columns = Math.ceil(Math.sqrt(components.length))
  return components.map((component, i): PartNode => ({
    id: component.id, type: 'part', width: WIDTH, height: HEIGHT, data: { component },
    position: { x: (i % columns) * (WIDTH + 120), y: Math.floor(i / columns) * (HEIGHT + 70) },
  }))
}

const edge = ({ from, to, label, verdict }: Line): Edge => ({
  id: `${from}→${to}`, source: from, target: to, label, className: verdict, markerEnd: { type: MarkerType.ArrowClosed },
})

export function ArchitectureMap({ id }: { id: string }) {
  const [info, setInfo] = useState<ArchitectureInfo>()
  const [provider, setProvider] = useState<ProviderStatus>()
  const [mode, setMode] = useState<Mode>('choose')
  const [drawn, setDrawn] = useState<Pair[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = `/projects/${id}/architecture`

  useEffect(() => {
    const fail = (e: Error) => setError(e.message)
    api<ArchitectureInfo>('GET', path).then(setInfo, fail)
    api<ProviderStatus>('GET', '/provider').then(setProvider, fail)
  }, [path])

  async function write(correction?: string): Promise<boolean> {
    setBusy(true)
    setError('')
    try {
      setInfo(await api<ArchitectureInfo>('POST', path, { correction }))
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const view = info?.view
  const results = useMemo(
    () => (view ? compareLinks(drawn, view.connections.map((c) => ({ ...c, imports: 0 })), true) : []),
    [drawn, view],
  )
  const total = (verdict: Verdict) => results.filter((r) => r.verdict === verdict).length
  const size = info && `about ${Math.max(info.tokens, 1000).toLocaleString()} tokens`
  const outdated = view ? Object.values(view.changes).filter((c) => c.outdated).length : 0

  return (
    <>
      <MapBar id={id} active="architecture">
        {view && mode === 'draw' && (
          <>
            <p>Drag from the right dot of one part to a part it talks to. Select a link and press Backspace to delete it.</p>
            <button onClick={() => setMode('compare')} disabled={!drawn.length}>Compare</button>
          </>
        )}
        {view && mode === 'compare' && (
          <>
            <p role="status">
              You found {total('found')} of {view.connections.length} connections.{' '}
              <span className="key found">Found</span>{' '}
              <span className="key missed">Missed: {total('missed')}</span>{' '}
              <span className="key wrong">Not on the map: {total('wrong')}</span>
            </p>
            <button className="quiet" onClick={() => { setDrawn([]); setMode('draw') }}>Try again</button>
            <button onClick={() => setMode('view')}>Explore the map</button>
          </>
        )}
        {view && mode === 'view' && (
          <>
            <p>{outdated ? `${outdated} ${outdated === 1 ? 'part has' : 'parts have'} changed since this was drawn.` : 'Select a part for details, or follow a flow.'}</p>
            <button className={outdated ? '' : 'quiet'} onClick={() => write()} disabled={busy || !provider?.ready} title={`Sends ${size} to Claude`}>
              {busy ? 'Updating…' : 'Update with Claude'}
            </button>
          </>
        )}
      </MapBar>
      {error && <p className="error banner" role="alert">{error}</p>}

      {info && !view && (
        <div className="centered">
          <h2>Draw this system's architecture</h2>
          <p>Claude reads the main docs and key code, then maps the running parts, how they talk to each other and the journeys that matter.</p>
          <p className="muted">
            Sends {size} to Claude and usually takes under a minute. Files that look like secrets are left out,
            but check that you're allowed to share this code.
          </p>
          <button onClick={() => write()} disabled={busy || !provider?.ready}>{busy ? 'Drawing the architecture…' : 'Draw the architecture'}</button>
          {provider && <p className={provider.ready ? 'muted' : 'error'}>{provider.name}: {provider.detail}</p>}
        </div>
      )}
      {view && mode === 'choose' && (
        <div className="centered">
          <h2>Can you connect the parts from memory?</h2>
          <p>You'll get the {view.components.length} parts of this system with no connections. Link the ones that talk to each other, then compare.</p>
          <div className="row">
            <button onClick={() => setMode('draw')}>Draw it first</button>
            <button className="quiet" onClick={() => setMode('view')}>Just show the map</button>
          </div>
        </div>
      )}
      {view && mode === 'draw' && <Canvas key="draw" view={view} lines={[]} onDraw={setDrawn} />}
      {view && mode === 'compare' && (
        <Canvas key="compare" view={view} lines={results.map((r) => ({ ...r, label: view.connections.find((c) => c.from === r.from && c.to === r.to)?.label }))} />
      )}
      {view && mode === 'view' && <Explorer key={JSON.stringify(view.corrections) + view.commit} id={id} view={view} busy={busy} size={size!} onCorrect={write} />}
    </>
  )
}

interface CanvasProps {
  view: ArchitectureView
  lines: Line[]
  selected?: string
  /** The flow step being shown. Everything else fades. */
  step?: Pair
  onSelect?: (id?: string) => void
  onDraw?: (links: Pair[]) => void
}

function Canvas({ view, lines, selected, step, onSelect, onDraw }: CanvasProps) {
  const drawing = Boolean(onDraw)
  const [nodes, , onNodesChange] = useNodesState<AnyNode>(drawing ? grid(view) : layered(view))
  const [edges, setEdges, onEdgesChange] = useEdgesState(lines.map(edge))

  useEffect(() => { onDraw?.(edges.map((e) => ({ from: e.source, to: e.target }))) }, [edges, onDraw])
  const connect = useCallback(({ source, target }: Drawn) => setEdges((list) => addEdge(edge({ from: source, to: target }), list)), [setEdges])

  const [flow, setFlow] = useState<ReactFlowInstance<AnyNode, Edge>>()

  const active = (e: Edge) => step
    ? (e.source === step.from && e.target === step.to) || (e.source === step.to && e.target === step.from)
    : e.source === selected || e.target === selected
  const focus = Boolean(step || selected)
  const near = new Set(step ? [step.from, step.to] : [selected, ...edges.filter(active).flatMap((e) => [e.source, e.target])])

  // Moves the camera to what's in focus, and back out when nothing is.
  const target = focus ? [...near].filter((id) => id !== undefined).sort().join('\n') : ''
  useEffect(() => {
    if (!flow || drawing) return
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450
    void flow.fitView({ nodes: target ? target.split('\n').map((id) => ({ id })) : undefined, padding: target ? '10%' : '4%', maxZoom: 1.1, duration })
  }, [flow, target, drawing])

  return (
    <ReactFlow<AnyNode, Edge>
      onInit={setFlow}
      className="architecture"
      nodes={nodes.map((n) => ({ ...n, className: focus && n.type === 'part' && !near.has(n.id) ? 'faded' : '' }))}
      edges={edges.map((e) => ({
        ...e,
        // Labels would clutter the full map, so they appear with what's in focus.
        label: focus && active(e) ? e.label : undefined,
        animated: Boolean(step) && active(e),
        className: `${e.className ?? ''} ${focus ? (active(e) ? 'active' : 'faded') : ''}`,
      }))}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onConnect={connect}
      isValidConnection={({ source, target }) => source !== target}
      onNodeClick={(_, n) => { if (n.type === 'part') onSelect?.(n.id) }}
      onPaneClick={() => onSelect?.()}
      nodesConnectable={drawing}
      deleteKeyCode={drawing ? ['Backspace', 'Delete'] : null}
      onBeforeDelete={async ({ edges }) => ({ nodes: [], edges })}
      minZoom={0.1}
      fitView
      fitViewOptions={{ padding: '4%', maxZoom: 1.1 }}
    >
      <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
      <Controls showInteractive={false} />
    </ReactFlow>
  )
}

interface ExplorerProps {
  id: string
  view: ArchitectureView
  busy: boolean
  size: string
  onCorrect: (text: string) => Promise<boolean>
}

function Explorer({ id, view, busy, size, onCorrect }: ExplorerProps) {
  const [selected, setSelected] = useState<string>()
  const [flow, setFlow] = useState<Flow>()
  const [step, setStep] = useState(0)
  const [file, setFile] = useState<string>()
  const component = view.components.find((c) => c.id === selected)

  function select(next?: string) {
    setFlow(undefined)
    setSelected(next)
  }
  function follow(next: Flow) {
    setSelected(undefined)
    setStep(0)
    setFlow(next)
  }

  return (
    <div className="explorer">
      <div className="canvas"><Canvas view={view} lines={view.connections} selected={selected} step={flow?.steps[step]} onSelect={select} /></div>
      <aside aria-label="Map details">
        {flow ? <FlowPanel view={view} flow={flow} step={step} onStep={setStep} onClose={() => setFlow(undefined)} />
          : component ? <PartPanel view={view} component={component} onSelect={select} onOpen={setFile} />
          : <OverviewPanel view={view} busy={busy} size={size} onFollow={follow} onCorrect={onCorrect} />}
      </aside>
      {file && <FileDialog key={file} projectId={id} path={file} onClose={() => setFile(undefined)} />}
    </div>
  )
}

function OverviewPanel({ view, busy, size, onFollow, onCorrect }: Pick<ExplorerProps, 'view' | 'busy' | 'size' | 'onCorrect'> & { onFollow: (flow: Flow) => void }) {
  const [text, setText] = useState('')
  const notes = (title: string, items: string[]) => items.length > 0 && (
    <details><summary>{title} ({items.length})</summary><ul className="notes">{items.map((item) => <li key={item}>{item}</li>)}</ul></details>
  )
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (await onCorrect(text)) setText('')
  }
  return (
    <>
      <h2>How it works</h2>
      <p>{view.summary}</p>
      {view.flows.length > 0 && <h3>Follow a flow</h3>}
      <ul>{view.flows.map((flow) => <li key={flow.name}><button className="link" onClick={() => onFollow(flow)}>{flow.name}</button> <span className="muted">{flow.steps.length} steps</span></li>)}</ul>
      {notes('Docs and code disagree', view.conflicts)}
      {notes('Claude was unsure about', view.unsure)}
      {notes('Your corrections', view.corrections)}
      <form onSubmit={submit}>
        <label htmlFor="correction">Something wrong?</label>
        <textarea id="correction" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="The worker reads the queue directly, not through the API" required />
        <button disabled={busy}>{busy ? 'Updating…' : 'Correct the map'}</button>
        <p className="muted">Redraws the map with {size}. Later updates keep your corrections.</p>
      </form>
    </>
  )
}

function FlowPanel({ view, flow, step, onStep, onClose }: { view: ArchitectureView; flow: Flow; step: number; onStep: (step: number) => void; onClose: () => void }) {
  const name = (id: string) => view.components.find((c) => c.id === id)!.name
  return (
    <>
      <button className="link" onClick={onClose}>Overview</button>
      <h2>{flow.name}</h2>
      <ol className="steps">
        {flow.steps.map((s, i) => (
          <li key={i}>
            <button onClick={() => onStep(i)} aria-current={i === step ? 'step' : undefined}>
              <strong>{name(s.from)} → {name(s.to)}</strong>
              {s.text}
            </button>
          </li>
        ))}
      </ol>
      <div className="row stepper">
        <button className="quiet" onClick={() => onStep(step - 1)} disabled={step === 0}>Previous</button>
        <button onClick={() => onStep(step + 1)} disabled={step === flow.steps.length - 1}>Next</button>
      </div>
    </>
  )
}

function PartPanel({ view, component, onSelect, onOpen }: { view: ArchitectureView; component: Component; onSelect: (id?: string) => void; onOpen: (path: string) => void }) {
  const files = view.files[component.id] ?? []
  const change = view.changes[component.id]
  const name = (id: string) => view.components.find((c) => c.id === id)!.name
  const open = (path: string) => <button className="link path" onClick={() => onOpen(path)}>{path}</button>
  const links = view.connections.filter((c) => c.from === component.id || c.to === component.id)
  return (
    <>
      <button className="link" onClick={() => onSelect()}>Overview</button>
      <h2>{component.name}</h2>
      <p className="muted">{[KIND_NAMES[component.kind], component.technology, component.boundary].filter(Boolean).join(' · ')}</p>
      {change && (
        <p className="change-note">
          {change.files} {change.files === 1 ? 'file' : 'files'} changed since this was drawn{change.outdated ? ', so it may be out of date.' : ', but nothing that looks structural.'}
        </p>
      )}
      <p>{component.responsibility}</p>
      {links.length > 0 && <h3>Connections</h3>}
      <ul className="links">
        {links.map((c) => {
          const outgoing = c.from === component.id
          const other = outgoing ? c.to : c.from
          return (
            <li key={`${c.from}→${c.to}`}>
              {outgoing ? 'To' : 'From'} <button className="link" onClick={() => onSelect(other)}>{name(other)}</button>: {c.label}
              {c.evidence.length ? <div>{c.evidence.map((path) => <div key={path}>{open(path)}</div>)}</div> : <div className="muted">No file cited for this</div>}
            </li>
          )
        })}
      </ul>
      {files.length > 0 ? (
        <details open={files.length <= 12}>
          <summary>Code ({files.length} {files.length === 1 ? 'file' : 'files'})</summary>
          <ul>{files.slice(0, 200).map((path) => <li key={path}>{open(path)}</li>)}</ul>
          {files.length > 200 && <p className="muted">and {files.length - 200} more</p>}
        </details>
      ) : !['user', 'external'].includes(component.kind) && <p className="muted">No code in this repo was linked to this part.</p>}
    </>
  )
}
