import React from 'react'
import { gql, useQuery } from '@apollo/client'

const GET_PORTFOLIO = gql`query GetPortfolio { publicPhotos { id title src assignedTo } }`

export default function Portfolio() {
  const { data, loading, error } = useQuery(GET_PORTFOLIO)
  if (loading) return <p>Loading portfolio...</p>
  if (error) return <p>Error: {error.message}</p>

  return (
    <div>
      <h2>Portfolio</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
        {data.publicPhotos.map((p: any) => (
          <div key={p.id}>
            <img src={p.src} alt={p.title} style={{ width: '100%', height: 180, objectFit: 'cover' }} />
            <div>{p.title}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
