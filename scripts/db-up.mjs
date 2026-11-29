// Starts a local Postgres in Docker for development, using the DB_* settings in .env.
import { execFileSync } from 'node:child_process'

process.loadEnvFile('.env')
const { DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env
const missing = ['DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'].filter((k) => !process.env[k])
if (missing.length) {
  console.error(`Missing from .env: ${missing.join(', ')}`)
  process.exit(1)
}
const name = 'doggie-db'
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()

if (docker('ps', '-aq', '--filter', `name=^${name}$`)) {
  docker('start', name)
  console.log(`Started existing container ${name}.`)
} else {
  docker(
    'run', '-d', '--name', name,
    '-e', `POSTGRES_USER=${DB_USER}`,
    '-e', `POSTGRES_PASSWORD=${DB_PASSWORD}`,
    '-e', `POSTGRES_DB=${DB_NAME}`,
    '-p', `${DB_PORT}:5432`,
    '-v', `${name}-data:/var/lib/postgresql/data`,
    'postgres:17-alpine',
  )
  console.log(`Created container ${name}, listening on localhost:${DB_PORT}.`)
}
