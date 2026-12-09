import { NextResponse } from 'next/server'
import { verifyMasterPin, createSession } from '../../../../lib/auth'
import { checkRateLimit, getClientIp } from '../../../../lib/rate-limiter'

export const dynamic = 'force-dynamic'

const CHECKLIST_COOKIE = 'cc_checklist_token'

function verifyManagerPin(pin) {
  const managerPin = process.env.CHECKLIST_MANAGER_PIN
  if (!managerPin || String(managerPin).trim().length < 4) return false
  return String(pin).trim() === String(managerPin).trim()
}

/**
 * POST /api/checklist/verify-pin
 * Body: { pin, type?: "access" | "action" }
 *  - access: manager PIN (CHECKLIST_MANAGER_PIN) or master PIN. On success a
 *    short checklist-only session is set as an httpOnly cookie.
 *  - action: master PIN (ADMIN_MASTER_PIN), needed for edit/delete.
 * PINs live only in server environment variables.
 */
export async function POST(request) {
  const rateLimit = checkRateLimit(getClientIp(request), 10, 15 * 60 * 1000)
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: rateLimit.error }, { status: 429 })
  }

  try {
    const { pin, type } = await request.json()
    if (!pin) {
      return NextResponse.json({ error: 'PIN is required' }, { status: 400 })
    }
    const cleanPin = String(pin).trim()

    if (type === 'action') {
      if (verifyMasterPin(cleanPin)) {
        rateLimit.reset()
        return NextResponse.json({ success: true, message: 'Action PIN verified' })
      }
      rateLimit.recordFailure()
      return NextResponse.json({ error: 'Invalid Edit/Delete Security PIN' }, { status: 401 })
    }

    if (verifyManagerPin(cleanPin) || verifyMasterPin(cleanPin)) {
      rateLimit.reset()
      const token = await createSession(null, 'checklist')
      const response = NextResponse.json({ success: true, message: 'Manager PIN verified' })
      response.cookies.set(CHECKLIST_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/api/checklist',
        maxAge: 12 * 60 * 60,
      })
      return response
    }

    rateLimit.recordFailure()
    return NextResponse.json({ error: 'Invalid Manager PIN' }, { status: 401 })
  } catch (err) {
    return NextResponse.json({ error: 'PIN check failed' }, { status: 500 })
  }
}
