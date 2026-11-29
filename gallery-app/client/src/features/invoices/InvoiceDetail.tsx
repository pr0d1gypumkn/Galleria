import React, { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@apollo/client'
import { useViewer } from '../../auth'
import { Slot } from '../../featureKit'
import { StatusBadge, centsToInput, formatMoney, parseMoney } from './money'
import { DELETE_INVOICE, INVOICE, INVOICES, RECORD_PAYMENT, SEND_INVOICE, VOID_INVOICE } from './queries'

function RecordPaymentForm({ invoice }: { invoice: any }) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState(centsToInput(invoice.amountDue))
  const [note, setNote] = useState('')
  const [record, { loading, error }] = useMutation(RECORD_PAYMENT, { refetchQueries: [INVOICES] })
  const [inputError, setInputError] = useState('')

  if (!open)
    return (
      <div className="no-print">
        <button className="secondary" onClick={() => setOpen(true)}>Record a payment</button>
      </div>
    )

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const cents = parseMoney(amount)
    if (!cents) return setInputError('Enter an amount like 250 or 249.99')
    setInputError('')
    await record({ variables: { invoiceId: invoice.id, amount: cents, note } }).catch(() => {})
    setOpen(false)
  }

  return (
    <form onSubmit={submit} className="card stack no-print">
      <h3>Record a payment</h3>
      <p className="muted small">For money received outside the app: e-transfer, cash, cheque. The client gets a receipt once it's paid in full.</p>
      <div className="row">
        <input aria-label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <input aria-label="Note" placeholder="e.g. e-Transfer ref 4821" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {(inputError || error) && <p className="error">{inputError || error?.message}</p>}
      <div className="row start">
        <button type="submit" disabled={loading}>Save payment</button>
        <button type="button" className="link" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  )
}

/** After returning from checkout: the payment is confirmed by the provider separately, so keep
 *  checking for a few seconds rather than trusting the redirect. */
function usePaymentReturn(status: string | undefined, refetch: () => unknown) {
  const [params, setParams] = useSearchParams()
  const result = params.get('payment')
  const [waitedOut, setWaitedOut] = useState(false)
  const waiting = result === 'success' && status === 'SENT' && !waitedOut

  useEffect(() => {
    if (!waiting) return
    const poll = setInterval(refetch, 2000)
    const stop = setTimeout(() => setWaitedOut(true), 30_000)
    return () => {
      clearInterval(poll)
      clearTimeout(stop)
    }
  }, [waiting])

  const dismiss = () => setParams({}, { replace: true })
  if (result === 'cancelled') return { message: 'Payment cancelled. Nothing was charged.', ok: false, dismiss }
  if (result === 'success' && status === 'PAID') return { message: 'Payment received, thank you! A receipt is on its way by email.', ok: true, dismiss }
  if (waiting) return { message: 'Thanks! Confirming your payment…', ok: false, dismiss }
  if (result === 'success') return { message: "Your payment is still being confirmed. You'll get a receipt by email shortly.", ok: false, dismiss }
  return null
}

