import type express from 'express'

/**
 * An optional, self-contained part of the app (invoicing, payments...). The core app knows nothing
 * about a feature beyond this interface, so a disabled feature adds no tables, GraphQL fields or routes.
 */
export interface Feature {
  /** Short id, used in FEATURE_<NAME> settings and reported to the web app. */
  name: string
  /** Whether it is on when FEATURE_<NAME> isn't set. */
  enabledByDefault: boolean
  /** Other features that must be enabled too. */
  requires?: string[]
  /** Settings this feature needs; problems stop the server from starting. Called only when enabled. */
  configProblems?(): string[]
  /** Creates the feature's tables. Must be safe to run on every start. */
  migrate?(): void
  /** GraphQL additions, written with `extend type Query/Mutation/...`. */
  typeDefs?: string
  resolvers?: Record<string, Record<string, unknown>>
  /** HTTP routes (e.g. payment webhooks). Each route sets up its own body parsing. */
  routes?(app: express.Express): void
  /** Lets more people request a sign-in code, e.g. a client with an invoice but no shared shoot. */
  grantsSignIn?(email: string): boolean
  /** Printed at start-up. */
  describe?(): string
}
