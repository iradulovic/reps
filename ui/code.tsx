import { useEffect, useMemo, useRef, useState } from 'react'
import type { CodeFile, DiffFile } from '../src/types.ts'
import { highlight, plain, type Token } from './highlight.ts'
import { api } from './session.ts'
import './code.css'

/** Shows plain text at once, then swaps in colours when they're ready. */
function useTokens(path: string, text: string): Token[][] {
  const [tokens, setTokens] = useState(() => plain(text))
  useEffect(() => {
    let current = true
    setTokens(plain(text))
    highlight(path, text).then((lines) => { if (current) setTokens(lines) })
    return () => { current = false }
  }, [path, text])
  return tokens
}

// An empty line needs a <br>, or it disappears when the code is copied.
const Line = ({ tokens }: { tokens: Token[] | undefined }) =>
  <code>{tokens?.some((token) => token.text) ? tokens.map((token, i) => <span key={i} style={token.style}>{token.text}</span>) : <br />}</code>

function Code({ path, text }: CodeFile) {
  const lines = useTokens(path, text.replace(/\r?\n$/, ''))
  return (
    <pre className="code" tabIndex={0}>
      {lines.map((tokens, i) => <div className="line" key={i}><span className="number">{i + 1}</span><Line tokens={tokens} /></div>)}
    </pre>
  )
}

/** A large overlay showing one file from the latest commit. */
export function FileDialog({ projectId, path, onClose }: { projectId: string; path: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [file, setFile] = useState<CodeFile>()
  const [error, setError] = useState('')

  useEffect(() => {
    dialog.current?.showModal()
    api<CodeFile>('GET', `/projects/${projectId}/file?path=${encodeURIComponent(path)}`).then(setFile, (e) => setError(e.message))
  }, [projectId, path])

  return (
    <dialog className="file" ref={dialog} aria-label={path} onClose={onClose} onClick={(e) => { if (e.target === dialog.current) dialog.current.close() }}>
      <div className="file-body">
        <div className="file-bar">
          <h2>{path}</h2>
          {file && <span className="muted">{file.text.split('\n').length.toLocaleString()} lines</span>}
          <button className="quiet" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {file && <Code {...file} />}
      </div>
    </dialog>
  )
}

export function Diff({ files }: { files: DiffFile[] }) {
  return files.map((file) => <DiffSection key={file.path} file={file} />)
}

function DiffSection({ file }: { file: DiffFile }) {
  const lines = file.hunks.flatMap((hunk) => hunk.lines)
  const count = (kind: string) => lines.filter((line) => line.kind === kind).length
  // Big files, such as lockfiles, start closed and are only rendered when opened.
  const [open, setOpen] = useState(lines.length <= 400)
  return (
    <details className="diff" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="path">{file.path}</span>
        {file.status !== 'changed' && <span className="muted">{file.status === 'added' ? 'New file' : 'Deleted'}</span>}
        <span className="counts"><span className="plus">+{count('added')}</span> <span className="minus">−{count('deleted')}</span></span>
      </summary>
      {open && (lines.length
        ? <div className="hunks" tabIndex={0}>{file.hunks.map((hunk, i) => <Hunk key={i} path={file.path} hunk={hunk} />)}</div>
        : <p className="muted">{file.binary ? 'Binary file' : 'No text changes'}</p>)}
    </details>
  )
}

function Hunk({ path, hunk }: { path: string; hunk: DiffFile['hunks'][number] }) {
  // Old and new code are coloured separately, because mixed together they aren't valid code.
  const [before, after] = useMemo(() => [
    hunk.lines.filter((line) => line.kind !== 'added').map((line) => line.text).join('\n'),
    hunk.lines.filter((line) => line.kind !== 'deleted').map((line) => line.text).join('\n'),
  ], [hunk])
  const oldLines = useTokens(path, before)
  const newLines = useTokens(path, after)
  let o = 0
  let n = 0
  return (
    <pre className="code">
      {hunk.lines.map((line, i) => {
        const tokens = line.kind === 'deleted' ? oldLines[o] : newLines[n]
        if (line.kind !== 'added') o++
        if (line.kind !== 'deleted') n++
        return (
          <div className={`line ${line.kind}`} key={i}>
            <span className="number">{line.before}</span>
            <span className="number">{line.after}</span>
            <span className="sign">{line.kind === 'added' ? '+' : line.kind === 'deleted' ? '−' : ' '}</span>
            <Line tokens={tokens} />
          </div>
        )
      })}
    </pre>
  )
}
