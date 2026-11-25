// Load server/.env (if present) before any other module reads process.env.
try {
  process.loadEnvFile()
} catch {
  // no .env file: fall back to the real environment
}
