import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PHOTOGRAPHER, TestServer, errorCode, newIp, startServer } from './helpers'
import { mailsTo } from './mailbox'

const SHOOTS = '{ shoots { id title sharedWith } }'
const SHOOT = 'query ($id: ID!) { shoot(id: $id) { id title sharedWith } }'

let s: TestServer
let photographer: string
let alice: string
let bob: string
let aliceShoot: string
let bobShoot: string

beforeAll(async () => {
  s = await startServer()
  photographer = await s.signIn(PHOTOGRAPHER)
  aliceShoot = await s.createShoot(photographer, 'Alice wedding', ['alice@example.com'])
  bobShoot = await s.createShoot(photographer, 'Bob headshots', ['bob@example.com'])
  alice = await s.signIn('alice@example.com')
  bob = await s.signIn('bob@example.com')
})
afterAll(() => s.close())

describe('who can see which shoots', () => {
  it('requires sign-in', async () => {
    expect(errorCode(await s.gql(SHOOTS))).toBe('UNAUTHENTICATED')
    expect(errorCode(await s.gql(SHOOT, { id: aliceShoot }))).toBe('UNAUTHENTICATED')
  })

  it('shows the photographer every shoot and who it is shared with', async () => {
    const { data } = await s.gql(SHOOTS, {}, { token: photographer })
    const byId = Object.fromEntries(data.shoots.map((x: any) => [x.id, x.sharedWith]))
    expect(byId[aliceShoot]).toEqual(['alice@example.com'])
    expect(byId[bobShoot]).toEqual(['bob@example.com'])
  })

  it('shows a client only the shoots shared with them', async () => {
    const { data } = await s.gql(SHOOTS, {}, { token: alice })
    expect(data.shoots).toEqual([{ id: aliceShoot, title: 'Alice wedding', sharedWith: null }])
  })

  it('never shows a client who else a shoot is shared with', async () => {
    await s.share(photographer, aliceShoot, 'alice-partner@example.com')
    const { data } = await s.gql(SHOOT, { id: aliceShoot }, { token: alice })
    expect(data.shoot.sharedWith).toBeNull()
  })

  it("gives the same error for someone else's shoot as for one that doesn't exist", async () => {
    const other = await s.gql(SHOOT, { id: bobShoot }, { token: alice })
    const missing = await s.gql(SHOOT, { id: '00000000-0000-0000-0000-000000000000' }, { token: alice })
    expect(other.data?.shoot ?? null).toBeNull()
    expect(other.errors).toEqual(missing.errors)
    expect(errorCode(other)).toBe('FORBIDDEN')
  })

  it('matches shared emails regardless of case', async () => {
    const shoot = await s.createShoot(photographer, 'Carol portraits', ['  Carol@Example.COM '])
    const carol = await s.signIn('carol@example.com')
    expect((await s.gql(SHOOT, { id: shoot }, { token: carol })).data.shoot.id).toBe(shoot)
  })
})

describe('only the photographer can manage shoots', () => {
  const attempts: [string, string, () => Record<string, unknown>][] = [
    ['create a shoot', 'mutation { createShoot(title: "Mine", date: "2026-01-01") { id } }', () => ({})],
    ['rename a shoot', 'mutation ($id: ID!) { updateShoot(id: $id, title: "Hacked") { id } }', () => ({ id: aliceShoot })],
    ['delete a shoot', 'mutation ($id: ID!) { deleteShoot(id: $id) }', () => ({ id: aliceShoot })],
    ['remove a photo', 'mutation { removePhoto(photoId: "x") }', () => ({})],
    [
      'share a shoot',
      'mutation ($id: ID!) { shareShoot(shootId: $id, email: "friend@example.com") { id } }',
      () => ({ id: aliceShoot }),
    ],
    [
      'unshare a shoot',
      'mutation ($id: ID!) { unshareShoot(shootId: $id, email: "bob@example.com") { id } }',
      () => ({ id: bobShoot }),
    ],
  ]

  it.each(attempts)('a client cannot %s', async (_name, query, vars) => {
    expect(errorCode(await s.gql(query, vars(), { token: alice }))).toBe('FORBIDDEN')
  })

  it('validates shoot details', async () => {
    const bad = (q: string) => s.gql(q, {}, { token: photographer }).then(errorCode)
    expect(await bad('mutation { createShoot(title: "  ", date: "2026-01-01") { id } }')).toBe('BAD_USER_INPUT')
    expect(await bad('mutation { createShoot(title: "Ok", date: "01/02/2026") { id } }')).toBe('BAD_USER_INPUT')
  })

  it('emails the client when a shoot is shared with them', async () => {
    await s.share(photographer, bobShoot, 'dana@example.com', true)
    expect(mailsTo('dana@example.com')).toEqual([
      { to: 'dana@example.com', kind: 'share', link: `http://localhost:5173/shoots/${bobShoot}` },
    ])
  })
})

describe('revoking access', () => {
  it('takes effect on the very next request', async () => {
    expect((await s.gql(SHOOT, { id: bobShoot }, { token: bob })).data.shoot.id).toBe(bobShoot)
    await s.gql(
      'mutation ($id: ID!) { unshareShoot(shootId: $id, email: "bob@example.com") { id } }',
      { id: bobShoot },
      { token: photographer }
    )
    expect(errorCode(await s.gql(SHOOT, { id: bobShoot }, { token: bob }))).toBe('FORBIDDEN')
    expect((await s.gql(SHOOTS, {}, { token: bob })).data.shoots).toEqual([])
  })

  it('stops sending sign-in codes once a deleted shoot was the only one shared', async () => {
    const shoot = await s.createShoot(photographer, 'Short-lived', ['erin@example.com'])
    await s.gql('mutation ($id: ID!) { deleteShoot(id: $id) }', { id: shoot }, { token: photographer })
    await s.requestOtp('erin@example.com', newIp())
    expect(mailsTo('erin@example.com').filter((m) => m.kind === 'otp')).toHaveLength(0)
  })
})
