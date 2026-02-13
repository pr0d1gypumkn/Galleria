import React, { useState } from 'react'
import { gql, useMutation, useQuery } from '@apollo/client'

const GET_USERS = gql`query GetUsers { users { id name role } }`
const GET_PHOTOS = gql`query GetAllPhotos { photos { id title src assignedTo } }`
const ADD_PHOTO = gql`mutation AddPhoto($title: String!, $src: String!) { addPhoto(title: $title, src: $src) { id title src assignedTo } }`
const ASSIGN_PHOTO = gql`mutation AssignPhoto($photoId: ID!, $userId: ID!) { assignPhoto(photoId: $photoId, userId: $userId) { id assignedTo } }`

export default function AdminPanel() {
  const { data: usersData } = useQuery(GET_USERS)
  const { data: photosData } = useQuery(GET_PHOTOS)
  const [addPhoto] = useMutation(ADD_PHOTO, { refetchQueries: [{ query: GET_PHOTOS }] })
  const [assignPhoto] = useMutation(ASSIGN_PHOTO, { refetchQueries: [{ query: GET_PHOTOS }] })

  const [title, setTitle] = useState('')
  const [src, setSrc] = useState('')

  function submitAdd(e: React.FormEvent) {
    e.preventDefault()
    if (!title || !src) return
    addPhoto({ variables: { title, src } })
    setTitle('')
    setSrc('')
  }

  return (
    <div style={{ padding: 20 }}>
      <h2>Admin Panel</h2>

      <section style={{ marginBottom: 20 }}>
        <h3>Add Photo</h3>
        <form onSubmit={submitAdd}>
          <div>
            <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div style={{ marginTop: 8 }}>
            <input placeholder="Image URL" value={src} onChange={(e) => setSrc(e.target.value)} />
          </div>
          <div style={{ marginTop: 8 }}>
            <button type="submit">Add</button>
          </div>
        </form>
      </section>

      <section>
        <h3>Assign Photos</h3>
        <div>
          {photosData?.photos.map((p: any) => (
            <div key={p.id} style={{ marginBottom: 8, borderBottom: '1px solid #eee', paddingBottom: 8 }}>
              <div>{p.title}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                {usersData?.users.map((u: any) => (
                  <button key={u.id} onClick={() => assignPhoto({ variables: { photoId: p.id, userId: u.id } })}>
                    Assign to {u.id}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
