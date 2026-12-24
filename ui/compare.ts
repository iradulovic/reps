import type { Link } from '../src/types.ts'

export type Verdict = 'found' | 'missed' | 'wrong'

type Pair = Pick<Link, 'from' | 'to'>

/** Checks drawn links against the real ones. Direction matters unless `anyDirection` is set. */
export function compareLinks(drawn: Pair[], real: Link[], anyDirection = false) {
  const key = ({ from, to }: Pair) => (anyDirection ? [from, to].sort() : [from, to]).join('\0')
  const drawnKeys = new Set(drawn.map(key))
  const realKeys = new Set(real.map(key))
  return [
    ...real.map((link) => ({ ...link, verdict: (drawnKeys.has(key(link)) ? 'found' : 'missed') as Verdict })),
    ...drawn.filter((link) => !realKeys.has(key(link))).map(({ from, to }) => ({ from, to, imports: 0, verdict: 'wrong' as Verdict })),
  ]
}
