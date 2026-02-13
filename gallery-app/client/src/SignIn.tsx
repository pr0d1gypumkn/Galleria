import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'

export default function SignIn() {
  const [userId, setUserId] = useState('')
  const [role, setRole] = useState('CUSTOMER')
  const navigate = useNavigate()

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    // store in localStorage for dev; server reads headers from these
    localStorage.setItem('userId', userId)
    localStorage.setItem('userRole', role)
    navigate('/')
  }

  return (
    <div style={{ maxWidth: 420, margin: '40px auto' }}>
      <h2>Sign In (dev)</h2>
      <form onSubmit={handleSubmit}>
        <div>
          <label>User ID</label>
          <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="e.g. c1 or admin" />
        </div>
        <div style={{ marginTop: 8 }}>
          <label>Role</label>
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="CUSTOMER">Customer</option>
            <option value="ADMIN">Admin</option>
          </select>
        </div>
        <div style={{ marginTop: 12 }}>
          <button type="submit">Sign in</button>
        </div>
      </form>
    </div>
  )
}
