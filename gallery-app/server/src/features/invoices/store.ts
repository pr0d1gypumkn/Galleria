// Invoice storage. All amounts are integers in the currency's smallest unit (cents).
import { db, newId, transaction } from '../../store'

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'void'

export type InvoiceRow = {
  id: string
  number: number
  client_email: string
  shoot_id: string | null
  status: InvoiceStatus
  currency: string
  tax_rate_bps: number
  tax_label: string
  notes: string
  due_date: string
  issue_date: string | null
  created_at: string
  sent_at: string | null
  paid_at: string | null
}

export type ItemRow = {
  id: string
  invoice_id: string
  position: number
  description: string
  quantity: number
  unit_amount: number
}

export type PaymentRow = {
  id: string
  invoice_id: string
  amount: number
  currency: string
  method: 'manual' | 'card'
  provider_ref: string | null
  note: string
  created_at: string
}

export type ItemInput = { description: string; quantity: number; unit_amount: number }
export type InvoiceFields = Pick<
  InvoiceRow,
  'client_email' | 'shoot_id' | 'currency' | 'tax_rate_bps' | 'tax_label' | 'notes' | 'due_date'
>

export function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoices (
      id           TEXT PRIMARY KEY,
      number       INTEGER NOT NULL UNIQUE,
      client_email TEXT NOT NULL,
      shoot_id     TEXT REFERENCES shoots(id) ON DELETE SET NULL,
      status       TEXT NOT NULL CHECK (status IN ('draft', 'sent', 'paid', 'void')),
      currency     TEXT NOT NULL,
      tax_rate_bps INTEGER NOT NULL DEFAULT 0,
      tax_label    TEXT NOT NULL DEFAULT 'Tax',
      notes        TEXT NOT NULL DEFAULT '',
      due_date     TEXT NOT NULL,
      issue_date   TEXT,
      created_at   TEXT NOT NULL,
      sent_at      TEXT,
      paid_at      TEXT
    );
    CREATE INDEX IF NOT EXISTS invoices_by_client ON invoices(client_email, status);

    CREATE TABLE IF NOT EXISTS invoice_items (
      id          TEXT PRIMARY KEY,
      invoice_id  TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      position    INTEGER NOT NULL,
      description TEXT NOT NULL,
      quantity    INTEGER NOT NULL,
      unit_amount INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS invoice_items_by_invoice ON invoice_items(invoice_id, position);

    -- provider_ref is unique so a payment notification delivered twice is only counted once.
    CREATE TABLE IF NOT EXISTS invoice_payments (
      id           TEXT PRIMARY KEY,
      invoice_id   TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      amount       INTEGER NOT NULL,
      currency     TEXT NOT NULL,
      method       TEXT NOT NULL,
      provider_ref TEXT UNIQUE,
      note         TEXT NOT NULL DEFAULT '',
      created_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS invoice_payments_by_invoice ON invoice_payments(invoice_id, created_at);
  `)
}

const now = () => new Date().toISOString()
const today = () => now().slice(0, 10)

// ---- Reads -------------------------------------------------------------------

export const allInvoices = () =>
  db.prepare('SELECT * FROM invoices ORDER BY number DESC').all() as InvoiceRow[]

/** What a client may see: invoices addressed to them, once sent. Drafts stay private. */
export const invoicesForClient = (email: string) =>
  db
    .prepare("SELECT * FROM invoices WHERE client_email = ? AND status != 'draft' ORDER BY number DESC")
    .all(email) as InvoiceRow[]

export const findInvoice = (id: string) =>
  db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as InvoiceRow | undefined

export const itemsFor = (invoiceId: string) =>
  db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY position').all(invoiceId) as ItemRow[]

export const paymentsFor = (invoiceId: string) =>
  db.prepare('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY created_at').all(invoiceId) as PaymentRow[]

export const clientHasInvoice = (email: string) =>
  !!db.prepare("SELECT 1 FROM invoices WHERE client_email = ? AND status != 'draft' LIMIT 1").get(email)

export function totals(invoice: InvoiceRow) {
  const subtotal = itemsFor(invoice.id).reduce((sum, i) => sum + i.quantity * i.unit_amount, 0)
  const tax = Math.round((subtotal * invoice.tax_rate_bps) / 10_000)
  const total = subtotal + tax
  const paid = paymentsFor(invoice.id).reduce((sum, p) => sum + p.amount, 0)
  return { subtotal, tax, total, paid, due: Math.max(0, total - paid) }
}

// ---- Writes ------------------------------------------------------------------

function replaceItems(invoiceId: string, items: ItemInput[]) {
  db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invoiceId)
  const insert = db.prepare(
    'INSERT INTO invoice_items (id, invoice_id, position, description, quantity, unit_amount) VALUES (?, ?, ?, ?, ?, ?)'
  )
  items.forEach((item, i) => insert.run(newId(), invoiceId, i, item.description, item.quantity, item.unit_amount))
}

export function createInvoice(fields: InvoiceFields, items: ItemInput[]): InvoiceRow {
  return transaction(() => {
    const { next } = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS next FROM invoices').get() as { next: number }
    const id = newId()
    db.prepare(
      `INSERT INTO invoices (id, number, client_email, shoot_id, status, currency, tax_rate_bps, tax_label, notes, due_date, created_at)
       VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      next,
      fields.client_email,
      fields.shoot_id,
      fields.currency,
      fields.tax_rate_bps,
      fields.tax_label,
      fields.notes,
      fields.due_date,
      now()
    )
    replaceItems(id, items)
    return findInvoice(id)!
  })
}

