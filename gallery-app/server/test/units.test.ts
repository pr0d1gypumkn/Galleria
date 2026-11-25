// Small pure functions, tested without a server.
import { describe, expect, it } from 'vitest'
import { photoUrl, safeFilename, sniffImageType, verifySignature } from '../src/files'
import { isValidEmail, normalizeEmail } from '../src/store'
import type { PhotoRow } from '../src/store'
import { PNG } from './helpers'

describe('sniffImageType', () => {
  const bytes = (...parts: (string | number[])[]) =>
    Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))))

  it.each([
    ['JPEG', bytes([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'],
    ['PNG', PNG, 'image/png'],
    ['GIF', bytes('GIF89a'), 'image/gif'],
    ['WebP', bytes('RIFF', [0, 0, 0, 0], 'WEBP'), 'image/webp'],
    ['AVIF', bytes([0, 0, 0, 0x1c], 'ftypavif'), 'image/avif'],
  ])('recognises %s from its bytes', (_name, head, type) => {
    expect(sniffImageType(head)).toBe(type)
  })

  it.each([
    ['SVG', bytes('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['HTML', bytes('<!doctype html><html>')],
    ['PDF', bytes('%PDF-1.7')],
    ['an empty file', Buffer.alloc(0)],
  ])('rejects %s', (_name, head) => {
    expect(sniffImageType(head)).toBeNull()
  })
})

describe('safeFilename', () => {
  it('keeps ordinary names and uses the real type for the extension', () => {
    expect(safeFilename('Beach day.jpeg', 'image/jpeg')).toBe('Beach day.jpg')
    expect(safeFilename('actually-png.jpg', 'image/png')).toBe('actually-png.png')
  })

  it('strips characters that could break the download header', () => {
    expect(safeFilename('a"b;\r\nc.png', 'image/png')).toBe('a_b_c.png')
    expect(safeFilename('../../etc/passwd', 'image/png')).toBe('passwd.png')
    expect(safeFilename('', 'image/png')).toBe('photo.png')
  })
})

describe('signed photo URLs', () => {
  const photo = { id: 'photo-1', shoot_id: 'shoot-1' } as PhotoRow

  it('verify only for the photo they were made for', () => {
    const url = new URL(photoUrl(photo))
    const exp = url.searchParams.get('exp')!
    const sig = url.searchParams.get('sig')!
    expect(verifySignature('photo-1', exp, sig)).toBe(true)
    expect(verifySignature('photo-2', exp, sig)).toBe(false)
    expect(verifySignature('photo-1', String(Number(exp) + 1), sig)).toBe(false)
    expect(verifySignature('photo-1', undefined, sig)).toBe(false)
    expect(verifySignature('photo-1', '1e20', sig)).toBe(false)
  })

  it('are not used for public portfolio photos', () => {
    expect(photoUrl({ ...photo, shoot_id: null })).not.toContain('sig=')
  })
})

describe('emails', () => {
  it('are normalised and validated', () => {
    expect(normalizeEmail('  Someone@Example.COM ')).toBe('someone@example.com')
    expect(isValidEmail('someone@example.com')).toBe(true)
    expect(isValidEmail('someone@')).toBe(false)
    expect(isValidEmail('no spaces@example.com')).toBe(false)
  })
})
