import { z } from 'zod'

const schema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().min(1),
  // Public URL of the app, used to build the OAuth redirect URI.
  BASE_URL: z.string().url().default('http://localhost:5173'),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  INITIAL_ADMIN_EMAIL: z.string().email(),
  SESSION_DAYS: z.coerce.number().default(30),
  // Directory of the built web app to serve, if present.
  WEB_DIST: z.string().optional(),
})

export type Config = Omit<z.infer<typeof schema>, 'INITIAL_ADMIN_EMAIL'> & {
  INITIAL_ADMIN_EMAIL: string
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`)
  }
  return { ...parsed.data, INITIAL_ADMIN_EMAIL: parsed.data.INITIAL_ADMIN_EMAIL.toLowerCase() }
}