export function updateDraft(id: string, fields: InvoiceFields, items: ItemInput[]): InvoiceRow {
  return transaction(() => {
    db.prepare(
      `UPDATE invoices SET client_email = ?, shoot_id = ?, currency = ?, tax_rate_bps = ?, tax_label = ?, notes = ?, due_date = ?
       WHERE id = ? AND status = 'draft'`
    ).run(
      fields.client_email,
      fields.shoot_id,
      fields.currency,
      fields.tax_rate_bps,
      fields.tax_label,
      fields.notes,
      fields.due_date,
      id
    )
    replaceItems(id, items)
    return findInvoice(id)!
  })
}

export function markSent(id: string): InvoiceRow {
  db.prepare("UPDATE invoices SET status = 'sent', sent_at = ?, issue_date = COALESCE(issue_date, ?) WHERE id = ?").run(
    now(),
    today(),
    id
  )
  return findInvoice(id)!
}

export function markVoid(id: string): InvoiceRow {
  db.prepare("UPDATE invoices SET status = 'void' WHERE id = ?").run(id)
  return findInvoice(id)!
}

export const deleteInvoice = (id: string) => db.prepare('DELETE FROM invoices WHERE id = ?').run(id)

/**
 * Records a payment and marks the invoice paid once nothing is left to pay. Returns null if this
 * provider_ref was already recorded (the same payment notification arriving twice).
 */
export function addPayment(p: Omit<PaymentRow, 'id' | 'created_at'>): { invoice: InvoiceRow; nowPaid: boolean } | null {
  return transaction(() => {
    const inserted = db
      .prepare(
        `INSERT OR IGNORE INTO invoice_payments (id, invoice_id, amount, currency, method, provider_ref, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(newId(), p.invoice_id, p.amount, p.currency, p.method, p.provider_ref, p.note, now())
    if (Number(inserted.changes) === 0) return null

    const invoice = findInvoice(p.invoice_id)!
    if (invoice.status === 'sent' && totals(invoice).due === 0) {
      db.prepare("UPDATE invoices SET status = 'paid', paid_at = ? WHERE id = ?").run(now(), invoice.id)
      return { invoice: findInvoice(invoice.id)!, nowPaid: true }
    }
    return { invoice, nowPaid: false }
  })
}
