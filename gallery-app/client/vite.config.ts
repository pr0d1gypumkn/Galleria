import { defineConfig } from 'vite'

const api = process.env.API_PROXY_TARGET || 'http://localhost:4000'

export default defineConfig({
  server: {
    port: 5173,
    // Forward API calls to the local server so the app can use same-origin URLs everywhere.
    proxy: { '/graphql': api, '/upload': api, '/files': api, '/healthz': api },
  },
  build: { sourcemap: false },
})
