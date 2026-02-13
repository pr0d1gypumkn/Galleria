import React from 'react'
import { gql, useQuery } from '@apollo/client'
import AdminPanel from './AdminPanel'

const GET_ALL_PHOTOS = gql`
  query GetAllPhotos {
    photos {
      id
      title
      src
      assignedTo
    }
  }
`

const GET_PHOTOS_FOR_USER = gql`
  query GetPhotosForUser($userId: ID!) {
    photosForUser(userId: $userId) {
      id
      title
      src
      assignedTo
    }
  }
`

export default function Gallery() {
  const userId = localStorage.getItem('userId') || ''
  const userRole = localStorage.getItem('userRole') || ''

  const { loading: loadingAll, error: errorAll, data: dataAll } = useQuery(GET_ALL_PHOTOS, {
    skip: userRole !== 'ADMIN',
  })

  const { loading: loadingUser, error: errorUser, data: dataUser } = useQuery(GET_PHOTOS_FOR_USER, {
    variables: { userId },
    skip: !userId || userRole === 'ADMIN',
  })

  const loading = userRole === 'ADMIN' ? loadingAll : loadingUser
  const error = userRole === 'ADMIN' ? errorAll : errorUser
  const photos = userRole === 'ADMIN' ? dataAll?.photos : dataUser?.photosForUser

  if (loading) return <p>Loading...</p>
  if (error) return <p>Error: {error.message}</p>

  return (
    <div>
      {userRole === 'ADMIN' && (
        <div style={{ marginBottom: 20 }}>
          <AdminPanel />
        </div>
      )}

      <h2>{userRole === 'ADMIN' ? 'All Photos' : 'Your Photos'}</h2>
      <div className="gallery">
        {photos && photos.length > 0 ? (
          photos.map((p: any) => (
            <div key={p.id} className="photo">
              <img src={p.src} alt={p.title} />
              <div className="title">{p.title}</div>
            </div>
          ))
        ) : (
          <div>No photos to show.</div>
        )}
      </div>
    </div>
  )
}
