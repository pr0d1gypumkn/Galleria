import React, { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { gql, useMutation, useQuery } from '@apollo/client'
import { useViewer } from '../auth'
import { Slot } from '../featureKit'
import { SHOOTS } from './Shoots'
import PhotoUploader from './PhotoUploader'

const SHOOT_FIELDS = `id title description date sharedWith photos { id title src downloadUrl }`

const SHOOT = gql`query Shoot($id: ID!) { shoot(id: $id) { ${SHOOT_FIELDS} } }`
const REMOVE_PHOTO = gql`mutation RemovePhoto($photoId: ID!) { removePhoto(photoId: $photoId) }`
const SHARE = gql`
  mutation Share($shootId: ID!, $email: String!) { shareShoot(shootId: $shootId, email: $email) { ${SHOOT_FIELDS} } }
`
const UNSHARE = gql`
  mutation Unshare($shootId: ID!, $email: String!) { unshareShoot(shootId: $shootId, email: $email) { ${SHOOT_FIELDS} } }
`
const DELETE_SHOOT = gql`mutation DeleteShoot($id: ID!) { deleteShoot(id: $id) }`

function SharePanel({ shoot }: { shoot: any }) {
  const [email, setEmail] = useState('')
  const [share, { loading, error }] = useMutation(SHARE)
  const [unshare] = useMutation(UNSHARE)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    await share({ variables: { shootId: shoot.id, email } })
    setEmail('')
  }

  return (
    <section className="card stack">
      <h3>Shared with</h3>
      <p className="muted small">
        Each person gets an email with a link. They sign in with that email and a one-time code, and only see shoots
        shared with them. Removing someone revokes access immediately.
      </p>
      {shoot.sharedWith.length === 0 ? (
        <p className="muted">Not shared with anyone yet.</p>
      ) : (
        <ul className="chips">
          {shoot.sharedWith.map((e: string) => (
            <li key={e}>
              {e}
              <button
                className="link"
                aria-label={`Remove ${e}`}
                onClick={() => unshare({ variables: { shootId: shoot.id, email: e } })}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="row">
        <input type="email" required placeholder="client@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button type="submit" disabled={loading}>Share</button>
      </form>
      {error && <p className="error">{error.message}</p>}
    </section>
  )
}

export default function ShootDetail() {
  const { id = '' } = useParams()
  const { viewer } = useViewer()
  const navigate = useNavigate()
  const { data, loading, error, refetch } = useQuery(SHOOT, { variables: { id } })
  const [removePhoto] = useMutation(REMOVE_PHOTO, { refetchQueries: [SHOOT, SHOOTS] })
  const [deleteShoot] = useMutation(DELETE_SHOOT, { refetchQueries: [SHOOTS] })

  if (loading) return <p className="muted">Loading…</p>
  if (error || !data?.shoot)
    return (
      <div className="card narrow stack">
        <h2>Can't open this shoot</h2>
        <p className="muted">It doesn't exist, or it hasn't been shared with {viewer?.email ?? 'this email'}.</p>
        <Link to="/shoots">Back to your shoots</Link>
      </div>
    )

  const shoot = data.shoot
  const isOwner = viewer?.isPhotographer

  async function handleDelete() {
    if (!confirm(`Delete "${shoot.title}"? Clients will lose access.`)) return
    await deleteShoot({ variables: { id: shoot.id } })
    navigate('/shoots')
  }

  return (
    <div className="stack-lg">
      <div>
        <Link to="/shoots" className="small">← All shoots</Link>
        <h2>{shoot.title}</h2>
        <p className="muted">
          {shoot.date}
          {shoot.description && ` · ${shoot.description}`}
        </p>
      </div>

      {isOwner && (
        <div className="two-col">
          <SharePanel shoot={shoot} />
          <PhotoUploader shootId={shoot.id} onUploaded={() => refetch()} />
        </div>
      )}

      <Slot name="shoot.panel" shoot={shoot} isOwner={Boolean(isOwner)} />

      {shoot.photos.length === 0 ? (
        <p className="muted">No photos in this shoot yet.</p>
      ) : (
        <div className="grid">
          {shoot.photos.map((p: any) => (
            <figure key={p.id} className="photo">
              <a href={p.src} target="_blank" rel="noreferrer">
                <img src={p.src} alt={p.title} loading="lazy" />
              </a>
              <figcaption>
                <span>{p.title}</span>
                <span className="row">
                  <a href={p.downloadUrl} className="small">Download</a>
                  {isOwner && (
                    <button
                      className="link danger"
                      onClick={() => confirm(`Remove "${p.title}"?`) && removePhoto({ variables: { photoId: p.id } })}
                    >
                      Remove
                    </button>
                  )}
                </span>
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      {isOwner && (
        <button className="danger-btn" onClick={handleDelete}>Delete shoot</button>
      )}
    </div>
  )
}
