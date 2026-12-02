import { createAuthClient } from 'better-auth/react'
import { oneTimeTokenClient } from 'better-auth/client/plugins'
import { oauthProviderClient } from '@better-auth/oauth-provider/client'

/** Same-origin better-auth client — cookies do the rest. The one-time token
 *  plugin carries a sign-in from the system browser into the desktop shell
 *  (src/lib/desktopAuth.ts). The OAuth provider plugin sends the sign-in page's
 *  own query along with a sign-in when it is an agent's interrupted authorize
 *  request (signed by the server), so the server answers with where that
 *  request goes next. SSO needs no plugin: better-auth 1.7 signs a generic
 *  OAuth provider in through `signIn.social`, like Google. */
export const authClient = createAuthClient({
  plugins: [oneTimeTokenClient(), oauthProviderClient()],
})
