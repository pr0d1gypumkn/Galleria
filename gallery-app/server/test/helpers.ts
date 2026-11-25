// Starts the real app on a random local port and talks to it over HTTP, like the browser does.
import { once } from 'events'
import type { AddressInfo } from 'net'
import { createApp } from '../src/app'
import { lastCode } from './mailbox'

export const PHOTOGRAPHER = 'photographer@example.com'

// A real 1x1 PNG.
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

type GqlError = { message: string; extensions?: { code?: string } }
export type GqlResult = { data?: any; errors?: GqlError[] }

let ipCounter = 0
/** A fresh client IP (the app trusts X-Forwarded-For from localhost, as behind Caddy). */
export const newIp = () => `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`

export const errorCode = (r: GqlResult) => r.errors?.[0]?.extensions?.code

export async function startServer() {
  const { app, apollo } = await createApp()
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  async function gql(
    query: string,
    variables: Record<string, unknown> = {},
    opts: { token?: string; ip?: string } = {}
  ): Promise<GqlResult> {
    const res = await fetch(`${base}/graphql`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': opts.ip ?? '10.255.0.1',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    })
    return (await res.json()) as GqlResult
  }

  const requestOtp = (email: string, ip?: string) =>
    gql('mutation ($email: String!) { requestOtp(email: $email) }', { email }, { ip })

  const verifyOtp = (email: string, code: string, ip?: string) =>
    gql(
      'mutation ($email: String!, $code: String!) { verifyOtp(email: $email, code: $code) { token viewer { email isPhotographer } } }',
      { email, code },
      { ip }
    )

  /** Full sign-in: request a code, read it from the test mailbox, exchange it for a session token. */
  async function signIn(email: string): Promise<string> {
    const ip = newIp()
    await requestOtp(email, ip)
    const res = await verifyOtp(email, lastCode(email), ip)
    if (!res.data?.verifyOtp) throw new Error(`Sign-in failed for ${email}: ${JSON.stringify(res.errors)}`)
    return res.data.verifyOtp.token
  }

  async function createShoot(token: string, title: string, shareWith: string[] = []): Promise<string> {
    const res = await gql(
      'mutation ($title: String!) { createShoot(title: $title, date: "2026-06-01") { id } }',
      { title },
      { token }
    )
    const id = res.data.createShoot.id as string
    for (const email of shareWith) await share(token, id, email)
    return id
  }

  const share = (token: string, shootId: string, email: string, notify = false) =>
    gql(
      'mutation ($shootId: ID!, $email: String!, $notify: Boolean) { shareShoot(shootId: $shootId, email: $email, notify: $notify) { id sharedWith } }',
      { shootId, email, notify },
      { token }
    )

  async function upload(token: string | undefined, files: { name: string; bytes: Buffer }[], shootId?: string) {
    const form = new FormData()
    if (shootId) form.append('shootId', shootId)
    for (const f of files) form.append('photos', new Blob([new Uint8Array(f.bytes)]), f.name)
    const res = await fetch(`${base}/upload`, {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: form,
    })
    return { status: res.status, body: (await res.json()) as { added?: string[]; rejected?: unknown[]; error?: string } }
  }

  /** Fetch a photo URL handed out by the API, against this test server. */
  const fetchFile = (url: string) => {
    const u = new URL(url)
    return fetch(`${base}${u.pathname}${u.search}`)
  }

  async function close() {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    await apollo.stop()
  }

  return { base, gql, requestOtp, verifyOtp, signIn, createShoot, share, upload, fetchFile, close }
}

export type TestServer = Awaited<ReturnType<typeof startServer>>
