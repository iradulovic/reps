import type { Link } from '../src/types.ts'

export type Verdict = 'found' | 'missed' | 'wrong'

/** Checks drawn links against the real ones. Direction matters. */
export function compareLinks(drawn: Pick<Link, 'from' | 'to'>[], real: Link[]) {
  const key = (link: Pick<Link, 'from' | 'to'>) => `${link.from}\0${link.to}`
  const drawnKeys = new Set(drawn.map(key))
  const realKeys = new Set(real.map(key))
  return [
    ...real.map((link) => ({ ...link, verdict: (drawnKeys.has(key(link)) ? 'found' : 'missed') as Verdict })),
    ...drawn.filter((link) => !realKeys.has(key(link))).map(({ from, to }) => ({ from, to, imports: 0, verdict: 'wrong' as Verdict })),
  ]
}
