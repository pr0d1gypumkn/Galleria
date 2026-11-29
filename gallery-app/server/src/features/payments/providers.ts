// Where card payments are taken. The app never sees card details: the client is sent to the
// provider's hosted checkout page, and the provider tells us afterwards that the payment went through.
import crypto from 'crypto'
import express from 'express'
import Stripe from 'stripe'
import { APP_URL, PUBLIC_API_URL } from '../../config'

export type CheckoutRequest = {
  invoiceId: string
  invoiceNumber: string
  /** In cents. */
  amount: number
  currency: string
  customerEmail: string
  successUrl: string
  cancelUrl: string
}

export type CompletedPayment = { invoiceId: string; amount: number; currency: string; providerRef: string }

export interface PaymentProvider {
  name: string
  /** Returns the URL of a checkout page to send the client to. */
  createCheckout(req: CheckoutRequest): Promise<string>
  /** Routes the provider calls (or redirects to) when a payment completes. */
  routes(app: express.Express, onPaid: (p: CompletedPayment) => void): void
}

// ---- Stripe Checkout ------------------------------------------------------------

export function stripeProvider(secretKey: string, webhookSecret: string): PaymentProvider {
  const stripe = new Stripe(secretKey)

  return {
    name: 'Stripe',

    async createCheckout(r) {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        customer_email: r.customerEmail,
        client_reference_id: r.invoiceId,
        metadata: { invoice_id: r.invoiceId },
        payment_intent_data: { metadata: { invoice_id: r.invoiceId }, description: `Invoice ${r.invoiceNumber}` },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: r.currency.toLowerCase(),
              unit_amount: r.amount,
              product_data: { name: `Invoice ${r.invoiceNumber}` },
            },
          },
        ],
        success_url: r.successUrl,
        cancel_url: r.cancelUrl,
      })
      if (!session.url) throw new Error('Stripe did not return a checkout URL')
      return session.url
    },

    // Stripe → POST /payments/stripe/webhook. Only events with a valid signature are trusted;
    // the success redirect is never treated as proof of payment.
    routes(app, onPaid) {
      app.post('/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), (req, res) => {
        let event: Stripe.Event
        try {
          event = stripe.webhooks.constructEvent(req.body, String(req.headers['stripe-signature'] ?? ''), webhookSecret)
        } catch {
          return void res.status(400).send('Invalid signature')
        }

        if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
          const session = event.data.object
          const invoiceId = session.metadata?.invoice_id
          if (session.payment_status === 'paid' && invoiceId && session.amount_total != null && session.currency) {
            try {
              onPaid({ invoiceId, amount: session.amount_total, currency: session.currency.toUpperCase(), providerRef: session.id })
            } catch (err) {
              console.error('Failed to record Stripe payment', session.id, err)
              return void res.status(500).send('Could not record payment') // Stripe retries
            }
          }
        }
        res.json({ received: true })
      })
    },
  }
}

// ---- Test checkout (development only) --------------------------------------------
// Lets you try the whole payment flow locally without a Stripe account. No money moves.
// Never used in production: there, payments need Stripe keys or the server won't start.

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function testProvider(): PaymentProvider {
  const sessions = new Map<string, CheckoutRequest & { expires: number }>()
  const formatted = (r: CheckoutRequest) =>
    new Intl.NumberFormat('en-CA', { style: 'currency', currency: r.currency }).format(r.amount / 100)

  return {
    name: 'test checkout, no real payments',

    async createCheckout(r) {
      const id = `test_${crypto.randomBytes(16).toString('hex')}`
      sessions.set(id, { ...r, expires: Date.now() + 30 * 60 * 1000 })
      return `${PUBLIC_API_URL}/payments/test-checkout/${id}`
    },

    routes(app, onPaid) {
      const session = (id: string) => {
        const s = sessions.get(id)
        return s && s.expires > Date.now() ? s : undefined
      }
      const pageHeaders = (res: express.Response) => {
        res.set('Cache-Control', 'no-store')
        res.set(
          'Content-Security-Policy',
          `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${new URL(APP_URL).origin}; frame-ancestors 'none'`
        )
      }

      app.get('/payments/test-checkout/:id', (req, res) => {
        const s = session(req.params.id)
        pageHeaders(res)
        if (!s) return void res.status(404).send('This checkout has expired. Go back and press Pay again.')
        res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Test checkout</title></head>
<body style="font-family:system-ui,sans-serif;max-width:420px;margin:60px auto;padding:0 16px">
<p style="background:#fef3c7;color:#78350f;padding:8px 12px;border-radius:6px">Test mode: no real payment is taken.</p>
<h1 style="margin-bottom:4px">${escapeHtml(formatted(s))}</h1>
<p>Invoice ${escapeHtml(s.invoiceNumber)} · ${escapeHtml(s.customerEmail)}</p>
<form method="post"><button name="action" value="pay" style="font:inherit;padding:10px 16px">Pay ${escapeHtml(formatted(s))}</button>
<button name="action" value="cancel" style="font:inherit;padding:10px 16px">Cancel</button></form>
</body></html>`)
      })

      app.post('/payments/test-checkout/:id', express.urlencoded({ extended: false, limit: '1kb' }), (req, res) => {
        const s = session(req.params.id)
        pageHeaders(res)
        if (!s) return void res.status(404).send('This checkout has expired.')
        sessions.delete(req.params.id)
        if (req.body?.action !== 'pay') return void res.redirect(303, s.cancelUrl)
        onPaid({ invoiceId: s.invoiceId, amount: s.amount, currency: s.currency, providerRef: req.params.id })
        res.redirect(303, s.successUrl)
      })
    },
  }
}
