import { gql } from '@apollo/client'

export const INVOICE_FIELDS = `
  id number status isOverdue clientEmail currency issueDate dueDate notes
  subtotal taxRate taxLabel tax total amountPaid amountDue sentAt paidAt
  shoot { id title }
  items { id description quantity unitAmount amount }
  payments { id amount method note createdAt }
  issuer { name details }
`

export const INVOICES = gql`
  query Invoices {
    invoices { id number status isOverdue clientEmail currency dueDate total amountDue shoot { id title } }
  }
`

export const INVOICE = gql`query Invoice($id: ID!) { invoice(id: $id) { ${INVOICE_FIELDS} } }`

export const INVOICE_DEFAULTS = gql`query InvoiceDefaults { invoiceDefaults { currency taxRate taxLabel dueDate } }`

export const SHOOT_OPTIONS = gql`query ShootOptions { shoots { id title date sharedWith } }`

export const SHOOT_INVOICES = gql`
  query ShootInvoices($id: ID!) {
    shoot(id: $id) { id invoices { id number status isOverdue currency total amountDue } }
  }
`

export const CREATE_INVOICE = gql`
  mutation CreateInvoice($input: InvoiceInput!) { createInvoice(input: $input) { id } }
`
export const UPDATE_INVOICE = gql`
  mutation UpdateInvoice($id: ID!, $input: InvoiceInput!) { updateInvoice(id: $id, input: $input) { ${INVOICE_FIELDS} } }
`
export const SEND_INVOICE = gql`mutation SendInvoice($id: ID!) { sendInvoice(id: $id) { ${INVOICE_FIELDS} } }`
export const VOID_INVOICE = gql`mutation VoidInvoice($id: ID!) { voidInvoice(id: $id) { ${INVOICE_FIELDS} } }`
export const DELETE_INVOICE = gql`mutation DeleteInvoice($id: ID!) { deleteInvoice(id: $id) }`
export const RECORD_PAYMENT = gql`
  mutation RecordPayment($invoiceId: ID!, $amount: Int!, $note: String) {
    recordPayment(invoiceId: $invoiceId, amount: $amount, note: $note) { ${INVOICE_FIELDS} }
  }
`
