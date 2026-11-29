// Online card payments for invoices. Clients press "Pay" on a sent invoice and are taken to a hosted
// checkout page; when the provider confirms the payment, the invoice is marked paid and receipts are
// emailed. Needs the invoices feature. Turn on with FEATURE_PAYMENTS=true.
import { APP_URL, isProd } from '../../config'
import { Context, badInput, fail, forbidden, tooMany } from '../../guards'
import { hit } from '../../ratelimit'
import { invoiceNumber, invoiceStore, recordPayment, viewableInvoice } from '../invoices'
import type { InvoiceRow } from '../invoices/store'
import type { Feature } from '../types'
import { CompletedPayment, PaymentProvider, stripeProvider, testProvider } from './providers'

const HOUR = 60 * 60 * 1000
/** Card processors refuse tiny charges (Stripe's minimum is about 0.50 in most currencies). */
const MIN_ONLINE_AMOUNT = 50

const keys = () => ({
  secret: (process.env.STRIPE_SECRET_KEY || '').trim(),
  webhook: (process.env.STRIPE_WEBHOOK_SECRET || '').trim(),
})

let provider: PaymentProvider | undefined
function getProvider(): PaymentProvider {
  if (!provider) {
    const { secret, webhook } = keys()
    provider = secret ? stripeProvider(secret, webhook) : testProvider()
  }
  return provider
}

/** Called by the provider once a payment has really gone through. */
function onPaid(p: CompletedPayment) {
  const inv = invoiceStore.findInvoice(p.invoiceId)
  if (!inv) return console.error(`Payment ${p.providerRef} is for unknown invoice ${p.invoiceId}`)
  if (p.currency !== inv.currency) {
    return console.error(`Payment ${p.providerRef} is in ${p.currency}, invoice ${invoiceNumber(inv)} is in ${inv.currency}`)
  }
  // Recorded even if the invoice was voided or paid by other means meanwhile: the money was taken,
  // so it must show up for the photographer to refund. Duplicate notifications are ignored.
  recordPayment({ invoiceId: inv.id, amount: p.amount, currency: p.currency, method: 'card', providerRef: p.providerRef })
}

const payable = (inv: InvoiceRow) => inv.status === 'sent' && invoiceStore.totals(inv).due >= MIN_ONLINE_AMOUNT

const typeDefs = `#graphql
  extend type Invoice {
    "True when the viewer is the client and the invoice can be paid online now."
    canPayOnline: Boolean!
  }

  extend type Mutation {
    "Client only: starts an online payment for the amount due and returns the checkout page URL."
    payInvoice(id: ID!): String!
  }
`

const resolvers = {
  Invoice: {
    canPayOnline: (inv: InvoiceRow, _: unknown, ctx: Context) => ctx.email === inv.client_email && payable(inv),
  },

  Mutation: {
    payInvoice: async (_: unknown, { id }: { id: string }, ctx: Context) => {
      const inv = viewableInvoice(ctx, id)
      if (ctx.email !== inv.client_email) throw forbidden('Only the client can pay this invoice')
      if (inv.status !== 'sent') throw badInput(`This invoice is ${inv.status}`)
      const { due } = invoiceStore.totals(inv)
      if (due < MIN_ONLINE_AMOUNT) throw badInput('The amount due is too small to pay online')
      if (!hit(`pay:${inv.client_email}`, 20, HOUR)) throw tooMany()

      try {
        return await getProvider().createCheckout({
          invoiceId: inv.id,
          invoiceNumber: invoiceNumber(inv),
          amount: due,
          currency: inv.currency,
          customerEmail: inv.client_email,
          successUrl: `${APP_URL}/invoices/${inv.id}?payment=success`,
          cancelUrl: `${APP_URL}/invoices/${inv.id}?payment=cancelled`,
        })
      } catch (err) {
        console.error('Could not start checkout', err)
        throw fail('PAYMENT_UNAVAILABLE', 'Online payment is unavailable right now. Please try again later.')
      }
    },
  },
}

export const payments: Feature = {
  name: 'payments',
  enabledByDefault: false,
  requires: ['invoices'],
  configProblems() {
    const { secret, webhook } = keys()
    const problems: string[] = []
    if (secret && !/^(sk|rk)_(test|live)_/.test(secret)) problems.push('STRIPE_SECRET_KEY should start with sk_live_, sk_test_ or rk_')
    if (isProd && !secret) problems.push('FEATURE_PAYMENTS needs STRIPE_SECRET_KEY (or set FEATURE_PAYMENTS=false)')
    if (secret && !webhook) {
      if (isProd) problems.push('STRIPE_WEBHOOK_SECRET must be set so payments can be confirmed')
      else console.warn('STRIPE_WEBHOOK_SECRET is not set: Stripe payments will not be confirmed (use `stripe listen`).')
    }
    return problems
  },
  typeDefs,
  resolvers,
  routes: (app) => getProvider().routes(app, onPaid),
  describe: () => `payments (${getProvider().name})`,
}
