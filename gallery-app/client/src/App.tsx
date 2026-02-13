import React from 'react'
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom'
import Gallery from './components/Gallery'
import SignIn from './SignIn'
import Portfolio from './components/Portfolio'

export default function App() {
  return (
    <BrowserRouter>
      <div className="app">
        <nav style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <h1 style={{ margin: 0 }}>OttoFocus</h1>
          <div style={{ marginLeft: 'auto' }}>
            <Link to="/">Portfolio</Link> | <Link to="/gallery">Gallery</Link> |{' '}
            <Link to="/signin">Sign In</Link>
          </div>
        </nav>

        <Routes>
          <Route path="/signin" element={<SignIn />} />
          <Route
            path="/gallery"
            element={
              <div style={{ paddingTop: 20 }}>
                <Gallery />
              </div>
            }
          />
          <Route
            path="/"
            element={
              <div style={{ paddingTop: 20 }}>
                <Portfolio />
              </div>
            }
          />
        </Routes>
      </div>
    </BrowserRouter>
  )
}
