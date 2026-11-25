import crypto from 'crypto'
import fs from 'fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { filePath } from '../src/files'
import * as store from '../src/store'
import { PHOTOGRAPHER, PNG, TestServer, startServer } from './helpers'

const SHOOT_PHOTOS = 'query ($id: ID!) { shoot(id: $id) { photos { id src downloadUrl } } }'

let s: TestServer
let photographer: string
let client: string
let shootId: string
let photoId: string
let photoSrc: string

beforeAll(async () => {
  s = await startServer()
  photographer = await s.signIn(PHOTOGRAPHER)
  shootId = await s.createShoot(photographer, 'Files', ['client@example.com'])
  client = await s.signIn('client@example.com')

  const res = await s.upload(photographer, [{ name: 'sunset.png', bytes: PNG }], shootId)
  photoId = res.body.added![0]
  const { data } = await s.gql(SHOOT_PHOTOS, { id: shootId }, { token: client })
  photoSrc = data.shoot.photos[0].src
})
afterAll(() => s.close())

describe('uploads', () => {
  it('refuses uploads from anyone but the photographer', async () => {
    expect((await s.upload(undefined, [{ name: 'a.png', bytes: PNG }], shootId)).status).toBe(403)
    expect((await s.upload(client, [{ name: 'a.png', bytes: PNG }], shootId)).status).toBe(403)
  })

  it('rejects files that are not images, whatever they are named', async () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>')
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const res = await s.upload(
      photographer,
      [
        { name: 'photo.jpg', bytes: html },
        { name: 'logo.svg', bytes: svg },
      ],
      shootId
    )
    expect(res.status).toBe(400)
    expect(res.body.added).toEqual([])
    expect(res.body.rejected).toHaveLength(2)
  })

  it('refuses uploads to a shoot that does not exist', async () => {
    const res = await s.upload(photographer, [{ name: 'a.png', bytes: PNG }], '00000000-0000-0000-0000-000000000000')
    expect(res.status).toBe(404)
  })

  it('stores photos under random names, never the uploaded name', async () => {
    const res = await s.upload(photographer, [{ name: '../../escape.png', bytes: PNG }], shootId)
    expect(res.status).toBe(201)
    const photo = store.findPhoto(res.body.added![0])!
    expect(photo.file_key).toMatch(/^[0-9a-f-]{36}$/)
    expect(photo.content_type).toBe('image/png')
    expect(fs.readFileSync(filePath(photo.file_key))).toEqual(PNG)
  })
})

describe('private photo links', () => {
  it('serve the photo to anyone holding a valid signed link', async () => {
    const res = await s.fetchFile(photoSrc)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toMatch(/^private, max-age=\d+$/)
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'")
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG)
  })

  it('expire within two hours', () => {
    const exp = Number(new URL(photoSrc).searchParams.get('exp'))
    expect(exp - Date.now()).toBeGreaterThan(60 * 60 * 1000 - 1000)
    expect(exp - Date.now()).toBeLessThanOrEqual(2 * 60 * 60 * 1000)
  })

  it('do not work without a signature, or with a tampered one', async () => {
    const url = new URL(photoSrc)
    const unsigned = `${url.origin}${url.pathname}`
    const badSig = new URL(photoSrc)
    badSig.searchParams.set('sig', 'A'.repeat(43))
    const laterExp = new URL(photoSrc)
    laterExp.searchParams.set('exp', String(Number(url.searchParams.get('exp')) + 24 * 60 * 60 * 1000))

    for (const u of [unsigned, badSig.toString(), laterExp.toString()]) expect((await s.fetchFile(u)).status).toBe(404)
  })

  it("can't be reused for another photo", async () => {
    const other = await s.upload(photographer, [{ name: 'other.png', bytes: PNG }], shootId)
    const swapped = photoSrc.replace(photoId, other.body.added![0])
    expect((await s.fetchFile(swapped)).status).toBe(404)
  })

  it('stop working once expired, even with a genuine signature', async () => {
    const exp = Date.now() - 1000
    const sig = crypto
      .createHmac('sha256', process.env.FILE_URL_SECRET!)
      .update(`${photoId}.${exp}`)
      .digest('base64url')
    expect((await s.fetchFile(`${s.base}/files/${photoId}?exp=${exp}&sig=${sig}`)).status).toBe(404)
  })

  it('offer a download with a safe file name', async () => {
    const { data } = await s.gql(SHOOT_PHOTOS, { id: shootId }, { token: client })
    const photo = data.shoot.photos.find((p: any) => p.id === photoId)
    const res = await s.fetchFile(photo.downloadUrl)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="?sunset\.png"?$/)
  })

  it('are only handed out to people who can see the shoot', async () => {
    const stranger = await s.createShoot(photographer, 'Elsewhere', ['stranger@example.com'])
    const strangerToken = await s.signIn('stranger@example.com')
    const res = await s.gql(SHOOT_PHOTOS, { id: shootId }, { token: strangerToken })
    expect(res.data?.shoot ?? null).toBeNull()
    expect(JSON.stringify(res)).not.toContain('sig=')
    expect(stranger).toBeTruthy()
  })
})

describe('portfolio photos', () => {
  it('are public and cacheable', async () => {
    const res = await s.upload(photographer, [{ name: 'portfolio.png', bytes: PNG }])
    expect(res.status).toBe(201)
    const { data } = await s.gql('{ publicPhotos { id src } }')
    const photo = data.publicPhotos.find((p: any) => p.id === res.body.added![0])
    expect(photo.src).not.toContain('sig=')
    const file = await s.fetchFile(photo.src)
    expect(file.status).toBe(200)
    expect(file.headers.get('cache-control')).toBe('public, max-age=86400')
  })
})

describe('deleting', () => {
  it('removes the photo file from disk', async () => {
    const res = await s.upload(photographer, [{ name: 'gone.png', bytes: PNG }], shootId)
    const photo = store.findPhoto(res.body.added![0])!
    await s.gql('mutation ($id: ID!) { removePhoto(photoId: $id) }', { id: photo.id }, { token: photographer })
    expect(store.findPhoto(photo.id)).toBeUndefined()
    await vi.waitFor(() => expect(fs.existsSync(filePath(photo.file_key))).toBe(false))
  })

  it('removes every file of a deleted shoot', async () => {
    const shoot = await s.createShoot(photographer, 'To delete')
    const res = await s.upload(
      photographer,
      [
        { name: 'a.png', bytes: PNG },
        { name: 'b.png', bytes: PNG },
      ],
      shoot
    )
    const keys = res.body.added!.map((id) => store.findPhoto(id)!.file_key)
    await s.gql('mutation ($id: ID!) { deleteShoot(id: $id) }', { id: shoot }, { token: photographer })
    await vi.waitFor(() => keys.forEach((k) => expect(fs.existsSync(filePath(k))).toBe(false)))
  })
})
