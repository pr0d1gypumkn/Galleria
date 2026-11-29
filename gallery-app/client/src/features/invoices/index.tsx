import React from 'react'
import type { ClientFeature } from '../../featureKit'
import InvoiceDetail from './InvoiceDetail'
import InvoiceEditor from './InvoiceEditor'
import Invoices from './Invoices'
import ShootInvoices from './ShootInvoices'

export const invoicesFeature: ClientFeature = {
  name: 'invoices',
  navLinks: () => [{ to: '/invoices', label: 'Invoices' }],
  routes: [
    { path: '/invoices', element: <Invoices />, requiresSignIn: true },
    { path: '/invoices/new', element: <InvoiceEditor />, requiresSignIn: true },
    { path: '/invoices/:id', element: <InvoiceDetail />, requiresSignIn: true },
    { path: '/invoices/:id/edit', element: <InvoiceEditor />, requiresSignIn: true },
  ],
  slots: { 'shoot.panel': ShootInvoices },
}
