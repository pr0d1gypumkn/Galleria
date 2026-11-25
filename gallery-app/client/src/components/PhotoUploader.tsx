import React, { useRef, useState } from 'react'
import { API_ORIGIN, getToken } from '../auth'

type Props = {
  /** Omit to upload to the public portfolio. */
  shootId?: string
  onUploaded: () => void
}

const BATCH = 10 // files per request, so one big selection doesn't become one huge request

export default function PhotoUploader({ shootId, onUploaded }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [messages, setMessages] = useState<string[]>([])
  const [dragging, setDragging] = useState(false)

  async function uploadFiles(files: File[]) {
    if (!files.length) return
    setMessages([])
    setProgress({ done: 0, total: files.length })
    const problems: string[] = []

    for (let i = 0; i < files.length; i += BATCH) {
      const batch = files.slice(i, i + BATCH)
      const form = new FormData()
      if (shootId) form.append('shootId', shootId)
      batch.forEach((f) => form.append('photos', f))
      try {
        const res = await fetch(`${API_ORIGIN}/upload`, {
          method: 'POST',
          headers: { authorization: `Bearer ${getToken() ?? ''}` },
          body: form,
        })
        const body = await res.json().catch(() => ({}))
        if (body.rejected) body.rejected.forEach((r: any) => problems.push(`${r.name}: ${r.reason}`))
        else if (!res.ok) problems.push(body.error || `Upload failed (${res.status})`)
      } catch {
        problems.push('Upload failed: could not reach the server')
      }
      setProgress({ done: Math.min(i + BATCH, files.length), total: files.length })
    }

    setProgress(null)
    setMessages(problems)
    if (input.current) input.current.value = ''
    onUploaded()
  }

  return (
    <div
      className={`card stack dropzone${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        uploadFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <h3>{shootId ? 'Add photos' : 'Add portfolio photos'}</h3>
      <p className="muted small">Drop JPEG, PNG, WebP, GIF or AVIF files here, or choose them.</p>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        multiple
        disabled={!!progress}
        onChange={(e) => uploadFiles(Array.from(e.target.files ?? []))}
      />
      {progress && (
        <div className="stack">
          <progress value={progress.done} max={progress.total} />
          <span className="muted small">
            Uploading {progress.done} / {progress.total}…
          </span>
        </div>
      )}
      {messages.map((m) => (
        <p key={m} className="error small">{m}</p>
      ))}
    </div>
  )
}
