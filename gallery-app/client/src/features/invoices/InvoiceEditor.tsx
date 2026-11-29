// Create a new invoice (/invoices/new, optionally ?shootId=) or edit a draft (/invoices/:id/edit).
import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@apollo/client'
import { centsToInput, formatMoney, parseMoney } from './money'
import {
  CREATE_INVOICE,
  INVOICE,
  INVOICE_DEFAULTS,
  INVOICES,
  SHOOT_INVOICES,
  SHOOT_OPTIONS,
  UPDATE_INVOICE,
} from './queries'

type Row = { description: string; quantity: string; price: string }
const emptyRow = (): Row => ({ description: '', quantity: '1', price: '' })

export default function InvoiceEditor() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const editing = Boolean(id)

  const defaults = useQuery(INVOICE_DEFAULTS)
  const shoots = useQuery(SHOOT_OPTIONS)
  const existing = useQuery(INVOICE, { variables: { id }, skip: !editing })

  const [clientEmail, setClientEmail] = useState('')
  const [shootId, setShootId] = useState(params.get('shootId') ?? '')
  const [dueDate, setDueDate] = useState('')
  const [taxRate, setTaxRate] = useState('0')
  const [taxLabel, setTaxLabel] = useState('Tax')
  const [notes, setNotes] = useState('')
  const [rows, setRows] = useState<Row[]>([emptyRow()])
  const [formError, setFormError] = useState('')
  const [ready, setReady] = useState(false)

  const shootList: any[] = shoots.data?.shoots ?? []

  // Fill the form once: from the draft being edited, or from defaults (+ the shoot it's for).
  useEffect(() => {
    if (ready) return
    if (editing) {
      const inv = existing.data?.invoice
      if (!inv) return
      setClientEmail(inv.clientEmail)
      setShootId(inv.shoot?.id ?? '')
      setDueDate(inv.dueDate)
      setTaxRate(String(inv.taxRate))
      setTaxLabel(inv.taxLabel)
      setNotes(inv.notes)
      setRows(inv.items.map((i: any) => ({ description: i.description, quantity: String(i.quantity), price: centsToInput(i.unitAmount) })))
      setReady(true)
    } else if (defaults.data && shoots.data) {
      const d = defaults.data.invoiceDefaults
      setDueDate(d.dueDate)
      setTaxRate(String(d.taxRate))
      setTaxLabel(d.taxLabel)
      const shoot = shootList.find((s) => s.id === shootId)
      if (shoot?.sharedWith?.length) setClientEmail(shoot.sharedWith[0])
      if (shoot) setRows([{ description: `Photography: ${shoot.title}`, quantity: '1', price: '' }])
      setReady(true)
    }
  }, [ready, editing, existing.data, defaults.data, shoots.data])

  const currency = existing.data?.invoice?.currency ?? defaults.data?.invoiceDefaults.currency ?? 'CAD'
  const parsed = rows.map((r) => ({ quantity: Number(r.quantity), unit: parseMoney(r.price) }))
  const subtotal = parsed.reduce((sum, r) => sum + (Number.isInteger(r.quantity) && r.unit != null ? r.quantity * r.unit : 0), 0)
  const rate = Number(taxRate) || 0
  const tax = Math.round((subtotal * Math.round(rate * 100)) / 10_000)

  const shoot = shootList.find((s) => s.id === shootId)
  const emailSuggestions = useMemo(
    () => Array.from(new Set(shootList.flatMap((s) => s.sharedWith ?? []))),
    [shootList]
  )

  const refetchQueries = [{ query: INVOICES }, ...(shootId ? [{ query: SHOOT_INVOICES, variables: { id: shootId } }] : [])]
  const [create, createState] = useMutation(CREATE_INVOICE, { refetchQueries })
  const [update, updateState] = useMutation(UPDATE_INVOICE, { refetchQueries })
  const saving = createState.loading || updateState.loading
  const serverError = createState.error?.message ?? updateState.error?.message

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setFormError('')
    const items = []
    for (const [i, r] of rows.entries()) {
      const unitAmount = parseMoney(r.price)
      const quantity = Number(r.quantity)
      if (unitAmount == null) return setFormError(`Line ${i + 1}: enter a price like 250 or 249.99`)
      if (!Number.isInteger(quantity) || quantity < 1) return setFormError(`Line ${i + 1}: quantity must be a whole number`)
      items.push({ description: r.description, quantity, unitAmount })
    }
    const input = { clientEmail, shootId: shootId || null, dueDate, notes, taxRate: rate, taxLabel, items }
    try {
      if (editing) {
        await update({ variables: { id, input } })
        navigate(`/invoices/${id}`)
      } else {
        const { data } = await create({ variables: { input } })
        navigate(`/invoices/${data.createInvoice.id}`)
      }
    } catch {
      /* shown from mutation state */
    }
  }

  if (!ready) return <p className="muted">Loading…</p>

  return (
    <form onSubmit={submit} className="stack-lg">
      <div>
        <Link to={editing ? `/invoices/${id}` : '/invoices'} className="small">← {editing ? 'Back to invoice' : 'All invoices'}</Link>
        <h2>{editing ? `Edit ${existing.data.invoice.number}` : 'New invoice'}</h2>
        <p className="muted small">Saved as a draft. The client only sees it once you send it.</p>
      </div>

      <section className="card form-grid">
        <label>
          Client email
          <input type="email" required list="client-emails" value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} />
          <datalist id="client-emails">{emailSuggestions.map((e) => <option key={e} value={e} />)}</datalist>
        </label>
        <label>
          Shoot (optional)
          <select value={shootId} onChange={(e) => setShootId(e.target.value)}>
            <option value="">No shoot</option>
            {shootList.map((s) => <option key={s.id} value={s.id}>{s.title} ({s.date})</option>)}
          </select>
        </label>
        <label>
          Due date
          <input type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </label>
        <div className="row tax-row">
          <label>
            Tax name
            <input value={taxLabel} onChange={(e) => setTaxLabel(e.target.value)} placeholder="GST" />
          </label>
          <label>
            Rate %
            <input type="number" min="0" max="100" step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} />
          </label>
        </div>
        {shoot && shoot.sharedWith?.length > 0 && !shoot.sharedWith.includes(clientEmail.trim().toLowerCase()) && (
          <p className="muted small full">Note: {shoot.title} isn't shared with this email, so they won't see the shoot link.</p>
        )}
      </section>

      <section className="card stack">
        <h3>Line items</h3>
        <div className="items">
          <div className="item-row item-head muted small">
            <span>Description</span><span>Qty</span><span>Price ({currency})</span><span className="num">Amount</span><span />
          </div>
          {rows.map((r, i) => {
            const p = parsed[i]
            const amount = Number.isInteger(p.quantity) && p.unit != null ? p.quantity * p.unit : null
            return (
              <div className="item-row" key={i}>
                <input aria-label={`Line ${i + 1} description`} required placeholder="e.g. Engagement session (2 hours)" value={r.description}
                  onChange={(e) => setRow(i, { description: e.target.value })} />
                <input aria-label={`Line ${i + 1} quantity`} required inputMode="numeric" value={r.quantity}
                  onChange={(e) => setRow(i, { quantity: e.target.value })} />
                <input aria-label={`Line ${i + 1} price`} required inputMode="decimal" placeholder="0.00" value={r.price}
                  onChange={(e) => setRow(i, { price: e.target.value })} />
                <span className="num">{amount == null ? '—' : formatMoney(amount, currency)}</span>
                <button type="button" className="link danger" aria-label={`Remove line ${i + 1}`} disabled={rows.length === 1}
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>✕</button>
              </div>
            )
          })}
        </div>
        <button type="button" className="secondary" onClick={() => setRows((rs) => [...rs, emptyRow()])}>Add line</button>

        <dl className="totals">
          <dt>Subtotal</dt><dd>{formatMoney(subtotal, currency)}</dd>
          <dt>{taxLabel || 'Tax'} ({rate}%)</dt><dd>{formatMoney(tax, currency)}</dd>
          <dt className="strong">Total</dt><dd className="strong">{formatMoney(subtotal + tax, currency)}</dd>
        </dl>
      </section>

      <section className="card stack">
        <label>
          Notes for the client (optional)
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Payment terms, e-transfer details, thank-you note…" />
        </label>
      </section>

      {(formError || serverError) && <p className="error">{formError || serverError}</p>}
      <div className="row start">
        <button type="submit" disabled={saving}>{editing ? 'Save changes' : 'Save draft'}</button>
        <Link to={editing ? `/invoices/${id}` : '/invoices'}>Cancel</Link>
      </div>
    </form>
  )
}
