// Online payments using the built-in test checkout (what development uses without Stripe keys).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.FEATURE_PAYMENTS = 'true'
})

import { PHOTOGRAPHER, TestServer, errorCode, startServer } from './helpers'
import { mailsTo } from './mailbox'

const PAYABLE = 'query ($id: ID!) { invoice(id: $id) { status canPayOnline amountDue payments { amount method } } }'
const PAY = 'mutation ($id: ID!) { payInvoice(id: $id) }'

let s: TestServer
let photographer: string
let client: string

async function sentInvoice(amount = 25_000, clientEmail = 'payer@example.com') {
  const created = await s.gql(
    'mutation ($input: InvoiceInput!) { createInvoice(input: $input) { id } }',
    { input: { clientEmail, dueDate: '2030-01-01', taxRate: 0, items: [{ description: 'Session', quantity: 1, unitAmount: amount }] } },
    { token: photographer }
  )
  const id = created.data.createInvoice.id as string
  await s.gql('mutation ($id: ID!) { sendInvoice(id: $id) { id } }', { id }, { token: photographer })
  return id
}

/** Starts checkout as the client and returns the test checkout page path. */
async function startCheckout(id: string) {
  const res = await s.gql(PAY, { id }, { token: client })
  if (!res.data) throw new Error(JSON.stringify(res.errors))
  const url = new URL(res.data.payInvoice)
  return url.pathname
}

const submit = (path: string, action: 'pay' | 'cancel') =>
  fetch(`${s.base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `action=${action}`,
    redirect: 'manual',
  })

beforeAll(async () => {
  s = await startServer()
  photographer = await s.signIn(PHOTOGRAPHER)
  await sentInvoice() // lets payer@example.com sign in
  client = await s.signIn('payer@example.com')
})
afterAll(() => s.close())

describe('feature switch', () => {
  it('reports both features as enabled', async () => {
    expect((await s.gql('{ enabledFeatures }')).data.enabledFeatures).toEqual(['invoices', 'payments'])
  })
})

describe('who can pay', () => {
  it('offers online payment to the client on a sent invoice', async () => {
    const id = await sentInvoice()
    expect((await s.gql(PAYABLE, { id }, { token: client })).data.invoice.canPayOnline).toBe(true)
    expect((await s.gql(PAYABLE, { id }, { token: photographer })).data.invoice.canPayOnline).toBe(false)
  })

  it('does not let the photographer start a payment', async () => {
    const id = await sentInvoice()
    expect(errorCode(await s.gql(PAY, { id }, { token: photographer }))).toBe('FORBIDDEN')
  })

  it("does not let another client pay someone else's invoice", async () => {
    const theirs = await sentInvoice(25_000, 'someone-else@example.com')
    expect(errorCode(await s.gql(PAY, { id: theirs }, { token: client }))).toBe('FORBIDDEN')
  })

  it('refuses void invoices and amounts too small to charge', async () => {
    const voided = await sentInvoice()
    await s.gql('mutation ($id: ID!) { voidInvoice(id: $id) { id } }', { id: voided }, { token: photographer })
    expect(errorCode(await s.gql(PAY, { id: voided }, { token: client }))).toBe('BAD_USER_INPUT')

    const tiny = await sentInvoice(25)
    expect((await s.gql(PAYABLE, { id: tiny }, { token: client })).data.invoice.canPayOnline).toBe(false)
    expect(errorCode(await s.gql(PAY, { id: tiny }, { token: client }))).toBe('BAD_USER_INPUT')
  })
})

describe('checkout', () => {
  it('marks the invoice paid once the payment completes, and emails receipts', async () => {
    const id = await sentInvoice(31_500)
    const path = await startCheckout(id)

    const page = await fetch(`${s.base}${path}`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('$315.00')

    const before = mailsTo('payer@example.com').length
    const done = await submit(path, 'pay')
    expect(done.status).toBe(303)
    expect(done.headers.get('location')).toBe(`http://localhost:5173/invoices/${id}?payment=success`)

    const inv = (await s.gql(PAYABLE, { id }, { token: client })).data.invoice
    expect(inv).toMatchObject({ status: 'PAID', amountDue: 0, canPayOnline: false, payments: [{ amount: 31_500, method: 'card' }] })
    await vi.waitFor(() => expect(mailsTo('payer@example.com').slice(before).map((m) => m.subject)).toEqual([expect.stringMatching(/^Receipt for invoice/)]))
  })

  it('charges only what is still due after a partial payment', async () => {
    const id = await sentInvoice(40_000)
    await s.gql('mutation ($id: ID!) { recordPayment(invoiceId: $id, amount: 15000) { id } }', { id }, { token: photographer })
    const page = await fetch(`${s.base}${await startCheckout(id)}`)
    expect(await page.text()).toContain('$250.00')
  })

  it('leaves the invoice unpaid when the client cancels', async () => {
    const id = await sentInvoice()
    const res = await submit(await startCheckout(id), 'cancel')
    expect(res.headers.get('location')).toBe(`http://localhost:5173/invoices/${id}?payment=cancelled`)
    expect((await s.gql(PAYABLE, { id }, { token: client })).data.invoice.status).toBe('SENT')
  })

  it('cannot be completed twice', async () => {
    const id = await sentInvoice()
    const path = await startCheckout(id)
    await submit(path, 'pay')
    expect((await submit(path, 'pay')).status).toBe(404)
    expect((await s.gql(PAYABLE, { id }, { token: client })).data.invoice.payments).toHaveLength(1)
  })

  it('rejects made-up checkout links', async () => {
    expect((await fetch(`${s.base}/payments/test-checkout/test_nope`)).status).toBe(404)
    expect((await submit('/payments/test-checkout/test_nope', 'pay')).status).toBe(404)
  })
})
