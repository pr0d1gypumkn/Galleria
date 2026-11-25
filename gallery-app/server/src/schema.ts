import { GraphQLError } from 'graphql'
import { APP_URL } from './config'
import { OTP_TTL_MINUTES, PHOTOGRAPHER_EMAIL, createSession, destroySession, issueOtp, verifyOtp } from './auth'
import { photoUrl, removeFile } from './files'
import { sendOtpEmail, sendShareEmail } from './mailer'
import { limits } from './ratelimit'
import * as store from './store'
import type { PhotoRow, ShootRow } from './store'

export type Context = { email: string | null; token: string | undefined; ip: string }

export const typeDefs = `#graphql
  type Viewer {
    email: String!
    isPhotographer: Boolean!
  }

  type Photo {
    id: ID!
    title: String!
    "Image URL. For shoot photos it is signed and expires within ~2 hours."
    src: String!
    "Same image, served as a file download."
    downloadUrl: String!
  }

  type Shoot {
    id: ID!
    title: String!
    description: String!
    date: String!
    photos: [Photo!]!
    photoCount: Int!
    coverSrc: String
    "Only visible to the photographer; null for clients."
    sharedWith: [String!]
  }

  type AuthPayload {
    token: String!
    viewer: Viewer!
  }

  type Query {
    me: Viewer
    publicPhotos: [Photo!]!
    "Photographer: every shoot. Client: only shoots shared with their email."
    shoots: [Shoot!]!
    shoot(id: ID!): Shoot
  }

  type Mutation {
    "Always returns true so it can't be used to discover which emails have access."
    requestOtp(email: String!): Boolean!
    verifyOtp(email: String!, code: String!): AuthPayload!
    signOut: Boolean!

    createShoot(title: String!, description: String, date: String!): Shoot!
    updateShoot(id: ID!, title: String, description: String, date: String): Shoot!
    deleteShoot(id: ID!): Boolean!
    "Photos are added with POST /upload (multipart). This removes one from a shoot or the portfolio."
    removePhoto(photoId: ID!): Boolean!
    shareShoot(shootId: ID!, email: String!, notify: Boolean = true): Shoot!
    unshareShoot(shootId: ID!, email: String!): Shoot!
  }
`

// ---- Errors ------------------------------------------------------------------

const fail = (code: string, message: string) => new GraphQLError(message, { extensions: { code } })
const unauthenticated = (m = 'Sign in required') => fail('UNAUTHENTICATED', m)
const forbidden = (m: string) => fail('FORBIDDEN', m)
const badInput = (m: string) => fail('BAD_USER_INPUT', m)
const tooMany = () => fail('RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.')

// ---- Access checks -------------------------------------------------------------

export const isPhotographer = (ctx: Pick<Context, 'email'>) => ctx.email === PHOTOGRAPHER_EMAIL

function requireAuth(ctx: Context): string {
  if (!ctx.email) throw unauthenticated()
  return ctx.email
}

function requirePhotographer(ctx: Context) {
  requireAuth(ctx)
  if (!isPhotographer(ctx)) throw forbidden('Photographer only')
}

export const canViewShoot = (email: string | null, shootId: string) =>
  !!email && (email === PHOTOGRAPHER_EMAIL || store.isSharedWith(shootId, email))

/** Unknown and unshared shoots give the same error, so shoot ids can't be probed. */
function viewableShoot(ctx: Context, id: string): ShootRow {
  requireAuth(ctx)
  const shoot = store.findShoot(id)
  if (!shoot || !canViewShoot(ctx.email, shoot.id)) throw forbidden('Shoot not found or not shared with you')
  return shoot
}

function ownedShoot(ctx: Context, id: string): ShootRow {
  requirePhotographer(ctx)
  const shoot = store.findShoot(id)
  if (!shoot) throw badInput('Shoot not found')
  return shoot
}

// ---- Validation ------------------------------------------------------------------

function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date))) throw badInput('Date must be YYYY-MM-DD')
  return date
}

function validText(value: string, field: string, max: number, required = false) {
  const v = value.trim()
  if (required && !v) throw badInput(`${field} is required`)
  if (v.length > max) throw badInput(`${field} must be at most ${max} characters`)
  return v
}

function validEmail(raw: string) {
  const email = store.normalizeEmail(raw)
  if (!store.isValidEmail(email)) throw badInput('Enter a valid email address')
  return email
}

// ---- Resolvers ---------------------------------------------------------------------
// Photo URLs are only produced from inside a resolver that already passed an access check
// (a viewable shoot, or the public portfolio), so a signed URL is proof of permission.

