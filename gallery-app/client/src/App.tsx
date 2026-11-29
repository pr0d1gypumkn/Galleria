import React from 'react'
import { BrowserRouter, Routes, Route, Link, NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { gql, useApolloClient, useMutation, useQuery } from '@apollo/client'
import SignIn from './SignIn'
import Portfolio from './components/Portfolio'
import Shoots from './components/Shoots'
import ShootDetail from './components/ShootDetail'
import { clearToken, useViewer } from './auth'
import { ALL_FEATURES } from './features'
import { FeaturesProvider, useFeatures } from './featureKit'

const ENABLED_FEATURES = gql`query EnabledFeatures { enabledFeatures }`

const SIGN_OUT = gql`mutation SignOut { signOut }`

function Nav() {
  const { viewer } = useViewer()
  const [signOut] = useMutation(SIGN_OUT)
  const client = useApolloClient()
  const navigate = useNavigate()
  const features = useFeatures()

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
        {viewer &&
          features.flatMap((f) => f.navLinks?.(viewer) ?? []).map((l) => (
            <NavLink key={l.to} to={l.to}>{l.label}</NavLink>
          ))}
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

function AppRoutes() {
  const features = useFeatures()
  return (
    <Routes>
      <Route path="/" element={<Portfolio />} />
      <Route path="/signin" element={<SignIn />} />
      <Route path="/shoots" element={<RequireAuth><Shoots /></RequireAuth>} />
      <Route path="/shoots/:id" element={<RequireAuth><ShootDetail /></RequireAuth>} />
      {features.flatMap((f) =>
        (f.routes ?? []).map((r) => (
          <Route key={r.path} path={r.path} element={r.requiresSignIn ? <RequireAuth>{r.element}</RequireAuth> : r.element} />
        ))
      )}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  // Which optional features the server has switched on. Routes wait for this so a deep link to
  // e.g. /invoices/123 isn't redirected away before the feature's routes exist.
  const { data, error } = useQuery<{ enabledFeatures: string[] }>(ENABLED_FEATURES)
  const enabled = data ? ALL_FEATURES.filter((f) => data.enabledFeatures.includes(f.name)) : error ? [] : null

  return (
    <BrowserRouter>
      <FeaturesProvider value={enabled ?? []}>
      <div className="app">
        <Nav />
        <main>{enabled ? <AppRoutes /> : <p className="muted">Loading…</p>}</main>
      </div>
      </FeaturesProvider>
    </BrowserRouter>
  )
}
