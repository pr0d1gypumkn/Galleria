import React from 'react'
import { gql, useMutation, useQuery } from '@apollo/client'
import { useViewer } from '../auth'
import PhotoUploader from './PhotoUploader'

const GET_PORTFOLIO = gql`query GetPortfolio { publicPhotos { id title src } }`
const REMOVE_PHOTO = gql`mutation RemovePortfolioPhoto($photoId: ID!) { removePhoto(photoId: $photoId) }`

export default function Portfolio() {
  const { viewer } = useViewer()
  const { data, loading, error, refetch } = useQuery(GET_PORTFOLIO)
  const [removePhoto] = useMutation(REMOVE_PHOTO, { refetchQueries: [GET_PORTFOLIO] })

  if (loading) return <p className="muted">Loading portfolio…</p>
  if (error) return <p className="error">{error.message}</p>

  return (
    <div className="stack-lg">
      <h2>Portfolio</h2>
      {viewer?.isPhotographer && (
        <>
          <p className="muted small">Portfolio photos are public: anyone can see them without signing in.</p>
          <PhotoUploader onUploaded={() => refetch()} />
        </>
      )}
      {data.publicPhotos.length === 0 ? (
        <p className="muted">No portfolio photos yet.</p>
      ) : (
        <div className="grid">
          {data.publicPhotos.map((p: any) => (
            <figure key={p.id} className="photo">
              <img src={p.src} alt={p.title} loading="lazy" />
              {viewer?.isPhotographer && (
                <figcaption>
                  <span>{p.title}</span>
                  <button
                    className="link danger"
                    onClick={() => confirm(`Remove "${p.title}" from the portfolio?`) && removePhoto({ variables: { photoId: p.id } })}
                  >
                    Remove
                  </button>
                </figcaption>
              )}
            </figure>
          ))}
        </div>
      )}
    </div>
  )
}
