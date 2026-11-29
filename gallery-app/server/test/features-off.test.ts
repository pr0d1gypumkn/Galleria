// With every optional feature switched off, the app is exactly the core photo-sharing app.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.FEATURE_INVOICES = 'false'
  process.env.FEATURE_PAYMENTS = 'false'
})

import { db } from '../src/store'
import { PHOTOGRAPHER, TestServer, errorCode, startServer } from './helpers'

let s: TestServer
let photographer: string

beforeAll(async () => {
  s = await startServer()
  photographer = await s.signIn(PHOTOGRAPHER)
})
afterAll(() => s.close())

describe('with invoices and payments off', () => {
  it('reports no enabled features', async () => {
    expect((await s.gql('{ enabledFeatures }')).data.enabledFeatures).toEqual([])
  })

  it('has no invoice queries, mutations or fields', async () => {
    expect(errorCode(await s.gql('{ invoices { id } }', {}, { token: photographer }))).toBe('GRAPHQL_VALIDATION_FAILED')
    expect(errorCode(await s.gql('mutation { payInvoice(id: "x") }', {}, { token: photographer }))).toBe('GRAPHQL_VALIDATION_FAILED')
    const shoot = await s.createShoot(photographer, 'Core only')
    expect(errorCode(await s.gql('query ($id: ID!) { shoot(id: $id) { invoices { id } } }', { id: shoot }, { token: photographer }))).toBe(
      'GRAPHQL_VALIDATION_FAILED'
    )
  })

  it('creates no invoice tables', () => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name)
    expect(tables.filter((t) => t.startsWith('invoice'))).toEqual([])
  })

  it('serves no payment routes', async () => {
    expect((await fetch(`${s.base}/payments/stripe/webhook`, { method: 'POST' })).status).toBe(404)
    expect((await fetch(`${s.base}/payments/test-checkout/test_x`)).status).toBe(404)
  })

  it('still shares shoots as usual', async () => {
    const shoot = await s.createShoot(photographer, 'Still works', ['core@example.com'])
    const client = await s.signIn('core@example.com')
    expect((await s.gql('{ shoots { id } }', {}, { token: client })).data.shoots).toEqual([{ id: shoot }])
  })
})
