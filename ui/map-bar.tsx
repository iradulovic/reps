import { useEffect, useState, type ReactNode } from 'react'
import type { Project } from '../src/types.ts'
import { api } from './session.ts'

export function MapBar({ id, active, children }: { id: string; active: 'architecture' | 'code'; children?: ReactNode }) {
  const [name, setName] = useState('Back')
  useEffect(() => { api<Project>('GET', `/projects/${id}`).then((p) => setName(p.name), () => {}) }, [id])
  const tab = (key: typeof active, label: string, path: string) =>
    <a href={`#/projects/${id}/${path}`} aria-current={active === key ? 'page' : undefined}>{label}</a>
  return (
    <header className="map-bar">
      <a href={`#/projects/${id}`}>{name}</a>
      <nav aria-label="Maps">{tab('architecture', 'Architecture', 'map')}{tab('code', 'Code dependencies', 'map/code')}</nav>
      {children}
    </header>
  )
}
