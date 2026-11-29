import { HOST, PORT, PUBLIC_API_URL, TMP_DIR } from './config' // must stay first
import fs from 'fs'
import path from 'path'
import { createApp } from './app'
import { PHOTOGRAPHER_EMAIL } from './auth'
import { features } from './features'
import { mailMode } from './mailer'
import * as store from './store'

async function main() {
  // Leftovers from uploads interrupted by a crash or restart.
  for (const f of fs.readdirSync(TMP_DIR)) fs.rmSync(path.join(TMP_DIR, f), { force: true, recursive: true })

  const { app, apollo } = await createApp()

  const listening = () => {
    console.log(`🚀 Server ready at ${PUBLIC_API_URL}/graphql (listening on ${HOST ?? '*'}:${PORT})`)
    console.log(`   Photographer account: ${PHOTOGRAPHER_EMAIL}`)
    console.log(`   Features: ${features.map((f) => f.describe?.() ?? f.name).join(', ') || 'none'}`)
    if (mailMode === 'console') console.log('   SMTP not configured: sign-in codes will be printed here.')
  }
  const server = HOST ? app.listen(PORT, HOST, listening) : app.listen(PORT, listening)

  // Finish in-flight requests, then close the database cleanly (systemd sends SIGTERM on stop/restart).
  let stopping = false
  const shutdown = (signal: string) => {
    if (stopping) return
    stopping = true
    console.log(`${signal} received, shutting down…`)
    const force = setTimeout(() => process.exit(1), 10_000)
    force.unref()
    server.close(async () => {
      await apollo.stop().catch(() => {})
      store.db.close()
      process.exit(0)
    })
    server.closeIdleConnections()
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
