// Shared by the core schema and the optional feature modules: request context, error helpers,
// access checks and input validation.
import { GraphQLError } from 'graphql'
import { PHOTOGRAPHER_EMAIL } from './config'
import * as store from './store'

export type Context = { email: string | null; token: string | undefined; ip: string }

// ---- Errors ------------------------------------------------------------------

export const fail = (code: string, message: string) => new GraphQLError(message, { extensions: { code } })
export const unauthenticated = (m = 'Sign in required') => fail('UNAUTHENTICATED', m)
export const forbidden = (m: string) => fail('FORBIDDEN', m)
export const badInput = (m: string) => fail('BAD_USER_INPUT', m)
export const tooMany = () => fail('RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.')

// ---- Access checks -------------------------------------------------------------

export const isPhotographer = (ctx: Pick<Context, 'email'>) => ctx.email === PHOTOGRAPHER_EMAIL

export function requireAuth(ctx: Context): string {
  if (!ctx.email) throw unauthenticated()
  return ctx.email
}

export function requirePhotographer(ctx: Context) {
  requireAuth(ctx)
  if (!isPhotographer(ctx)) throw forbidden('Photographer only')
}

export const canViewShoot = (email: string | null, shootId: string) =>
  !!email && (email === PHOTOGRAPHER_EMAIL || store.isSharedWith(shootId, email))

// ---- Validation ------------------------------------------------------------------

export function validDate(date: string, field = 'Date') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date))) throw badInput(`${field} must be YYYY-MM-DD`)
  return date
}

export function validText(value: string, field: string, max: number, required = false) {
  const v = value.trim()
  if (required && !v) throw badInput(`${field} is required`)
  if (v.length > max) throw badInput(`${field} must be at most ${max} characters`)
  return v
}

export function validEmail(raw: string) {
  const email = store.normalizeEmail(raw)
  if (!store.isValidEmail(email)) throw badInput('Enter a valid email address')
  return email
}

export function validInt(value: number, field: string, min: number, max: number) {
  if (!Number.isInteger(value) || value < min || value > max) throw badInput(`${field} must be between ${min} and ${max}`)
  return value
}
