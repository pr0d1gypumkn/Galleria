// Private photo storage on local disk, served only through short-lived signed URLs.
// To move to S3/R2/GCS later, replace saveFile/openFile/removeFile and have photoUrl
// return the provider's presigned URL instead.
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { FILE_URL_SECRET, PUBLIC_API_URL, UPLOAD_DIR } from './config'
import type { PhotoRow } from './store'

const HOUR = 60 * 60 * 1000

// ---- Signed URLs -----------------------------------------------------------

const sign = (photoId: string, exp: number) =>
  crypto.createHmac('sha256', FILE_URL_SECRET).update(`${photoId}.${exp}`).digest('base64url')

/**
 * URL for an <img> tag. Shoot photos get a signature that expires in 1–2 hours; the expiry is
 * rounded to the hour so the URL stays the same between page loads and the browser can cache it.
 * Only hand these out after checking the viewer may see the shoot.
 */
export function photoUrl(photo: PhotoRow, opts: { download?: boolean } = {}) {
  const base = `${PUBLIC_API_URL}/files/${photo.id}`
  const dl = opts.download ? 'dl=1' : ''
  if (photo.shoot_id === null) return dl ? `${base}?${dl}` : base // public portfolio
  const exp = Math.ceil((Date.now() + HOUR) / HOUR) * HOUR
  return `${base}?exp=${exp}&sig=${sign(photo.id, exp)}${dl ? `&${dl}` : ''}`
}

export function verifySignature(photoId: string, exp: string | undefined, sig: string | undefined): boolean {
  if (!exp || !sig || !/^\d+$/.test(exp)) return false
  const expNum = Number(exp)
  if (Date.now() > expNum) return false
  const expected = Buffer.from(sign(photoId, expNum))
  const given = Buffer.from(sig)
  return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}

// ---- Content sniffing ------------------------------------------------------
// Decide the type from the file's bytes, never from the client-supplied name or MIME type.
// Only formats browsers render as images are accepted (no SVG/HTML, which could run script).

export function sniffImageType(head: Buffer): string | null {
  const ascii = (start: number, end: number) => head.subarray(start, end).toString('latin1')
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png'
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'image/avif'
  return null
}

export function readHead(filePath: string, bytes = 32): Buffer {
  const fd = fs.openSync(filePath, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    const n = fs.readSync(fd, buf, 0, bytes, 0)
    return buf.subarray(0, n)
  } finally {
    fs.closeSync(fd)
  }
}

// ---- Storage ---------------------------------------------------------------

const keyPath = (key: string) => {
  if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error('Invalid file key')
  return path.join(UPLOAD_DIR, key)
}

/** Moves a validated temp file into permanent storage and returns its key. */
export function saveFile(tempPath: string): string {
  const key = crypto.randomUUID()
  fs.renameSync(tempPath, keyPath(key))
  return key
}

export const filePath = (key: string) => keyPath(key)

export function removeFile(key: string) {
  fs.rm(keyPath(key), { force: true }, (err) => err && console.error('Failed to delete file', key, err))
}

/** Filename for Content-Disposition: keep it boring and header-safe. */
export function safeFilename(name: string, contentType: string) {
  const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/avif': '.avif' }[
    contentType
  ]
  const base = path.parse(name).name.replace(/[^\w.\- ]+/g, '_').slice(0, 100) || 'photo'
  return base + (ext || '')
}
