import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ command, mode }) => {
  if (command !== 'serve') return { plugins: [react()] }

  // The dev server forwards /api to the API server, on the port from the project's .env.
  const env = loadEnv(mode, fileURLToPath(new URL('..', import.meta.url)), '')
  if (!env.SERVER_PORT) throw new Error('SERVER_PORT is missing from .env')
  return {
    plugins: [react()],
    server: { proxy: { '/api': `http://localhost:${env.SERVER_PORT}` } },
  }
})
