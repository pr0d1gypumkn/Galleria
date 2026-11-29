// Invoicing: the photographer bills a client (optionally for a shoot), sends it by email, and records
// payments. Clients see their own invoices once sent. Turn off with FEATURE_INVOICES=false.
import { APP_URL, PHOTOGRAPHER_EMAIL } from '../../config'
import {
  Context,
  badInput,
  canViewShoot,
  fail,
  forbidden,
  isPhotographer,
  requireAuth,
  requirePhotographer,
  validDate,
  validEmail,
  validInt,
  validText,
} from '../../guards'
import { sendEmail } from '../../mailer'
import * as core from '../../store'
import type { Feature } from '../types'
import * as db from './store'
import type { InvoiceFields, InvoiceRow, ItemInput, ItemRow, PaymentRow } from './store'

// ---- Settings ------------------------------------------------------------------

const settings = () => ({
  currency: (process.env.CURRENCY || 'CAD').trim().toUpperCase(),
  prefix: process.env.INVOICE_PREFIX ?? 'INV-',
  businessName: process.env.BUSINESS_NAME || 'Galleria',
  businessDetails: (process.env.BUSINESS_DETAILS || '').replace(/\\n/g, '\n'),
  taxRate: Number(process.env.INVOICE_TAX_RATE || 0),
  taxLabel: process.env.INVOICE_TAX_LABEL || 'Tax',
  dueDays: Number(process.env.INVOICE_DUE_DAYS || 14),
})

const MAX_ITEMS = 50
const MAX_UNIT_AMOUNT = 100_000_000 // 1,000,000.00 per line

export const invoiceNumber = (inv: Pick<InvoiceRow, 'number'>) =>
  `${settings().prefix}${String(inv.number).padStart(4, '0')}`

export const formatMoney = (amount: number, currency: string) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency }).format(amount / 100)

const invoiceLink = (inv: InvoiceRow) => `${APP_URL}/invoices/${inv.id}`
const today = () => new Date().toISOString().slice(0, 10)

// ---- Access ----------------------------------------------------------------------

/** Clients see an invoice only if it's addressed to them and has been sent. Unknown and hidden
 *  invoices give the same error. */
export function viewableInvoice(ctx: Context, id: string): InvoiceRow {
  const email = requireAuth(ctx)
  const inv = db.findInvoice(id)
  if (!inv || !(isPhotographer(ctx) || (inv.client_email === email && inv.status !== 'draft'))) {
    throw forbidden('Invoice not found')
  }
  return inv
}

function ownedInvoice(ctx: Context, id: string): InvoiceRow {
  requirePhotographer(ctx)
  const inv = db.findInvoice(id)
  if (!inv) throw badInput('Invoice not found')
  return inv
}

// ---- Input -----------------------------------------------------------------------

type ItemArg = { description: string; quantity: number; unitAmount: number }
type InvoiceInput = {
  clientEmail: string
  shootId?: string | null
  dueDate: string
  notes?: string | null
  taxRate?: number | null
  taxLabel?: string | null
  items: ItemArg[]
}

function parseInput(input: InvoiceInput): { fields: InvoiceFields; items: ItemInput[] } {
  const s = settings()
  const client_email = validEmail(input.clientEmail)
  if (client_email === PHOTOGRAPHER_EMAIL) throw badInput("You can't invoice yourself")

  const shoot_id = input.shootId || null
  if (shoot_id && !core.findShoot(shoot_id)) throw badInput('Shoot not found')

  const taxRate = input.taxRate ?? s.taxRate
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) throw badInput('Tax rate must be between 0 and 100%')

  if (input.items.length === 0) throw badInput('Add at least one line item')
  if (input.items.length > MAX_ITEMS) throw badInput(`An invoice can have at most ${MAX_ITEMS} line items`)
  const items = input.items.map((item) => ({
    description: validText(item.description, 'Item description', 300, true),
    quantity: validInt(item.quantity, 'Quantity', 1, 10_000),
    unit_amount: validInt(item.unitAmount, 'Price', 0, MAX_UNIT_AMOUNT),
  }))
  if (items.every((i) => i.unit_amount === 0)) throw badInput('The invoice total must be more than zero')

  return {
    fields: {
      client_email,
      shoot_id,
      currency: s.currency,
      tax_rate_bps: Math.round(taxRate * 100),
      tax_label: validText(input.taxLabel ?? s.taxLabel, 'Tax label', 40) || 'Tax',
      notes: validText(input.notes ?? '', 'Notes', 2000),
      due_date: validDate(input.dueDate, 'Due date'),
    },
    items,
  }
}

