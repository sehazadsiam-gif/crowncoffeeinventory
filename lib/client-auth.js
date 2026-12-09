'use client'

/**
 * Log in as admin with the master PIN. The PIN is checked on the server
 * (ADMIN_MASTER_PIN); the browser only receives a session token.
 * Returns { ok: true } or { ok: false, error }.
 */
export async function adminPinLogin(pin) {
  try {
    const res = await fetch('/api/auth/admin-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: String(pin || '').trim() }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.token) {
      return { ok: false, error: data.error || 'Invalid PIN' }
    }
    localStorage.setItem('cc_token', data.token)
    localStorage.setItem('cc_role', 'admin')
    localStorage.setItem('isAdmin', 'true')
    return { ok: true, token: data.token }
  } catch {
    return { ok: false, error: 'Network error. Please try again.' }
  }
}
