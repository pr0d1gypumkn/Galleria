// Invoicing with its default settings: invoices on, online payments off.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PHOTOGRAPHER, TestServer, errorCode, newIp, startServer } from './helpers'
import { mailsTo } from './mailbox'

const FIELDS = `id number status isOverdue clientEmail currency subtotal taxRate tax total amountPaid amountDue
  issueDate dueDate shoot { id } items { description quantity unitAmount amount } payments { amount method note }`
const CREATE = `mutation ($input: InvoiceInput!) { createInvoice(input: $input) { ${FIELDS} } }`
const INVOICE = `query ($id: ID!) { invoice(id: $id) { ${FIELDS} } }`
const LIST = '{ invoices { id number status } }'
const SEND = `mutation ($id: ID!) { sendInvoice(id: $id) { ${FIELDS} } }`
const RECORD = `mutation ($id: ID!, $amount: Int!, $note: String) { recordPayment(invoiceId: $id, amount: $amount, note: $note) { ${FIELDS} } }`
const VOID = `mutation ($id: ID!) { voidInvoice(id: $id) { ${FIELDS} } }`

let s: TestServer
let photographer: string
let alice: string
let shootId: string

const input = (overrides: Record<string, unknown> = {}) => ({
  clientEmail: 'alice@example.com',
  dueDate: '2030-01-31',
  taxRate: 5,
  taxLabel: 'GST',
  items: [
    { description: 'Engagement session', quantity: 1, unitAmount: 45_000 },
    { description: 'Extra edited photos', quantity: 3, unitAmount: 3_333 },
  ],
  ...overrides,
})

async function create(overrides: Record<string, unknown> = {}) {
  const res = await s.gql(CREATE, { input: input(overrides) }, { token: photographer })
  if (!res.data) throw new Error(JSON.stringify(res.errors))
  return res.data.createInvoice
}
const send = async (id: string) => (await s.gql(SEND, { id }, { token: photographer })).data.sendInvoice

beforeAll(async () => {
  s = await startServer()
  photographer = await s.signIn(PHOTOGRAPHER)
  shootId = await s.createShoot(photographer, 'Alice engagement', ['alice@example.com'])
  alice = await s.signIn('alice@example.com')
})
afterAll(() => s.close())

describe('feature switch', () => {
  it('reports invoices as the only enabled feature by default', async () => {
    expect((await s.gql('{ enabledFeatures }')).data.enabledFeatures).toEqual(['invoices'])
  })

  it('has no payment fields while payments are off', async () => {
    const inv = await create()
    const res = await s.gql('query ($id: ID!) { invoice(id: $id) { canPayOnline } }', { id: inv.id }, { token: photographer })
    expect(errorCode(res)).toBe('GRAPHQL_VALIDATION_FAILED')
  })
})

describe('creating invoices', () => {
  it('calculates totals and tax in cents, rounding tax to the nearest cent', async () => {
    const inv = await create()
    expect(inv.items.map((i: any) => i.amount)).toEqual([45_000, 9_999])
    expect(inv).toMatchObject({
      status: 'DRAFT',
      currency: 'CAD',
      subtotal: 54_999,
      taxRate: 5,
      tax: 2_750, // 2749.95 rounds up
      total: 57_749,
      amountPaid: 0,
      amountDue: 57_749,
      issueDate: null,
    })
  })

  it('numbers invoices one after another', async () => {
    const a = await create()
    const b = await create()
    const n = (x: string) => Number(x.replace('INV-', ''))
    expect(a.number).toMatch(/^INV-\d{4}$/)
    expect(n(b.number)).toBe(n(a.number) + 1)
  })

  it('links an invoice to a shoot', async () => {
    const inv = await create({ shootId })
    expect(inv.shoot).toEqual({ id: shootId })
    const { data } = await s.gql('query ($id: ID!) { shoot(id: $id) { invoices { id } } }', { id: shootId }, { token: photographer })
    expect(data.shoot.invoices.map((i: any) => i.id)).toContain(inv.id)
  })

  it.each([
    ['no line items', { items: [] }],
    ['a zero total', { items: [{ description: 'Free', quantity: 1, unitAmount: 0 }] }],
    ['a negative price', { items: [{ description: 'Refund', quantity: 1, unitAmount: -500 }] }],
    ['a fractional quantity', { items: [{ description: 'Half', quantity: 0.5, unitAmount: 500 }] }],
    ['an empty description', { items: [{ description: '  ', quantity: 1, unitAmount: 500 }] }],
    ['a tax rate over 100%', { taxRate: 150 }],
    ['an invalid email', { clientEmail: 'nope' }],
    ['the photographer as client', { clientEmail: PHOTOGRAPHER }],
    ['an unknown shoot', { shootId: '00000000-0000-0000-0000-000000000000' }],
    ['a bad due date', { dueDate: '31/01/2030' }],
  ])('rejects %s', async (_name, overrides) => {
    expect(errorCode(await s.gql(CREATE, { input: input(overrides) }, { token: photographer }))).toBe('BAD_USER_INPUT')
  })
})

