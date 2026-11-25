import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { gql, useMutation, useQuery } from '@apollo/client'
import { useViewer } from '../auth'

export const SHOOTS = gql`
  query Shoots {
    shoots { id title description date photoCount coverSrc sharedWith }
  }
`

const CREATE_SHOOT = gql`
  mutation CreateShoot($title: String!, $description: String, $date: String!) {
    createShoot(title: $title, description: $description, date: $date) { id }
  }
`

function NewShootForm() {
  const today = new Date().toISOString().slice(0, 10)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [date, setDate] = useState(today)
  const [createShoot, { loading, error }] = useMutation(CREATE_SHOOT, { refetchQueries: [SHOOTS] })
  const navigate = useNavigate()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const { data } = await createShoot({ variables: { title, description, date } })
    navigate(`/shoots/${data.createShoot.id}`)
  }

  return (
    <form onSubmit={submit} className="card stack">
      <h3>New shoot</h3>
      <input required placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
      <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
      <button type="submit" disabled={loading}>Create shoot</button>
      {error && <p className="error">{error.message}</p>}
    </form>
  )
}

export default function Shoots() {
  const { viewer } = useViewer()
  const { data, loading, error } = useQuery(SHOOTS, { fetchPolicy: 'cache-and-network' })

  if (loading && !data) return <p className="muted">Loading shoots…</p>
  if (error) return <p className="error">{error.message}</p>

  const shoots = data?.shoots ?? []

  return (
    <div className="stack-lg">
      <h2>{viewer?.isPhotographer ? 'All shoots' : 'Your shoots'}</h2>
      {viewer?.isPhotographer && <NewShootForm />}
      {shoots.length === 0 ? (
        <p className="muted">{viewer?.isPhotographer ? 'No shoots yet.' : 'Nothing has been shared with you yet.'}</p>
      ) : (
        <div className="grid">
          {shoots.map((s: any) => (
            <Link key={s.id} to={`/shoots/${s.id}`} className="shoot-card">
              {s.coverSrc ? <img src={s.coverSrc} alt="" /> : <div className="cover-empty">No photos yet</div>}
              <div className="shoot-meta">
                <strong>{s.title}</strong>
                <span className="muted small">
                  {s.date} · {s.photoCount} photo{s.photoCount === 1 ? '' : 's'}
                  {s.sharedWith && ` · shared with ${s.sharedWith.length}`}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
