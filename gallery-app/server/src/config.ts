import './env'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

export const isProd = process.env.NODE_ENV === 'production'

const normalize = (email: string) => email.trim().toLowerCase()

export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'))
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads')
export const TMP_DIR = path.join(DATA_DIR, 'tmp')
for (const dir of [DATA_DIR, UPLOAD_DIR, TMP_DIR]) fs.mkdirSync(dir, { recursive: true })

export const PORT = Number(process.env.PORT || 4000)
/** Where the React app is served; used for CORS and links in emails. */
export const APP_URL = (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '')
/** Public origin of this server; used to build photo URLs. */
export const PUBLIC_API_URL = (process.env.PUBLIC_API_URL || `http://localhost:${PORT}`).replace(/\/$/, '')
/** Set when running behind a reverse proxy / load balancer so req.ip is the real client IP. */
export const TRUST_PROXY = process.env.TRUST_PROXY || (isProd ? '1' : 'loopback')

export const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 50)

const problems: string[] = []

export const PHOTOGRAPHER_EMAIL = normalize(process.env.PHOTOGRAPHER_EMAIL || (isProd ? '' : 'photographer@example.com'))
if (!PHOTOGRAPHER_EMAIL) problems.push('PHOTOGRAPHER_EMAIL must be set')

/** Secret used to sign photo URLs. Must be stable across restarts and kept private. */
export const FILE_URL_SECRET = (() => {
  const fromEnv = process.env.FILE_URL_SECRET
  if (fromEnv) {
    if (fromEnv.length < 32) problems.push('FILE_URL_SECRET must be at least 32 characters')
    return fromEnv
  }
  if (isProd) {
    problems.push('FILE_URL_SECRET must be set (e.g. `openssl rand -base64 48`)')
    return ''
  }
  // Development: generate once and keep it in the data dir so links survive restarts.
  const file = path.join(DATA_DIR, '.dev-file-secret')
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(48).toString('base64'), { mode: 0o600 })
  return fs.readFileSync(file, 'utf8').trim()
})()

if (isProd && !process.env.SMTP_HOST) problems.push('SMTP_HOST must be set so sign-in codes can be emailed')
if (isProd && !APP_URL.startsWith('https://')) problems.push('APP_URL must be https:// in production')
if (isProd && !PUBLIC_API_URL.startsWith('https://')) problems.push('PUBLIC_API_URL must be https:// in production')

if (problems.length) {
  console.error('Refusing to start:\n  - ' + problems.join('\n  - '))
  process.exit(1)
}
