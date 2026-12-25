import { BetterAuthReactAdapter } from '@neondatabase/auth/react/adapters'

const authUrl = import.meta.env.VITE_NEON_AUTH_URL

if (!authUrl) {
  console.warn('VITE_NEON_AUTH_URL is not configured; Neon Auth is unavailable.')
}

const authAdapter = BetterAuthReactAdapter()(authUrl)

// The client provides signed access tokens for the protected Spring API.
export const authClient = authAdapter.getBetterAuthInstance()
export const getAccessToken = () => authAdapter.getJWTToken(false)
