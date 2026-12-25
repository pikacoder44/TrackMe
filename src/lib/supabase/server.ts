import { createServerClient } from '@supabase/ssr'
import { cookies, headers } from 'next/headers'

/** `accessToken` acts as that token instead of the request's own header (lib/extension-token.ts). */
export async function createClient(accessToken?: string) {
  const cookieStore = await cookies()
  const headerStore = await headers()
  const authHeader = accessToken ? `Bearer ${accessToken}` : headerStore.get('authorization')

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: authHeader ? { headers: { Authorization: authHeader } } : undefined,
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, {
                ...options,
                maxAge: 30 * 24 * 60 * 60, // 30-day expiration policy
                path: '/',
              })
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing user sessions.
          }
        },
      },
    }
  )
}