// ---- Payments (shared with the payments feature) -----------------------------------

function notifyPaid(inv: InvoiceRow) {
  const { total } = db.totals(inv)
  const amount = formatMoney(total, inv.currency)
  const num = invoiceNumber(inv)
  const s = settings()
  Promise.all([
    sendEmail(
      inv.client_email,
      `Receipt for invoice ${num}`,
      `Thank you, we've received your payment of ${amount} for invoice ${num} from ${s.businessName}.\n\nView it here: ${invoiceLink(inv)}`
    ),
    sendEmail(PHOTOGRAPHER_EMAIL, `Invoice ${num} paid`, `${inv.client_email} has paid invoice ${num} (${amount}).\n\n${invoiceLink(inv)}`),
  ]).catch((err) => console.error('Failed to send payment emails', err))
}

/** Records a payment against a sent invoice; emails receipts once it's fully paid. Returns false if
 *  the same provider reference was already recorded. */
export function recordPayment(p: {
  invoiceId: string
  amount: number
  currency: string
  method: PaymentRow['method']
  providerRef?: string | null
  note?: string
}): boolean {
  const result = db.addPayment({
    invoice_id: p.invoiceId,
    amount: p.amount,
    currency: p.currency,
    method: p.method,
    provider_ref: p.providerRef ?? null,
    note: p.note ?? '',
  })
  if (!result) return false
  if (result.nowPaid) notifyPaid(result.invoice)
  return true
}

export { db as invoiceStore }

// ---- GraphQL ------------------------------------------------------------------------

const typeDefs = `#graphql
  enum InvoiceStatus { DRAFT SENT PAID VOID }

  type InvoiceItem {
    id: ID!
    description: String!
    quantity: Int!
    "Price per unit in cents."
    unitAmount: Int!
    "quantity x unitAmount, in cents."
    amount: Int!
  }

  type InvoicePayment {
    id: ID!
    "In cents."
    amount: Int!
    "manual (e-transfer, cash, cheque...) or card."
    method: String!
    note: String!
    createdAt: String!
  }

  type InvoiceIssuer {
    name: String!
    details: String!
  }

  "Amounts are integers in cents."
  type Invoice {
    id: ID!
    number: String!
    status: InvoiceStatus!
    clientEmail: String!
    "The shoot it's for, if the viewer can see that shoot."
    shoot: Shoot
    currency: String!
    issueDate: String
    dueDate: String!
    isOverdue: Boolean!
    notes: String!
    items: [InvoiceItem!]!
    subtotal: Int!
    "Percent, e.g. 5 for 5%."
    taxRate: Float!
    taxLabel: String!
    tax: Int!
    total: Int!
    amountPaid: Int!
    amountDue: Int!
    payments: [InvoicePayment!]!
    issuer: InvoiceIssuer!
    sentAt: String
    paidAt: String
  }

  type InvoiceDefaults {
    currency: String!
    taxRate: Float!
    taxLabel: String!
    dueDate: String!
  }

  input InvoiceItemInput {
    description: String!
    quantity: Int!
    "Price per unit in cents."
    unitAmount: Int!
  }

  input InvoiceInput {
    clientEmail: String!
    shootId: ID
    dueDate: String!
    notes: String
    "Percent. Defaults to INVOICE_TAX_RATE."
    taxRate: Float
    taxLabel: String
    items: [InvoiceItemInput!]!
  }

  extend type Shoot {
    "Invoices for this shoot that the viewer can see."
    invoices: [Invoice!]!
  }

  extend type Query {
    "Photographer: every invoice. Client: invoices sent to them."
    invoices: [Invoice!]!
    invoice(id: ID!): Invoice
    "Photographer only: defaults for a new invoice."
    invoiceDefaults: InvoiceDefaults!
  }

  extend type Mutation {
    "Creates a draft. Clients don't see it until it's sent."
    createInvoice(input: InvoiceInput!): Invoice!
    "Drafts only."
    updateInvoice(id: ID!, input: InvoiceInput!): Invoice!
    "Emails the invoice to the client. Sending again re-sends the email."
    sendInvoice(id: ID!): Invoice!
    "Cancels an unpaid invoice."
    voidInvoice(id: ID!): Invoice!
    "Drafts only."
    deleteInvoice(id: ID!): Boolean!
    "Record a payment received outside the app (e-transfer, cash...). Amount in cents."
    recordPayment(invoiceId: ID!, amount: Int!, note: String): Invoice!
  }
`

