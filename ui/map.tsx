import '@xyflow/react/dist/style.css'
import { ArchitectureMap } from './architecture.tsx'
import { Dependencies } from './dependencies.tsx'
import './map.css'

export default function MapPage({ id, code }: { id: string; code: boolean }) {
  return <div className="map-page">{code ? <Dependencies id={id} /> : <ArchitectureMap id={id} />}</div>
}
