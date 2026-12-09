import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const isServer = typeof window === 'undefined'

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY environment variables')
}

if (isServer && !serviceRoleKey && process.env.NODE_ENV === 'production') {
  console.error('[supabase] SUPABASE_SERVICE_ROLE_KEY is not set: server database access will be denied')
}

// In the browser, attach the login token to every database request.
// The database (sql/lockdown_require_login.sql) only answers the public key
// when this token belongs to a valid, unexpired session.
const fetchWithSession = (input, init = {}) => {
  if (!isServer) {
    const token = window.localStorage.getItem('cc_token')
    if (token) {
      const headers = new Headers(init.headers || {})
      headers.set('x-cc-token', token)
      init = { ...init, headers }
    }
  }
  return fetch(input, init)
}

const browserClient = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: fetchWithSession },
})

// Server code (API routes, server components) runs behind the login checks in
// middleware.js, so it uses the service role key. It never falls back to the
// public key any more.
const serverClient = isServer
  ? createClient(supabaseUrl, serviceRoleKey || 'missing-service-role-key', {
      auth: { persistSession: false },
    })
  : null

export const supabase = isServer ? serverClient : browserClient
export const supabaseAdmin = isServer ? serverClient : browserClient
