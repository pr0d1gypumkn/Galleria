import React from 'react'
/** Amounts travel as integer cents. */
export const formatMoney = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency }).format(cents / 100)

/** "12", "12.5", "1,250.00" -> cents; null if it isn't a valid amount. */
export function parseMoney(input: string): number | null {
  const s = input.replace(/[,\s$]/g, '')
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null
  const [whole, frac = ''] = s.split('.')
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'))
}

export const centsToInput = (cents: number) => (cents / 100).toFixed(2)

export const STATUS_LABEL: Record<string, string> = { DRAFT: 'Draft', SENT: 'Unpaid', PAID: 'Paid', VOID: 'Void' }

export function StatusBadge({ status, overdue }: { status: string; overdue?: boolean }) {
  const label = overdue ? 'Overdue' : STATUS_LABEL[status] ?? status
  return <span className={`badge badge-${overdue ? 'overdue' : status.toLowerCase()}`}>{label}</span>
}
