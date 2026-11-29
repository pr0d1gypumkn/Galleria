// Optional features. Each one is switched with FEATURE_<NAME>=true|false (see .env.example).
// A disabled feature adds nothing: no tables are created, no GraphQL fields or routes exist,
// and the web app hides its screens. Its data stays in the database for when it's turned back on.
import type { Feature } from './types'
import { invoices } from './invoices'
import { payments } from './payments'

/** Every optional feature. To add one, write a module that exports a Feature and list it here. */
const ALL: Feature[] = [invoices, payments]

const problems: string[] = []

function setting(f: Feature): boolean {
  const key = `FEATURE_${f.name.toUpperCase()}`
  const raw = (process.env[key] ?? '').trim()
  if (!raw) return f.enabledByDefault
  if (/^(1|true|on|yes)$/i.test(raw)) return true
  if (/^(0|false|off|no)$/i.test(raw)) return false
  problems.push(`${key} must be true or false (got "${raw}")`)
  return false
}

export const features: Feature[] = ALL.filter(setting)

for (const f of features) {
  for (const dep of f.requires ?? []) {
    if (!features.some((x) => x.name === dep)) {
      problems.push(`FEATURE_${f.name.toUpperCase()} needs FEATURE_${dep.toUpperCase()}=true`)
    }
  }
  problems.push(...(f.configProblems?.() ?? []))
}

if (problems.length) {
  console.error('Refusing to start:\n  - ' + problems.join('\n  - '))
  process.exit(1)
}

for (const f of features) f.migrate?.()

export const enabledFeatureNames = features.map((f) => f.name)
export const isEnabled = (name: string) => enabledFeatureNames.includes(name)
export const grantsSignIn = (email: string) => features.some((f) => f.grantsSignIn?.(email))