export const resolvers = {
  Photo: {
    src: (p: PhotoRow) => photoUrl(p),
    downloadUrl: (p: PhotoRow) => photoUrl(p, { download: true }),
  },

  Shoot: {
    photos: (s: ShootRow) => store.photosFor(s.id),
    photoCount: (s: ShootRow) => store.photoCount(s.id),
    coverSrc: (s: ShootRow) => {
      const first = store.firstPhoto(s.id)
      return first ? photoUrl(first) : null
    },
    sharedWith: (s: ShootRow, _: unknown, ctx: Context) => (isPhotographer(ctx) ? store.sharesFor(s.id) : null),
  },

  Query: {
    me: (_: unknown, __: unknown, ctx: Context) =>
      ctx.email ? { email: ctx.email, isPhotographer: isPhotographer(ctx) } : null,
    publicPhotos: () => store.photosFor(null),
    shoots: (_: unknown, __: unknown, ctx: Context) => {
      const email = requireAuth(ctx)
      return isPhotographer(ctx) ? store.allShoots() : store.shootsSharedWith(email)
    },
    shoot: (_: unknown, { id }: { id: string }, ctx: Context) => viewableShoot(ctx, id),
  },

  Mutation: {
    requestOtp: async (_: unknown, args: { email: string }, ctx: Context) => {
      const email = validEmail(args.email)
      if (!limits.otpRequestPerIp(ctx.ip)) throw tooMany()

      // Only send codes to people who actually have something to see. Answer the same either way.
      const allowed = email === PHOTOGRAPHER_EMAIL || store.emailHasAnyShoot(email)
      if (!allowed || !limits.otpRequestPerEmail(email)) return true

      const issued = issueOtp(email)
      if (issued.ok) {
        try {
          await sendOtpEmail(email, issued.code, OTP_TTL_MINUTES)
        } catch (err) {
          console.error('Failed to send OTP email', err)
          throw fail('INTERNAL_SERVER_ERROR', 'Could not send the code right now, please try again shortly')
        }
      }
      return true
    },

    verifyOtp: (_: unknown, args: { email: string; code: string }, ctx: Context) => {
      const email = store.normalizeEmail(args.email)
      if (!limits.otpVerifyPerIp(ctx.ip) || !limits.otpVerifyPerEmail(email)) throw tooMany()
      if (!/^\d{6}$/.test(args.code.trim()) || !verifyOtp(email, args.code)) {
        throw unauthenticated('That code is invalid or has expired')
      }
      const token = createSession(email)
      return { token, viewer: { email, isPhotographer: email === PHOTOGRAPHER_EMAIL } }
    },

    signOut: (_: unknown, __: unknown, ctx: Context) => {
      destroySession(ctx.token)
      return true
    },

    createShoot: (_: unknown, args: { title: string; description?: string | null; date: string }, ctx: Context) => {
      requirePhotographer(ctx)
      return store.insertShoot({
        title: validText(args.title, 'Title', 200, true),
        description: validText(args.description || '', 'Description', 2000),
        date: validDate(args.date),
      })
    },

    updateShoot: (
      _: unknown,
      args: { id: string; title?: string | null; description?: string | null; date?: string | null },
      ctx: Context
    ) => {
      ownedShoot(ctx, args.id)
      const fields: Partial<Pick<ShootRow, 'title' | 'description' | 'date'>> = {}
      if (args.title != null) fields.title = validText(args.title, 'Title', 200, true)
      if (args.description != null) fields.description = validText(args.description, 'Description', 2000)
      if (args.date != null) fields.date = validDate(args.date)
      return store.updateShoot(args.id, fields)
    },

    deleteShoot: (_: unknown, { id }: { id: string }, ctx: Context) => {
      ownedShoot(ctx, id)
      store.deleteShoot(id).forEach(removeFile)
      return true
    },

    removePhoto: (_: unknown, { photoId }: { photoId: string }, ctx: Context) => {
      requirePhotographer(ctx)
      const photo = store.findPhoto(photoId)
      if (!photo) throw badInput('Photo not found')
      store.deletePhotoRow(photoId)
      removeFile(photo.file_key)
      return true
    },

    shareShoot: async (_: unknown, args: { shootId: string; email: string; notify?: boolean }, ctx: Context) => {
      const shoot = ownedShoot(ctx, args.shootId)
      const email = validEmail(args.email)
      if (email === PHOTOGRAPHER_EMAIL) throw badInput('You already have access to every shoot')
      if (store.addShare(shoot.id, email) && args.notify !== false) {
        sendShareEmail(email, shoot.title, `${APP_URL}/shoots/${shoot.id}`).catch((err) =>
          console.error('Failed to send share email', err)
        )
      }
      return shoot
    },

    // Access is checked on every request, so removing an email revokes it right away
    // (any image URL they already loaded stops working within ~2 hours).
    unshareShoot: (_: unknown, args: { shootId: string; email: string }, ctx: Context) => {
      const shoot = ownedShoot(ctx, args.shootId)
      store.removeShare(shoot.id, store.normalizeEmail(args.email))
      return shoot
    },
  },
}
