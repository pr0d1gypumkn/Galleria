import './config'
import nodemailer from 'nodemailer'

// If SMTP_HOST is set, mail goes out over SMTP. Otherwise (local development) the
// message is printed to the server console so you can copy the code from there.
const smtpConfigured = Boolean(process.env.SMTP_HOST)

const transport = smtpConfigured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    })
  : null

const FROM = process.env.MAIL_FROM || 'Galleria <no-reply@localhost>'

/** Plain-text email. Used by the core app and by optional features (invoices, payments). */
export async function sendEmail(to: string, subject: string, text: string) {
  if (!transport) {
    console.log(`\n📧 [dev mail] to=${to}\n   subject: ${subject}\n   ${text.replace(/\n/g, '\n   ')}\n`)
    return
  }
  await transport.sendMail({ from: FROM, to, subject, text })
}

export function sendOtpEmail(to: string, code: string, ttlMinutes: number) {
  return sendEmail(
    to,
    `Your Galleria sign-in code: ${code}`,
    `Your one-time sign-in code is ${code}.\n\nIt expires in ${ttlMinutes} minutes. If you didn't request it, you can ignore this email.`
  )
}

export function sendShareEmail(to: string, shootTitle: string, link: string) {
  return sendEmail(
    to,
    `Your photos are ready: ${shootTitle}`,
    `Your photographer has shared "${shootTitle}" with you.\n\nView it here: ${link}\n\nYou'll be asked for this email address and a one-time code we'll send you.`
  )
}

export const mailMode = smtpConfigured ? 'smtp' : 'console'