describe('what clients can see', () => {
  it('hides drafts from the client', async () => {
    const inv = await create()
    expect(errorCode(await s.gql(INVOICE, { id: inv.id }, { token: alice }))).toBe('FORBIDDEN')
    expect((await s.gql(LIST, {}, { token: alice })).data.invoices.map((i: any) => i.id)).not.toContain(inv.id)
  })

  it('emails the client when sent, and then shows it to them', async () => {
    const inv = await create()
    const before = mailsTo('alice@example.com').length
    const sent = await send(inv.id)
    expect(sent.status).toBe('SENT')
    expect(sent.issueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const mail = mailsTo('alice@example.com').slice(before)
    expect(mail).toHaveLength(1)
    expect(mail[0].subject).toBe(`Invoice ${inv.number} from Galleria`)
    expect(mail[0].text).toContain('$577.49')
    expect(mail[0].text).toContain(`http://localhost:5173/invoices/${inv.id}`)

    expect((await s.gql(INVOICE, { id: inv.id }, { token: alice })).data.invoice.total).toBe(57_749)
  })

  it("gives another client the same error as for an invoice that doesn't exist", async () => {
    const inv = await send((await create()).id)
    await s.createShoot(photographer, 'Bob', ['bob@example.com'])
    const bob = await s.signIn('bob@example.com')
    const theirs = await s.gql(INVOICE, { id: inv.id }, { token: bob })
    const missing = await s.gql(INVOICE, { id: '00000000-0000-0000-0000-000000000000' }, { token: bob })
    expect(theirs.errors).toEqual(missing.errors)
    expect((await s.gql(LIST, {}, { token: bob })).data.invoices).toEqual([])
  })

  it("only shows the shoot link if the client can see that shoot", async () => {
    const other = await s.createShoot(photographer, 'Not shared with Alice')
    const inv = await send((await create({ shootId: other })).id)
    expect((await s.gql(INVOICE, { id: inv.id }, { token: alice })).data.invoice.shoot).toBeNull()
    expect((await s.gql(INVOICE, { id: inv.id }, { token: photographer })).data.invoice.shoot).toEqual({ id: other })
  })

  it('lets someone with an invoice but no shared shoot sign in, once it is sent', async () => {
    const email = 'invoice-only@example.com'
    const draft = await create({ clientEmail: email })
    await s.requestOtp(email, newIp())
    expect(mailsTo(email).filter((m) => m.kind === 'otp')).toHaveLength(0)

    await send(draft.id)
    const token = await s.signIn(email)
    expect((await s.gql(LIST, {}, { token })).data.invoices.map((i: any) => i.id)).toEqual([draft.id])
    expect((await s.gql('{ shoots { id } }', {}, { token })).data.shoots).toEqual([])
  })

  it('flags unpaid invoices past their due date as overdue', async () => {
    const inv = await send((await create({ dueDate: '2020-01-01' })).id)
    expect(inv.isOverdue).toBe(true)
  })
})

describe('only the photographer manages invoices', () => {
  it.each([
    ['create', CREATE, () => ({ input: input() })],
    ['send', SEND, (id: string) => ({ id })],
    ['void', VOID, (id: string) => ({ id })],
    ['record a payment on', RECORD, (id: string) => ({ id, amount: 100 })],
    ['delete', 'mutation ($id: ID!) { deleteInvoice(id: $id) }', (id: string) => ({ id })],
    ['edit', 'mutation ($id: ID!, $input: InvoiceInput!) { updateInvoice(id: $id, input: $input) { id } }', (id: string) => ({ id, input: input() })],
  ])('a client cannot %s an invoice', async (_name, query, vars) => {
    const inv = await send((await create()).id)
    expect(errorCode(await s.gql(query, vars(inv.id), { token: alice }))).toBe('FORBIDDEN')
  })

  it('can only edit and delete drafts', async () => {
    const draft = await create()
    const edited = await s.gql(
      'mutation ($id: ID!, $input: InvoiceInput!) { updateInvoice(id: $id, input: $input) { total items { description } } }',
      { id: draft.id, input: input({ taxRate: 0, items: [{ description: 'Changed', quantity: 2, unitAmount: 10_000 }] }) },
      { token: photographer }
    )
    expect(edited.data.updateInvoice).toEqual({ total: 20_000, items: [{ description: 'Changed' }] })

    await send(draft.id)
    const again = await s.gql(
      'mutation ($id: ID!, $input: InvoiceInput!) { updateInvoice(id: $id, input: $input) { id } }',
      { id: draft.id, input: input() },
      { token: photographer }
    )
    expect(errorCode(again)).toBe('BAD_USER_INPUT')
    expect(errorCode(await s.gql('mutation ($id: ID!) { deleteInvoice(id: $id) }', { id: draft.id }, { token: photographer }))).toBe('BAD_USER_INPUT')
  })

  it('deletes drafts', async () => {
    const draft = await create()
    expect((await s.gql('mutation ($id: ID!) { deleteInvoice(id: $id) }', { id: draft.id }, { token: photographer })).data.deleteInvoice).toBe(true)
    expect(errorCode(await s.gql(INVOICE, { id: draft.id }, { token: photographer }))).toBe('FORBIDDEN')
  })
})

describe('payments recorded by hand', () => {
  it('reduces the amount due, then marks the invoice paid and emails receipts', async () => {
    const inv = await send((await create()).id)
    const part = (await s.gql(RECORD, { id: inv.id, amount: 20_000, note: 'e-Transfer #1' }, { token: photographer })).data.recordPayment
    expect(part).toMatchObject({ status: 'SENT', amountPaid: 20_000, amountDue: 37_749 })

    const before = { client: mailsTo('alice@example.com').length, photographer: mailsTo(PHOTOGRAPHER).length }
    const rest = (await s.gql(RECORD, { id: inv.id, amount: 37_749 }, { token: photographer })).data.recordPayment
    expect(rest).toMatchObject({ status: 'PAID', amountDue: 0 })
    expect(rest.payments).toEqual([
      { amount: 20_000, method: 'manual', note: 'e-Transfer #1' },
      { amount: 37_749, method: 'manual', note: '' },
    ])

    await new Promise((r) => setTimeout(r, 10))
    expect(mailsTo('alice@example.com').slice(before.client).map((m) => m.subject)).toEqual([`Receipt for invoice ${inv.number}`])
    expect(mailsTo(PHOTOGRAPHER).slice(before.photographer).map((m) => m.subject)).toEqual([`Invoice ${inv.number} paid`])
  })

  it('refuses more than the amount due, and payments on drafts', async () => {
    const draft = await create()
    expect(errorCode(await s.gql(RECORD, { id: draft.id, amount: 100 }, { token: photographer }))).toBe('BAD_USER_INPUT')
    await send(draft.id)
    expect(errorCode(await s.gql(RECORD, { id: draft.id, amount: 57_750 }, { token: photographer }))).toBe('BAD_USER_INPUT')
    expect(errorCode(await s.gql(RECORD, { id: draft.id, amount: 0 }, { token: photographer }))).toBe('BAD_USER_INPUT')
  })
})

describe('voiding', () => {
  it('cancels an unpaid invoice, leaving nothing due', async () => {
    const inv = await send((await create()).id)
    const voided = (await s.gql(VOID, { id: inv.id }, { token: photographer })).data.voidInvoice
    expect(voided).toMatchObject({ status: 'VOID', amountDue: 0 })
    expect(errorCode(await s.gql(SEND, { id: inv.id }, { token: photographer }))).toBe('BAD_USER_INPUT')
  })

  it('refuses once a payment has been recorded', async () => {
    const inv = await send((await create()).id)
    await s.gql(RECORD, { id: inv.id, amount: 1_000 }, { token: photographer })
    expect(errorCode(await s.gql(VOID, { id: inv.id }, { token: photographer }))).toBe('BAD_USER_INPUT')
  })
})

describe('deleting a shoot', () => {
  it('keeps its invoices, just without the shoot link', async () => {
    const shoot = await s.createShoot(photographer, 'Soon deleted', ['alice@example.com'])
    const inv = await send((await create({ shootId: shoot })).id)
    await s.gql('mutation ($id: ID!) { deleteShoot(id: $id) }', { id: shoot }, { token: photographer })
    const after = (await s.gql(INVOICE, { id: inv.id }, { token: photographer })).data.invoice
    expect(after).toMatchObject({ id: inv.id, shoot: null, total: 57_749 })
  })
})