const resolvers = {
  Invoice: {
    number: (inv: InvoiceRow) => invoiceNumber(inv),
    status: (inv: InvoiceRow) => inv.status.toUpperCase(),
    clientEmail: (inv: InvoiceRow) => inv.client_email,
    shoot: (inv: InvoiceRow, _: unknown, ctx: Context) =>
      inv.shoot_id && canViewShoot(ctx.email, inv.shoot_id) ? core.findShoot(inv.shoot_id) : null,
    issueDate: (inv: InvoiceRow) => inv.issue_date,
    dueDate: (inv: InvoiceRow) => inv.due_date,
    isOverdue: (inv: InvoiceRow) => inv.status === 'sent' && inv.due_date < today(),
    items: (inv: InvoiceRow) => db.itemsFor(inv.id),
    subtotal: (inv: InvoiceRow) => db.totals(inv).subtotal,
    taxRate: (inv: InvoiceRow) => inv.tax_rate_bps / 100,
    taxLabel: (inv: InvoiceRow) => inv.tax_label,
    tax: (inv: InvoiceRow) => db.totals(inv).tax,
    total: (inv: InvoiceRow) => db.totals(inv).total,
    amountPaid: (inv: InvoiceRow) => db.totals(inv).paid,
    amountDue: (inv: InvoiceRow) => (inv.status === 'void' ? 0 : db.totals(inv).due),
    payments: (inv: InvoiceRow) => db.paymentsFor(inv.id),
    issuer: () => ({ name: settings().businessName, details: settings().businessDetails }),
    sentAt: (inv: InvoiceRow) => inv.sent_at,
    paidAt: (inv: InvoiceRow) => inv.paid_at,
  },

  InvoiceItem: {
    unitAmount: (i: ItemRow) => i.unit_amount,
    amount: (i: ItemRow) => i.quantity * i.unit_amount,
  },

  InvoicePayment: {
    createdAt: (p: PaymentRow) => p.created_at,
  },

  Shoot: {
    invoices: (shoot: core.ShootRow, _: unknown, ctx: Context) =>
      (isPhotographer(ctx) ? db.allInvoices() : ctx.email ? db.invoicesForClient(ctx.email) : []).filter(
        (inv) => inv.shoot_id === shoot.id
      ),
  },

  Query: {
    invoices: (_: unknown, __: unknown, ctx: Context) => {
      const email = requireAuth(ctx)
      return isPhotographer(ctx) ? db.allInvoices() : db.invoicesForClient(email)
    },
    invoice: (_: unknown, { id }: { id: string }, ctx: Context) => viewableInvoice(ctx, id),
    invoiceDefaults: (_: unknown, __: unknown, ctx: Context) => {
      requirePhotographer(ctx)
      const s = settings()
      const due = new Date(Date.now() + s.dueDays * 86_400_000).toISOString().slice(0, 10)
      return { currency: s.currency, taxRate: s.taxRate, taxLabel: s.taxLabel, dueDate: due }
    },
  },

  Mutation: {
    createInvoice: (_: unknown, { input }: { input: InvoiceInput }, ctx: Context) => {
      requirePhotographer(ctx)
      const { fields, items } = parseInput(input)
      return db.createInvoice(fields, items)
    },

    updateInvoice: (_: unknown, { id, input }: { id: string; input: InvoiceInput }, ctx: Context) => {
      const inv = ownedInvoice(ctx, id)
      if (inv.status !== 'draft') throw badInput('Only draft invoices can be edited. Void it and create a new one.')
      const { fields, items } = parseInput(input)
      return db.updateDraft(id, fields, items)
    },

    sendInvoice: async (_: unknown, { id }: { id: string }, ctx: Context) => {
      const inv = ownedInvoice(ctx, id)
      if (inv.status !== 'draft' && inv.status !== 'sent') throw badInput(`This invoice is ${inv.status}`)
      const { total } = db.totals(inv)
      const s = settings()
      try {
        await sendEmail(
          inv.client_email,
          `Invoice ${invoiceNumber(inv)} from ${s.businessName}`,
          `${s.businessName} has sent you invoice ${invoiceNumber(inv)} for ${formatMoney(total, inv.currency)}, due ${inv.due_date}.\n\n` +
            `View it here: ${invoiceLink(inv)}\n\nYou'll be asked for this email address and a one-time code we'll send you.`
        )
      } catch (err) {
        console.error('Failed to send invoice email', err)
        throw fail('INTERNAL_SERVER_ERROR', 'Could not email the invoice right now, please try again shortly')
      }
      return db.markSent(id)
    },

    voidInvoice: (_: unknown, { id }: { id: string }, ctx: Context) => {
      const inv = ownedInvoice(ctx, id)
      if (inv.status === 'paid' || inv.status === 'void') throw badInput(`This invoice is already ${inv.status}`)
      if (db.paymentsFor(id).length) throw badInput('This invoice has payments recorded, so it cannot be voided')
      return db.markVoid(id)
    },

    deleteInvoice: (_: unknown, { id }: { id: string }, ctx: Context) => {
      const inv = ownedInvoice(ctx, id)
      if (inv.status !== 'draft') throw badInput('Only drafts can be deleted. Void a sent invoice instead.')
      db.deleteInvoice(id)
      return true
    },

    recordPayment: (_: unknown, args: { invoiceId: string; amount: number; note?: string | null }, ctx: Context) => {
      const inv = ownedInvoice(ctx, args.invoiceId)
      if (inv.status !== 'sent') throw badInput('Payments can only be recorded on sent, unpaid invoices')
      const { due } = db.totals(inv)
      recordPayment({
        invoiceId: inv.id,
        amount: validInt(args.amount, 'Amount', 1, due),
        currency: inv.currency,
        method: 'manual',
        note: validText(args.note ?? '', 'Note', 200),
      })
      return db.findInvoice(inv.id)
    },
  },
}

export const invoices: Feature = {
  name: 'invoices',
  enabledByDefault: true,
  configProblems() {
    const s = settings()
    const problems: string[] = []
    try {
      formatMoney(0, s.currency)
      if (!/^[A-Z]{3}$/.test(s.currency)) throw new Error()
    } catch {
      problems.push(`CURRENCY must be a 3-letter currency code like CAD or USD (got "${s.currency}")`)
    }
    if (!Number.isFinite(s.taxRate) || s.taxRate < 0 || s.taxRate > 100) problems.push('INVOICE_TAX_RATE must be 0-100')
    if (!Number.isInteger(s.dueDays) || s.dueDays < 0) problems.push('INVOICE_DUE_DAYS must be a whole number of days')
    return problems
  },
  migrate: db.migrate,
  typeDefs,
  resolvers,
  grantsSignIn: db.clientHasInvoice,
  describe: () => `invoices (${settings().currency})`,
}
