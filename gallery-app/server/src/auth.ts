import crypto from 'crypto'
import { PHOTOGRAPHER_EMAIL } from './config'
import { db } from './store'

export { PHOTOGRAPHER_EMAIL }

export const OTP_TTL_MINUTES = 10
const OTP_TTL_MS = OTP_TTL_MINUTES * 60 * 1000
const OTP_MAX_ATTEMPTS = 5
const OTP_RESEND_COOLDOWN_MS = 30 * 1000
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')

// ---- One-time codes (only a hash is stored) --------------------------------

type OtpRow = { email: string; code_hash: string; expires_at: number; attempts: number; issued_at: number }

export type IssueResult = { ok: true; code: string } | { ok: false; reason: 'cooldown' }

export function issueOtp(email: string): IssueResult {
  const now = Date.now()
  const existing = db.prepare('SELECT * FROM otps WHERE email = ?').get(email) as OtpRow | undefined
  if (existing && now - existing.issued_at < OTP_RESEND_COOLDOWN_MS) return { ok: false, reason: 'cooldown' }

  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0')
  db.prepare(
    `INSERT INTO otps (email, code_hash, expires_at, attempts, issued_at) VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at,
       attempts = 0, issued_at = excluded.issued_at`
  ).run(email, sha256(`${email}:${code}`), now + OTP_TTL_MS, now)
  return { ok: true, code }
}

/** Checks a code. Codes are single-use and void after too many wrong guesses. */
export function verifyOtp(email: string, code: string): boolean {
  const pending = db.prepare('SELECT * FROM otps WHERE email = ?').get(email) as OtpRow | undefined
  if (!pending) return false
  if (Date.now() > pending.expires_at || pending.attempts >= OTP_MAX_ATTEMPTS) {
    db.prepare('DELETE FROM otps WHERE email = ?').run(email)
    return false
  }
  db.prepare('UPDATE otps SET attempts = attempts + 1 WHERE email = ?').run(email)

  const given = Buffer.from(sha256(`${email}:${code.trim()}`), 'hex')
  const expected = Buffer.from(pending.code_hash, 'hex')
  if (!crypto.timingSafeEqual(given, expected)) return false

  db.prepare('DELETE FROM otps WHERE email = ?').run(email)
  return true
}

// ---- Sessions: opaque random bearer tokens, only their hash is stored -------

export function createSession(email: string): string {
  const token = crypto.randomBytes(32).toString('base64url')
  const now = Date.now()
  db.prepare('INSERT INTO sessions (token_hash, email, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    sha256(token),
    email,
    now + SESSION_TTL_MS,
    now
  )
  return token
}

export function getSessionEmail(token: string | undefined): string | null {
  if (!token) return null
  const row = db.prepare('SELECT email, expires_at FROM sessions WHERE token_hash = ?').get(sha256(token)) as
    | { email: string; expires_at: number }
    | undefined
  if (!row) return null
  if (Date.now() > row.expires_at) {
    destroySession(token)
    return null
  }
  return row.email
}

export function destroySession(token: string | undefined) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token))
}

export function bearerToken(header: string | undefined) {
  return header?.startsWith('Bearer ') ? header.slice(7) : undefined
}

// Drop expired rows now and then.
setInterval(() => {
  const now = Date.now()
  db.prepare('DELETE FROM otps WHERE expires_at < ?').run(now)
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now)
}, 10 * 60 * 1000).unref()
