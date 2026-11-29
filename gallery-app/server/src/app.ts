// The Express app, without listening or process handling, so tests can start it on any port.
import { APP_URL, CLIENT_DIST, MAX_UPLOAD_MB, PUBLIC_API_URL, TMP_DIR, TRUST_PROXY, isProd } from './config' // must stay first
import fs from 'fs'
import path from 'path'
import express from 'express'
import cors from 'cors'
import multer from 'multer'
import { ApolloServer } from '@apollo/server'
import { expressMiddleware } from '@as-integrations/express5'
import { ApolloServerPluginLandingPageDisabled } from '@apollo/server/plugin/disabled'
import { PHOTOGRAPHER_EMAIL, bearerToken, getSessionEmail } from './auth'
import { filePath, readHead, safeFilename, saveFile, sniffImageType, verifySignature } from './files'
import { features } from './features'
import { Context, resolvers, typeDefs } from './schema'
import * as store from './store'

// Content Security Policy for the web app: only our own scripts, styles and API.
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // React style={{}} attributes
  `img-src 'self' data: blob: ${new URL(PUBLIC_API_URL).origin}`,
  `connect-src 'self' ${new URL(PUBLIC_API_URL).origin}`,
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export async function createApp() {
  const app = express()
  app.set('trust proxy', TRUST_PROXY)
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Referrer-Policy', 'no-referrer')
    res.set('X-Frame-Options', 'DENY')
    if (isProd) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    next()
  })

  app.get('/healthz', (_req, res) => {
    try {
      store.db.prepare('SELECT 1').get()
      res.set('Cache-Control', 'no-store').json({ ok: true })
    } catch {
      res.status(503).json({ ok: false })
    }
  })

  const corsForApp = cors({ origin: APP_URL })
  const sessionEmail = (req: express.Request) => getSessionEmail(bearerToken(req.headers.authorization))

  // ---- GraphQL ---------------------------------------------------------------
  const apollo = new ApolloServer<Context>({
    typeDefs: [typeDefs, ...features.flatMap((f) => (f.typeDefs ? [f.typeDefs] : []))],
    resolvers: [resolvers, ...features.flatMap((f) => (f.resolvers ? [f.resolvers] : []))],
    introspection: !isProd,
    plugins: isProd ? [ApolloServerPluginLandingPageDisabled()] : [],
  })
  await apollo.start()

  app.use(
    '/graphql',
    corsForApp,
    express.json({ limit: '100kb' }),
    expressMiddleware(apollo, {
      context: async ({ req }) => {
        const token = bearerToken(req.headers.authorization)
        return { token, email: getSessionEmail(token), ip: req.ip || 'unknown' }
      },
    })
  )

  // ---- Uploads (photographer only) --------------------------------------------
  // POST /upload  multipart/form-data  fields: shootId (omit for portfolio), photos[] (files)
  const upload = multer({
    dest: TMP_DIR,
    limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 100, fields: 5 },
  })

  app.options('/upload', corsForApp)
  app.post(
    '/upload',
    corsForApp,
    // Check who is uploading before accepting any bytes.
    (req, res, next) => {
      if (sessionEmail(req) !== PHOTOGRAPHER_EMAIL) return void res.status(403).json({ error: 'Photographer only' })
      next()
    },
    upload.array('photos'),
    (req, res) => {
      const files = (req.files as Express.Multer.File[]) || []
      const cleanup = () => files.forEach((f) => fs.rm(f.path, { force: true }, () => {}))

      const shootId = typeof req.body?.shootId === 'string' && req.body.shootId ? req.body.shootId : null
      if (shootId && !store.findShoot(shootId)) {
        cleanup()
        return void res.status(404).json({ error: 'Shoot not found' })
      }
      if (files.length === 0) return void res.status(400).json({ error: 'No files received' })

      const added: string[] = []
      const rejected: { name: string; reason: string }[] = []
      for (const f of files) {
        const contentType = sniffImageType(readHead(f.path))
        if (!contentType) {
          rejected.push({ name: f.originalname, reason: 'Not a JPEG, PNG, WebP, GIF or AVIF image' })
          fs.rm(f.path, { force: true }, () => {})
          continue
        }
        const key = saveFile(f.path)
        const title = f.originalname.replace(/\.[^.]+$/, '').slice(0, 200) || 'Untitled'
        const photo = store.insertPhoto({
          shoot_id: shootId,
          title,
          file_key: key,
          content_type: contentType,
          size: f.size,
          original_name: f.originalname.slice(0, 255),
        })
        added.push(photo.id)
      }
      res.status(added.length ? 201 : 400).json({ added, rejected })
    }
  )

  // ---- Files ------------------------------------------------------------------
  // Portfolio photos are public. Shoot photos need a valid, unexpired signature, which the
  // API only hands out to the photographer or to clients the shoot is shared with.
  app.get('/files/:id', (req, res) => {
    const photo = store.findPhoto(req.params.id)
    const isPublic = photo?.shoot_id === null
    const q = req.query as Record<string, string | undefined>
    if (!photo || (!isPublic && !verifySignature(photo.id, q.exp, q.sig))) {
      return void res.status(404).send('Not found')
    }

    const maxAge = isPublic ? 86400 : Math.max(0, Math.floor((Number(q.exp) - Date.now()) / 1000))
    res.set('Cache-Control', `${isPublic ? 'public' : 'private'}, max-age=${maxAge}`)
    res.set('Content-Security-Policy', "default-src 'none'")
    res.set('Cross-Origin-Resource-Policy', 'cross-origin')
    res.type(photo.content_type)
    if (q.dl === '1') res.attachment(safeFilename(photo.original_name, photo.content_type))
    res.sendFile(filePath(photo.file_key), (err) => {
      if (err && !res.headersSent) res.status(404).send('Not found')
    })
  })

  // ---- Optional features (payment webhooks etc.) --------------------------------
  for (const f of features) f.routes?.(app)

  // ---- Web app (built client) ------------------------------------------------
  const indexHtml = path.join(CLIENT_DIST, 'index.html')
  if (fs.existsSync(indexHtml)) {
    app.use(
      express.static(CLIENT_DIST, {
        index: false,
        setHeaders: (res, file) => {
          // Vite puts a content hash in asset names, so they can be cached forever.
          if (file.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable')
        },
      })
    )
    // Any other GET is a client-side route (e.g. /shoots/123): send the app.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next()
      res.set('Cache-Control', 'no-cache')
      res.set('Content-Security-Policy', APP_CSP)
      res.sendFile(indexHtml)
    })
  } else if (isProd) {
    console.warn(`Client build not found at ${CLIENT_DIST}; serving the API only.`)
  }

  // Upload errors (too large, too many files) -> JSON instead of an HTML stack trace.
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `Each photo must be under ${MAX_UPLOAD_MB} MB` : err.message
      return void res.status(400).json({ error: msg })
    }
    console.error(err)
    res.status(500).json({ error: 'Something went wrong' })
  })

  return { app, apollo }
}
