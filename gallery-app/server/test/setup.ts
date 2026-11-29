// Runs before every test file: a throwaway data folder, fixed config, and a fake mailer.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, vi } from 'vitest'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galleria-test-'))

process.env.DATA_DIR = dataDir
process.env.PHOTOGRAPHER_EMAIL = 'photographer@example.com'
process.env.FILE_URL_SECRET = 'test-secret-for-signing-photo-urls-0123456789'
process.env.APP_URL = 'http://localhost:5173'
process.env.CLIENT_DIST = path.join(dataDir, 'no-client-build')
// Empty rather than deleted, so a developer's server/.env can't fill them in (it never overrides).
// Features start at their defaults; a test file can change them in vi.hoisted(), which runs after this.
for (const key of ['SMTP_HOST', 'FEATURE_INVOICES', 'FEATURE_PAYMENTS', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'CURRENCY']) {
  process.env[key] = ''
}

vi.mock('../src/mailer', async () => {
  const { mailbox } = await import('./mailbox')
  return {
    mailMode: 'console',
    sendOtpEmail: async (to: string, code: string) => void mailbox.push({ to, kind: 'otp', code }),
    sendShareEmail: async (to: string, _title: string, link: string) => void mailbox.push({ to, kind: 'share', link }),
    sendEmail: async (to: string, subject: string, text: string) => void mailbox.push({ to, kind: 'email', subject, text }),
  }
})

afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }))
