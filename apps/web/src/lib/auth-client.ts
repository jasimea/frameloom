import { organizationClient, twoFactorClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'

export const authClient = createAuthClient({
  plugins: [
    organizationClient(),
    twoFactorClient({
      // Password was right but the account has 2FA: finish signing in on the code page.
      onTwoFactorRedirect: () => {
        const redirect = new URLSearchParams(location.search).get('redirect')
        location.assign(`/two-factor${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`)
      },
    }),
  ],
})
