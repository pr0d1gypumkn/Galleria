// Online payment: a "Pay" button in the invoice action bar for the client. The fields it needs only
// exist on the server when payments are on, so they're fetched here rather than in the invoice query.
import React, { useState } from 'react'
import { gql, useMutation, useQuery } from '@apollo/client'
import type { ClientFeature, SlotProps } from '../../featureKit'
import { formatMoney } from '../invoices/money'

const PAYABLE = gql`query InvoicePayable($id: ID!) { invoice(id: $id) { id canPayOnline amountDue currency } }`
const PAY = gql`mutation PayInvoice($id: ID!) { payInvoice(id: $id) }`

function PayButton({ invoice, isOwner }: SlotProps['invoice.actions']) {
  const { data } = useQuery(PAYABLE, { variables: { id: invoice.id }, skip: isOwner || invoice.status !== 'SENT' })
  const [pay, { loading, error }] = useMutation(PAY)
  const [leaving, setLeaving] = useState(false)
  const inv = data?.invoice
  if (!inv?.canPayOnline) return null

  async function start() {
    try {
      const { data } = await pay({ variables: { id: invoice.id } })
      setLeaving(true)
      window.location.assign(data.payInvoice) // the provider's hosted checkout page
    } catch {
      /* shown below */
    }
  }

  return (
    <>
      <button onClick={start} disabled={loading || leaving}>
        {leaving ? 'Opening checkout…' : `Pay ${formatMoney(inv.amountDue, inv.currency)} by card`}
      </button>
      {error && <span className="error small">{error.message}</span>}
    </>
  )
}

export const paymentsFeature: ClientFeature = {
  name: 'payments',
  slots: { 'invoice.actions': PayButton },
}
