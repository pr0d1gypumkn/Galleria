// The Stripe webhook: only correctly signed notifications may mark an invoice paid. No network is
// used; events are signed locally with the same webhook secret the server is configured with.
import Stripe from 'stripe'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const WEBHOOK_SECRET = vi.hoisted(() => {
  process.env.FEATURE_PAYMENTS = 'true'
  process.env.STRIPE_SECRET_KEY = 'sk_test_not_a_real_key'
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret'
  return 'whsec_test_secret'
})

import { PHOTOGRAPHER, TestServer, startServer } from './helpers'

const stripe = new Stripe('sk_test_not_a_real_key')
const STATUS = 'query ($id: ID!) { invoice(id: $id) { status amountDue payments { amount method } } }'

let s: TestServer
let photographer: string

async function sentInvoice(amount = 50_000) {
  const res = await s.gql(
    'mutation ($input: InvoiceInput!) { createInvoice(input: $input) { id } }',
    { input: { clientEmail: 'card@example.com', dueDate: '2030-01-01', taxRate: 0, items: [{ description: 'Wedding', quantity: 1, unitAmount: amount }] } },
    { token: photographer }
  )
  const id = res.data.createInvoice.id as string
  await s.gql('mutation ($id: ID!) { sendInvoice(id: $id) { id } }', { id }, { token: photographer })
  return id
}

function event(invoiceId: string, opts: { amount?: number; currency?: string; status?: string; sessionId?: string; type?: string } = {}) {
  return JSON.stringify({
    id: `evt_${Math.random().toString(36).slice(2)}`,
    object: 'event',
    type: opts.type ?? 'checkout.session.completed',
    data: {
      object: {
        id: opts.sessionId ?? `cs_test_${Math.random().toString(36).slice(2)}`,
        object: 'checkout.session',
        payment_status: opts.status ?? 'paid',
        amount_total: opts.amount ?? 50_000,
        currency: opts.currency ?? 'cad',
        metadata: { invoice_id: invoiceId },
      },
    },
  })
}

const deliver = (payload: string, secret = WEBHOOK_SECRET) =>
  fetch(`${s.base}/payments/stripe/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }) },
    body: payload,
  })

const status = async (id: string) => (await s.gql(STATUS, { id }, { token: photographer })).data.invoice

beforeAll(async () => {
  s = await startServer()
  photographer = await s.signIn(PHOTOGRAPHER)
})
afterAll(() => s.close())

describe('Stripe webhook', () => {
  it('marks the invoice paid on a signed checkout.session.completed event', async () => {
    const id = await sentInvoice()
    expect((await deliver(event(id))).status).toBe(200)
    expect(await status(id)).toEqual({ status: 'PAID', amountDue: 0, payments: [{ amount: 50_000, method: 'card' }] })
  })

  it('ignores the same event delivered twice', async () => {
    const id = await sentInvoice()
    const payload = event(id, { sessionId: 'cs_test_duplicate' })
    await deliver(payload)
    expect((await deliver(payload)).status).toBe(200)
    expect((await status(id)).payments).toHaveLength(1)
  })

  it('rejects events with a bad or missing signature', async () => {
    const id = await sentInvoice()
    expect((await deliver(event(id), 'whsec_wrong')).status).toBe(400)
    const unsigned = await fetch(`${s.base}/payments/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: event(id),
    })
    expect(unsigned.status).toBe(400)
    expect((await status(id)).status).toBe('SENT')
  })

  it('waits for delayed payment methods to actually succeed', async () => {
    const id = await sentInvoice()
    await deliver(event(id, { status: 'unpaid' }))
    expect((await status(id)).status).toBe('SENT')
    await deliver(event(id, { type: 'checkout.session.async_payment_succeeded' }))
    expect((await status(id)).status).toBe('PAID')
  })

  it('does not count a payment in the wrong currency', async () => {
    const id = await sentInvoice()
    await deliver(event(id, { currency: 'usd' }))
    expect(await status(id)).toMatchObject({ status: 'SENT', payments: [] })
  })

  it('keeps the invoice open if less than the amount due was paid', async () => {
    const id = await sentInvoice()
    await deliver(event(id, { amount: 20_000 }))
    expect(await status(id)).toMatchObject({ status: 'SENT', amountDue: 30_000 })
  })

  it('has no test checkout when real Stripe keys are configured', async () => {
    expect((await fetch(`${s.base}/payments/test-checkout/test_x`)).status).toBe(404)
  })
})
