// Shown on a shoot's page: its invoices, and a shortcut for the photographer to bill for it.
import React from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@apollo/client'
import type { SlotProps } from '../../featureKit'
import { StatusBadge, formatMoney } from './money'
import { SHOOT_INVOICES } from './queries'

export default function ShootInvoices({ shoot, isOwner }: SlotProps['shoot.panel']) {
  const { data } = useQuery(SHOOT_INVOICES, { variables: { id: shoot.id } })
  const invoices: any[] = data?.shoot?.invoices ?? []
  if (!isOwner && invoices.length === 0) return null

  return (
    <section className="card stack">
      <div className="row">
        <h3>Invoices</h3>
        {isOwner && <Link to={`/invoices/new?shootId=${shoot.id}`} className="small">+ Create invoice</Link>}
      </div>
      {invoices.length === 0 ? (
        <p className="muted small">No invoices for this shoot yet.</p>
      ) : (
        <ul className="plain">
          {invoices.map((inv) => (
            <li key={inv.id} className="row">
              <Link to={`/invoices/${inv.id}`}>{inv.number}</Link>
              <span className="row start">
                <span className="small">{formatMoney(inv.status === 'SENT' ? inv.amountDue : inv.total, inv.currency)}</span>
                <StatusBadge status={inv.status} overdue={inv.isOverdue} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