export default function InvoiceDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { viewer } = useViewer()
  const { data, loading, error, refetch } = useQuery(INVOICE, { variables: { id } })
  const [send, sendState] = useMutation(SEND_INVOICE, { refetchQueries: [INVOICES] })
  const [voidInvoice] = useMutation(VOID_INVOICE, { refetchQueries: [INVOICES] })
  const [deleteInvoice] = useMutation(DELETE_INVOICE, { refetchQueries: [INVOICES] })
  const inv = data?.invoice
  const banner = usePaymentReturn(inv?.status, refetch)

  if (loading && !data) return <p className="muted">Loading…</p>
  if (error || !inv)
    return (
      <div className="card narrow stack">
        <h2>Can't open this invoice</h2>
        <p className="muted">It doesn't exist, or it wasn't sent to {viewer?.email ?? 'this email'}.</p>
        <Link to="/invoices">Back to invoices</Link>
      </div>
    )

  const isOwner = Boolean(viewer?.isPhotographer)
  const money = (c: number) => formatMoney(c, inv.currency)

  async function handleSend() {
    const again = inv.status === 'SENT'
    if (!confirm(again ? `Email ${inv.number} to ${inv.clientEmail} again?` : `Send ${inv.number} to ${inv.clientEmail}? They'll get an email with a link.`)) return
    await send({ variables: { id: inv.id } }).catch(() => {})
  }

  return (
    <div className="stack-lg">
      <div className="no-print">
        <Link to="/invoices" className="small">← All invoices</Link>
      </div>

      {banner && (
        <div className={`notice no-print${banner.ok ? ' ok' : ''}`} role="status">
          <span>{banner.message}</span>
          <button className="link" onClick={banner.dismiss} aria-label="Dismiss">✕</button>
        </div>
      )}

      <div className="row wrap no-print">
        <div className="row start">
          {isOwner && inv.status === 'DRAFT' && (
            <>
              <button onClick={handleSend} disabled={sendState.loading}>Send to client</button>
              <Link to={`/invoices/${inv.id}/edit`} className="button secondary">Edit</Link>
            </>
          )}
          {isOwner && inv.status === 'SENT' && (
            <button className="secondary" onClick={handleSend} disabled={sendState.loading}>Email again</button>
          )}
          <Slot name="invoice.actions" invoice={inv} isOwner={isOwner} />
          <button className="secondary" onClick={() => window.print()}>Print / PDF</button>
        </div>
        {isOwner && (
          <div className="row start">
            {inv.status === 'SENT' && inv.payments.length === 0 && (
              <button className="link danger" onClick={() => confirm(`Void ${inv.number}? The client will see it as cancelled.`) && voidInvoice({ variables: { id: inv.id } })}>
                Void
              </button>
            )}
            {inv.status === 'DRAFT' && (
              <button className="link danger" onClick={async () => {
                if (!confirm(`Delete draft ${inv.number}?`)) return
                await deleteInvoice({ variables: { id: inv.id } })
                navigate('/invoices')
              }}>
                Delete draft
              </button>
            )}
          </div>
        )}
      </div>
      {sendState.error && <p className="error">{sendState.error.message}</p>}

      <article className="card invoice">
        <header className="invoice-head">
          <div>
            <h2>{inv.issuer.name}</h2>
            {inv.issuer.details && <p className="muted small pre">{inv.issuer.details}</p>}
          </div>
          <div className="invoice-meta">
            <h3>Invoice {inv.number} <StatusBadge status={inv.status} overdue={inv.isOverdue} /></h3>
            <dl>
              <dt>Billed to</dt><dd>{inv.clientEmail}</dd>
              {inv.issueDate && (<><dt>Issued</dt><dd>{inv.issueDate}</dd></>)}
              <dt>Due</dt><dd>{inv.dueDate}</dd>
              {inv.shoot && (<><dt>Shoot</dt><dd><Link to={`/shoots/${inv.shoot.id}`}>{inv.shoot.title}</Link></dd></>)}
            </dl>
          </div>
        </header>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Description</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Amount</th></tr>
            </thead>
            <tbody>
              {inv.items.map((i: any) => (
                <tr key={i.id}>
                  <td>{i.description}</td>
                  <td className="num">{i.quantity}</td>
                  <td className="num">{money(i.unitAmount)}</td>
                  <td className="num">{money(i.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="totals">
          <dt>Subtotal</dt><dd>{money(inv.subtotal)}</dd>
          {inv.taxRate > 0 && (<><dt>{inv.taxLabel} ({inv.taxRate}%)</dt><dd>{money(inv.tax)}</dd></>)}
          <dt className="strong">Total ({inv.currency})</dt><dd className="strong">{money(inv.total)}</dd>
          {inv.amountPaid > 0 && (<><dt>Paid</dt><dd>−{money(inv.amountPaid)}</dd></>)}
          {inv.status !== 'VOID' && (<><dt className="strong">Amount due</dt><dd className="strong">{money(inv.amountDue)}</dd></>)}
        </dl>

        {inv.notes && <p className="pre invoice-notes">{inv.notes}</p>}
        {inv.status === 'VOID' && <p className="muted">This invoice was cancelled.</p>}
      </article>

      {inv.payments.length > 0 && (
        <section className="card stack">
          <h3>Payments</h3>
          <ul className="plain">
            {inv.payments.map((p: any) => (
              <li key={p.id} className="row">
                <span>{p.createdAt.slice(0, 10)} · {p.method === 'card' ? 'Card (online)' : 'Recorded manually'}{p.note && ` · ${p.note}`}</span>
                <strong>{money(p.amount)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      {isOwner && inv.status === 'SENT' && inv.amountDue > 0 && <RecordPaymentForm invoice={inv} />}
    </div>
  )
}
