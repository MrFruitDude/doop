import { bootstrapEnv } from './lib/bootstrapEnv.ts'

/* The first import of server/index.ts: fills process.env from the server's own data/instance.env (its secrets, and
   what its launch code was answered with) before server/env.ts parses it. A top-level await, so nothing after this
   import is evaluated until the claim is answered. */
try {
  const { made, claimed, loaded } = await bootstrapEnv()
  if (made.length) console.log(`⟡ made this server's own ${made.join(' and ')}, kept in data/instance.env`)
  if (claimed) console.log('⟡ launch code claimed: this server is configured')
  else if (loaded) console.log(`⟡ read ${loaded} setting(s) from data/instance.env`)
} catch (error) {
  console.error(`✗ could not prepare this server's settings: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
