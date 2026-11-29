import React from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@apollo/client'
import { useViewer } from '../../auth'
import { StatusBadge, formatMoney } from './money'
import { INVOICES } from './queries'

export default function Invoices() {
  const { viewer } = useViewer()
  const { data, loading, error } = useQuery(INVOICES, { fetchPolicy: 'cache-and-network' })
  const isOwner = viewer?.isPhotographer

  if (loading && !data) return <p className="muted">Loading invoices…</p>
  if (error) return <p className="error">{error.message}</p>
  const invoices = data?.invoices ?? []

  const outstanding = invoices.filter((i: any) => i.status === 'SENT')
  const owed = outstanding.reduce((sum: number, i: any) => sum + i.amountDue, 0)

  return (
    <div className="stack-lg">
      <div className="row">
        <div>
          <h2>{isOwner ? 'Invoices' : 'Your invoices'}</h2>
          {outstanding.length > 0 && (
            <p className="muted">
              {outstanding.length} unpaid · {formatMoney(owed, outstanding[0].currency)} {isOwner ? 'outstanding' : 'due'}
            </p>
          )}
        </div>
        {isOwner && <Link to="/invoices/new" className="button">New invoice</Link>}
      </div>

      {invoices.length === 0 ? (
        <p className="muted">{isOwner ? 'No invoices yet.' : 'You have no invoices.'}</p>
      ) : (
        <div className="card table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>Invoice</th>
                {isOwner && <th>Client</th>}
                <th className="hide-narrow">Shoot</th>
                <th>Due</th>
                <th className="num">Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv: any) => (
                <tr key={inv.id}>
                  <td><Link to={`/invoices/${inv.id}`}>{inv.number}</Link></td>
                  {isOwner && <td className="truncate">{inv.clientEmail}</td>}
                  <td className="hide-narrow truncate">{inv.shoot?.title ?? <span className="muted">—</span>}</td>
                  <td>{inv.dueDate}</td>
                  <td className="num">{formatMoney(inv.total, inv.currency)}</td>
                  <td><StatusBadge status={inv.status} overdue={inv.isOverdue} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
