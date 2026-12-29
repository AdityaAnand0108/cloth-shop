import { BetterAuthReactAdapter } from '@neondatabase/auth/react/adapters'

const authUrl = import.meta.env.VITE_NEON_AUTH_URL

if (!authUrl) {
  console.warn('VITE_NEON_AUTH_URL is not configured; Neon Auth is unavailable.')
}

const authAdapter = BetterAuthReactAdapter()(authUrl)

export const authClient = authAdapter.getBetterAuthInstance()

// Neon SDK 0.6.0-beta maps /token to its get-session cache. Bypass that cache
// so the API receives the signed JWT, not the opaque Better Auth session token.
export async function getAccessToken(): Promise<string | null> {
  const { data, error } = await authClient.$fetch<{ token: string }>('/token', {
    headers: { 'X-Force-Fetch': 'true' },
  })
  return error ? null : data?.token ?? null
}
