import { z } from 'zod'

// Every setting is required and comes from .env (see .env.example).
const required = z.string().trim().min(1)
const port = z.coerce.number().int().min(1).max(65535)

const schema = z.object({
  BASE_URL: z.url(),
  SERVER_PORT: port,
  GOOGLE_CLIENT_ID: required,
  GOOGLE_CLIENT_SECRET: required,
  INITIAL_ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
  DB_HOST: required,
  DB_PORT: port,
  DB_USER: required,
  DB_PASSWORD: required,
  DB_NAME: required,
})

export type Config = z.infer<typeof schema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => {
      const key = String(i.path[0])
      return env[key]?.trim() ? `  ${key}: ${i.message}` : `  ${key}: missing`
    })
    throw new Error(`Invalid settings in .env:\n${problems.join('\n')}`)
  }
  return parsed.data
}
