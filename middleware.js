import { NextResponse } from 'next/server'

/**
 * Server-side access control.
 *
 * Every /api route needs a real, unexpired session from the database,
 * except the short PUBLIC list below. Admin-only areas also need an
 * admin / sub_admin / manager role read from the database (never from a cookie).
 *
 * Cookies like cc_role or isAdmin are NOT trusted: anyone can edit them.
 */

const COSTING_COOKIE = 'cc_costing_token'
const AUTH_COOKIE = 'cc_token'
const CHECKLIST_COOKIE = 'cc_checklist_token'
const ADMIN_ROLES = new Set(['admin', 'sub_admin', 'manager'])

// API routes anyone may call (login, guest-facing pages, devices with their own key check)
const PUBLIC_API = [
  '/api/auth/admin-login',
  '/api/auth/manager-login',
  '/api/auth/staff-login',
  '/api/auth/sub-admin-login',
  '/api/auth/staff-signup',
  '/api/auth/logout',
  '/api/auth/validate',
  '/api/auth/setup-admin', // GET only returns a message
  '/api/staff-login',
  '/api/costing/auth/login',
  '/api/attendance/checkin', // checks its own session / device key
  '/api/members/apply', // public membership form
  '/api/members/rfid/tap', // guest RFID screen
  '/api/rfid/route', // RFID reader
  '/api/checklist/verify-pin', // checks its own PIN
  '/api/practice/', // practice bazar is public by design (training data only)
]

// Public only for some methods (guests may submit feedback but not read it)
const PUBLIC_API_METHODS = {
  '/api/guest-feedbacks': ['POST'],
}

// API areas only admins / sub-admins / managers may use
const ADMIN_API_PREFIXES = [
  '/api/admin/',
  '/api/payroll/',
  '/api/payments/',
  '/api/service-charge/',
  '/api/members/',
  '/api/manager/',
  '/api/sales/',
  '/api/stock/',
  '/api/menu/',
  '/api/staff/set-credentials',
  '/api/staff/location-history',
  '/api/geofence/',
  '/api/attendance/delete',
  '/api/attendance/correct',
  '/api/attendance/correct-overnight',
  '/api/attendance/import',
  '/api/attendance/bulk-dayoff',
  '/api/attendance/export-csv',
  '/api/attendance/diagnostic',
  '/api/attendance/auto-close',
  '/api/attendance/auto-flag',
  '/api/ai-analysis',
]

function matches(path, entry) {
  return entry.endsWith('/') ? path.startsWith(entry) : path === entry || path.startsWith(entry + '/')
}

// ── Session lookup (short in-memory cache so not every request hits the DB) ──
const cache = new Map()
const CACHE_MS = 60 * 1000

async function lookupSession(table, token) {
  if (!token || token.length < 20) return null
  const key = table + ':' + token
  const hit = cache.get(key)
  if (hit && hit.until > Date.now()) return hit.value

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    console.error('[middleware] SUPABASE_SERVICE_ROLE_KEY is not set; denying access')
    return null
  }

  let value = null
  try {
    const q = new URLSearchParams({
      select: 'role',
      token: 'eq.' + token,
      expires_at: 'gt.' + new Date().toISOString(),
      limit: '1',
    })
    const res = await fetch(`${url}/rest/v1/${table}?${q}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      cache: 'no-store',
    })
    if (res.ok) {
      const rows = await res.json()
      value = rows[0] || null
    }
  } catch (e) {
    console.error('[middleware] session lookup failed:', e.message)
    return null // don't cache network failures
  }

  if (cache.size > 2000) cache.clear()
  cache.set(key, { value, until: Date.now() + CACHE_MS })
  return value
}

function getToken(request) {
  const auth = request.headers.get('authorization') || ''
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null
  return bearer || request.cookies.get(AUTH_COOKIE)?.value || null
}

async function getSession(request, { allowCosting = false } = {}) {
  const main = await lookupSession('sessions', getToken(request))
  if (main) return { role: main.role, kind: 'main' }
  // Bearer header may carry an old token while the cookie has a fresh one
  const cookieToken = request.cookies.get(AUTH_COOKIE)?.value
  if (cookieToken && cookieToken !== getToken(request)) {
    const fromCookie = await lookupSession('sessions', cookieToken)
    if (fromCookie) return { role: fromCookie.role, kind: 'main' }
  }
  if (allowCosting) {
    const costing = await lookupSession('costing_sessions', request.cookies.get(COSTING_COOKIE)?.value)
    if (costing) return { role: costing.role, kind: 'costing' }
  }
  return null
}

function deny(status, error) {
  return NextResponse.json({ error }, { status })
}

export async function middleware(request) {
  const path = request.nextUrl.pathname

  // ── 1. API protection ───────────────────────────────────────
  if (path.startsWith('/api/')) {
    if (request.method === 'OPTIONS') return NextResponse.next()
    if (PUBLIC_API.some((p) => matches(path, p))) return NextResponse.next()
    const methods = PUBLIC_API_METHODS[path]
    if (methods && methods.includes(request.method)) return NextResponse.next()

    // Equipment checklist: a normal login or the checklist-only PIN session
    if (path.startsWith('/api/checklist/')) {
      const s = (await getSession(request)) ||
        (await lookupSession('sessions', request.cookies.get(CHECKLIST_COOKIE)?.value))
      return s ? NextResponse.next() : deny(401, 'Unauthorized')
    }

    // Costing module: its own routes check chef/admin roles; here we only require a login
    if (path.startsWith('/api/costing/')) {
      const s = await getSession(request, { allowCosting: true })
      return s ? NextResponse.next() : deny(401, 'Unauthorized')
    }

    const session = await getSession(request)
    if (!session) return deny(401, 'Unauthorized')
    // Checklist-only sessions (from the manager PIN) may not use anything else
    if (session.role === 'checklist') return deny(403, 'Forbidden')

    if (ADMIN_API_PREFIXES.some((p) => matches(path, p)) && !ADMIN_ROLES.has(session.role)) {
      return deny(403, 'Forbidden')
    }
    return NextResponse.next()
  }

  // ── 2. Admin pages ──────────────────────────────────────────
  if (path.startsWith('/admin')) {
    const isLoginRoute = path === '/admin/login' || path.startsWith('/admin/login/')
    const isViewRoute = path === '/admin/menu-engineering/view'
    if (!isLoginRoute && !isViewRoute) {
      const session = await getSession(request, { allowCosting: true })
      const ok = session && (session.kind === 'costing' || ADMIN_ROLES.has(session.role))
      if (!ok) {
        const loginUrl = new URL('/admin/login', request.url)
        loginUrl.searchParams.set('redirect', path)
        return NextResponse.redirect(loginUrl)
      }
    }
  }

  // ── 3. Costing module pages ─────────────────────────────────
  if (path.startsWith('/menu-costings') && !path.startsWith('/menu-costings/login') && !path.startsWith('/menu-costings/view')) {
    const session = await getSession(request, { allowCosting: true })
    if (!session) {
      return NextResponse.redirect(new URL('/menu-costings/login', request.url))
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/api/:path*', '/admin/:path*', '/menu-costings/:path*'],
}
