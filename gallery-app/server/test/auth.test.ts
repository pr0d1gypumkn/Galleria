import crypto from 'crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../src/store'
import { PHOTOGRAPHER, TestServer, errorCode, newIp, startServer } from './helpers'
import { lastCode, mailsTo } from './mailbox'

const ME = '{ me { email isPhotographer } }'
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')

let s: TestServer
let photographerToken: string

beforeAll(async () => {
  s = await startServer()
  photographerToken = await s.signIn(PHOTOGRAPHER)
  // Clients can only sign in once something is shared with them.
  await s.createShoot(photographerToken, 'Sign-in tests', [
    'wrong@example.com',
    'once@example.com',
    'cooldown@example.com',
    'hashes@example.com',
    'signout@example.com',
  ])
})
afterAll(() => s.close())

describe('email one-time-code sign-in', () => {
  it('signs the photographer in and recognises them', async () => {
    const me = await s.gql(ME, {}, { token: photographerToken })
    expect(me.data.me).toEqual({ email: PHOTOGRAPHER, isPhotographer: true })
  })

  it('treats requests without a session as signed out', async () => {
    expect((await s.gql(ME)).data.me).toBeNull()
    expect((await s.gql(ME, {}, { token: 'made-up-token' })).data.me).toBeNull()
  })

  it('gives the same answer for an email with no access, and sends it nothing', async () => {
    const res = await s.requestOtp('stranger@example.com', newIp())
    expect(res).toEqual({ data: { requestOtp: true } })
    expect(mailsTo('stranger@example.com')).toHaveLength(0)
  })

  it('matches emails regardless of case and spacing', async () => {
    const ip = newIp()
    await s.requestOtp('  ONCE@Example.com ', ip)
    expect(mailsTo('once@example.com')).toHaveLength(1)
  })

  it('accepts each code only once', async () => {
    const code = lastCode('once@example.com')
    const ip = newIp()
    expect((await s.verifyOtp('once@example.com', code, ip)).data.verifyOtp.viewer).toEqual({
      email: 'once@example.com',
      isPhotographer: false,
    })
    expect(errorCode(await s.verifyOtp('once@example.com', code, ip))).toBe('UNAUTHENTICATED')
  })

  it('voids a code after 5 wrong guesses', async () => {
    const ip = newIp()
    await s.requestOtp('wrong@example.com', ip)
    const code = lastCode('wrong@example.com')
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) expect(errorCode(await s.verifyOtp('wrong@example.com', wrong, ip))).toBe('UNAUTHENTICATED')
    // Even the right code no longer works.
    expect(errorCode(await s.verifyOtp('wrong@example.com', code, ip))).toBe('UNAUTHENTICATED')
  })

  it('does not send another code within the 30-second cooldown', async () => {
    const ip = newIp()
    await s.requestOtp('cooldown@example.com', ip)
    await s.requestOtp('cooldown@example.com', ip)
    expect(mailsTo('cooldown@example.com')).toHaveLength(1)
  })

  it('stores only hashes of codes and session tokens', async () => {
    const ip = newIp()
    await s.requestOtp('hashes@example.com', ip)
    const code = lastCode('hashes@example.com')
    const otpRow = db.prepare('SELECT * FROM otps WHERE email = ?').get('hashes@example.com')
    expect(JSON.stringify(otpRow)).not.toContain(code)

    const token = (await s.verifyOtp('hashes@example.com', code, ip)).data.verifyOtp.token as string
    const sessions = db.prepare('SELECT token_hash FROM sessions').all() as { token_hash: string }[]
    expect(sessions.map((r) => r.token_hash)).toContain(sha256(token))
    expect(JSON.stringify(sessions)).not.toContain(token)
  })

  it('ends the session on sign-out', async () => {
    const token = await s.signIn('signout@example.com')
    expect((await s.gql(ME, {}, { token })).data.me.email).toBe('signout@example.com')
    await s.gql('mutation { signOut }', {}, { token })
    expect((await s.gql(ME, {}, { token })).data.me).toBeNull()
  })

  it('rejects malformed emails and codes', async () => {
    expect(errorCode(await s.requestOtp('not-an-email', newIp()))).toBe('BAD_USER_INPUT')
    expect(errorCode(await s.verifyOtp('once@example.com', 'abc', newIp()))).toBe('UNAUTHENTICATED')
  })
})

describe('rate limits', () => {
  it('allows 10 code requests per IP, then refuses', async () => {
    const ip = newIp()
    for (let i = 0; i < 10; i++) expect(errorCode(await s.requestOtp(`probe${i}@example.com`, ip))).toBeUndefined()
    expect(errorCode(await s.requestOtp('probe-last@example.com', ip))).toBe('RATE_LIMITED')
    // Another IP is unaffected.
    expect(errorCode(await s.requestOtp('probe-last@example.com', newIp()))).toBeUndefined()
  })

  it('allows 15 guesses per email across all IPs, then refuses', async () => {
    const email = 'guessed@example.com'
    for (let i = 0; i < 15; i++) expect(errorCode(await s.verifyOtp(email, '123456', newIp()))).toBe('UNAUTHENTICATED')
    expect(errorCode(await s.verifyOtp(email, '123456', newIp()))).toBe('RATE_LIMITED')
  })

  it('allows 30 guesses per IP across all emails, then refuses', async () => {
    const ip = newIp()
    for (let i = 0; i < 30; i++) expect(errorCode(await s.verifyOtp(`spray${i}@example.com`, '123456', ip))).toBe('UNAUTHENTICATED')
    expect(errorCode(await s.verifyOtp('spray-last@example.com', '123456', ip))).toBe('RATE_LIMITED')
  })
})
