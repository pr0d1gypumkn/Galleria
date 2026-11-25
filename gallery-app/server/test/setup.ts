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
delete process.env.SMTP_HOST

vi.mock('../src/mailer', async () => {
  const { mailbox } = await import('./mailbox')
  return {
    mailMode: 'console',
    sendOtpEmail: async (to: string, code: string) => void mailbox.push({ to, kind: 'otp', code }),
    sendShareEmail: async (to: string, _title: string, link: string) => void mailbox.push({ to, kind: 'share', link }),
  }
})

afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }))
