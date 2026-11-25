import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TestServer, startServer } from './helpers'

let s: TestServer

beforeAll(async () => {
  s = await startServer()
})
afterAll(() => s.close())

describe('HTTP basics', () => {
  it('reports health, checking the database', async () => {
    const res = await fetch(`${s.base}/healthz`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('sends security headers on every response', async () => {
    const res = await fetch(`${s.base}/healthz`)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('x-powered-by')).toBeNull()
  })

  it('returns 404 for unknown photos', async () => {
    expect((await fetch(`${s.base}/files/does-not-exist`)).status).toBe(404)
  })

  it('only allows the web app origin to call the API from a browser', async () => {
    const res = await fetch(`${s.base}/graphql`, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    })
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
  })

  it('blocks GraphQL requests a browser could send cross-site without a preflight', async () => {
    const res = await fetch(`${s.base}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ query: '{ me { email } }' }),
    })
    expect(res.status).toBe(400)
  })
})
