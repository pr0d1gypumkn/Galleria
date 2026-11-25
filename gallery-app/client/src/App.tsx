import React from 'react'
import { BrowserRouter, Routes, Route, Link, NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { gql, useApolloClient, useMutation } from '@apollo/client'
import SignIn from './SignIn'
import Portfolio from './components/Portfolio'
import Shoots from './components/Shoots'
import ShootDetail from './components/ShootDetail'
import { clearToken, useViewer } from './auth'

const SIGN_OUT = gql`mutation SignOut { signOut }`

function Nav() {
  const { viewer } = useViewer()
  const [signOut] = useMutation(SIGN_OUT)
  const client = useApolloClient()
  const navigate = useNavigate()

  async function handleSignOut() {
    await signOut().catch(() => {})
    clearToken()
    await client.resetStore()
    navigate('/')
  }

  return (
    <nav className="nav">
      <Link to="/" className="brand">OttoFocus</Link>
      <div className="nav-links">
        <NavLink to="/" end>Portfolio</NavLink>
        {viewer && <NavLink to="/shoots">{viewer.isPhotographer ? 'Shoots' : 'My shoots'}</NavLink>}
        {viewer ? (
          <>
            <span className="muted small">{viewer.email}</span>
            <button className="link" onClick={handleSignOut}>Sign out</button>
          </>
        ) : (
          <NavLink to="/signin">Sign in</NavLink>
        )}
      </div>
    </nav>
  )
}

/** Sends signed-out visitors to sign in, then back to where they were going. */
function RequireAuth({ children }: { children: React.ReactElement }) {
  const { viewer, loading } = useViewer()
  const location = useLocation()
  if (loading) return <p className="muted">Loading…</p>
  if (!viewer) return <Navigate to={`/signin?next=${encodeURIComponent(location.pathname)}`} replace />
  return children
}

export default function App() {
  return (
    <BrowserRouter>
      <div className="app">
        <Nav />
        <main>
          <Routes>
            <Route path="/" element={<Portfolio />} />
            <Route path="/signin" element={<SignIn />} />
            <Route path="/shoots" element={<RequireAuth><Shoots /></RequireAuth>} />
            <Route path="/shoots/:id" element={<RequireAuth><ShootDetail /></RequireAuth>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  )
}
