/**
 * lib/tracking.js
 * Shared server helpers for the staff location tracker.
 *
 * Design:
 *  - The phone sends its location only while the person is on duty
 *    (checked in by RFID, or inside their rostered shift window).
 *  - The staff id always comes from the login session, never from the request body.
 *  - "At café" allows for GPS error: distance <= zone radius + min(accuracy, 40 m).
 *  - The admin board joins today's roster + RFID attendance + last GPS fix.
 */
import { supabaseAdmin } from './supabase.js'
import { getDistanceMeters } from './geofence-utils.js'

export const FRESH_MS = 15 * 60 * 1000 // a GPS fix older than this is "stale"
export const GRACE_MIN = 15
const SHIFT_HOURS = 10
const DEFAULT_ZONE = { id: null, name: 'Crown Coffee', latitude: 23.87, longitude: 90.3842, radius_m: 40 }

export function dhakaToday(d = new Date()) {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' })
}

export function dhakaMinutes(d = new Date()) {
  const [h, m] = d
    .toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour12: false, hour: '2-digit', minute: '2-digit' })
    .split(':')
    .map(Number)
  return (h % 24) * 60 + m
}

function timeToMin(t) {
  if (!t) return null
  const [h, m] = String(t).split(':').map(Number)
  return isNaN(h) ? null : h * 60 + (m || 0)
}

function getToken(request) {
  const auth = request.headers.get('authorization') || ''
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim()
  return request.cookies.get('cc_token')?.value || null
}

/**
 * Returns { session, staffId } for the logged-in user.
 * staffId is set only for staff logins (sessions.user_id -> staff_accounts.id -> staff_id).
 * Staff sessions are renewed for 30 days whenever they have fewer than 7 days left.
 */
export async function getSessionInfo(request) {
  const token = getToken(request)
  if (!token) return { session: null, staffId: null }
  const { data: session } = await supabaseAdmin
    .from('sessions')
    .select('id, user_id, role, expires_at')
    .eq('token', token)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()
  if (!session) return { session: null, staffId: null }

  let staffId = null
  if (session.role === 'staff' && session.user_id) {
    const { data: acc } = await supabaseAdmin
      .from('staff_accounts')
      .select('staff_id')
      .eq('id', session.user_id)
      .maybeSingle()
    staffId = acc?.staff_id || null

    const msLeft = new Date(session.expires_at).getTime() - Date.now()
    if (msLeft < 7 * 24 * 3600 * 1000) {
      await supabaseAdmin
        .from('sessions')
        .update({ expires_at: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString() })
        .eq('id', session.id)
    }
  }
  return { session, staffId }
}

export function isAdminRole(role) {
  return role === 'admin' || role === 'sub_admin' || role === 'manager'
}

export async function getZones() {
  const { data } = await supabaseAdmin.from('geofence_zones').select('*').eq('is_active', true)
  return data && data.length ? data : [DEFAULT_ZONE]
}

/** Nearest zone, distance to it, and whether the fix counts as inside (with GPS error allowance). */
export function locateInZones(lat, lon, accuracy, zones) {
  let best = null
  for (const z of zones) {
    const d = getDistanceMeters(lat, lon, z.latitude, z.longitude)
    if (!best || d < best.distance) best = { zone: z, distance: d }
  }
  if (!best) return { zone: null, distance: null, inside: false }
  const slack = Math.min(Number(accuracy) || 0, 40)
  return { ...best, inside: best.distance <= (best.zone.radius_m || 40) + slack }
}

/**
 * Is this staff member on duty right now?
 * On duty = checked in today and not checked out, OR inside the rostered shift window
 * (30 min before start until 30 min after the 10-hour shift ends). Off/leave days are never on duty.
 */
export async function getDutyState(staffId, now = new Date()) {
  const today = dhakaToday(now)
  const nowMin = dhakaMinutes(now)
  const [{ data: att }, { data: ros }] = await Promise.all([
    supabaseAdmin.from('attendance_log').select('check_in_at, check_out_at').eq('staff_id', staffId).eq('date', today).maybeSingle(),
    supabaseAdmin.from('duty_roster').select('shift_start, is_off, is_leave').eq('staff_id', staffId).eq('day_date', today).maybeSingle()
  ])
  if (att?.check_in_at && !att?.check_out_at) return { onDuty: true, reason: 'checked_in' }
  if (att?.check_out_at) return { onDuty: false, reason: 'checked_out' }
  if (ros && (ros.is_off || ros.is_leave)) return { onDuty: false, reason: 'day_off' }
  const start = timeToMin(ros?.shift_start)
  if (start !== null && nowMin >= start - 30 && nowMin <= start + SHIFT_HOURS * 60 + 30) {
    return { onDuty: true, reason: 'rostered' }
  }
  return { onDuty: false, reason: ros ? 'outside_shift' : 'no_roster' }
}

function fmtShift(t) {
  const m = timeToMin(t)
  if (m === null) return null
  const h = Math.floor(m / 60)
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/**
 * One row per active staff member with today's plan, attendance and GPS, plus a single status:
 *  away      – checked in, but a fresh GPS fix puts them outside the café   (alert)
 *  late      – shift started more than 15 min ago, no check-in yet           (alert)
 *  on_break  – checked in and on break
 *  on_duty   – checked in (GPS inside, or no fresh GPS)
 *  upcoming  – shift later today
 *  done      – checked out
 *  off       – day off / leave
 *  no_roster – no roster entry and no check-in today
 */
export async function buildBoard(now = new Date()) {
  const today = dhakaToday(now)
  const nowMin = dhakaMinutes(now)
  const [staffRes, rosRes, attRes, locRes, zones] = await Promise.all([
    supabaseAdmin.from('staff').select('id, name, designation, department, photo_url, emergency_phone').eq('is_active', true).order('name'),
    supabaseAdmin.from('duty_roster').select('staff_id, shift_start, is_off, is_leave').eq('day_date', today),
    supabaseAdmin.from('attendance_log').select('staff_id, check_in_at, check_out_at, break_start_at, break_end_at, minutes_late, status').eq('date', today),
    supabaseAdmin.from('staff_locations').select('staff_id, latitude, longitude, accuracy, speed, heading, battery_level, is_charging, last_updated'),
    getZones()
  ])
  const ros = new Map((rosRes.data || []).map((r) => [r.staff_id, r]))
  const att = new Map((attRes.data || []).map((a) => [a.staff_id, a]))
  const loc = new Map((locRes.data || []).map((l) => [l.staff_id, l]))

  const rows = (staffRes.data || []).map((s) => {
    const r = ros.get(s.id)
    const a = att.get(s.id)
    const l = loc.get(s.id)
    const start = r && !r.is_off && !r.is_leave ? timeToMin(r.shift_start) : null

    let gps = null
    if (l) {
      const ageMs = now.getTime() - new Date(l.last_updated).getTime()
      const where = locateInZones(l.latitude, l.longitude, l.accuracy, zones)
      gps = {
        latitude: l.latitude,
        longitude: l.longitude,
        accuracy: l.accuracy,
        battery: l.battery_level,
        charging: l.is_charging,
        lastUpdated: l.last_updated,
        fresh: ageMs <= FRESH_MS,
        inside: where.inside,
        distance: where.distance === null ? null : Math.round(where.distance)
      }
    }

    let status
    if (a?.check_out_at) status = 'done'
    else if (a?.check_in_at) {
      if (a.break_start_at && !a.break_end_at) status = 'on_break'
      else if (gps?.fresh && !gps.inside) status = 'away'
      else status = 'on_duty'
    } else if (r && (r.is_off || r.is_leave)) status = 'off'
    else if (start !== null) status = nowMin > start + GRACE_MIN ? 'late' : 'upcoming'
    else status = 'no_roster'

    return {
      id: s.id,
      name: s.name,
      designation: s.designation,
      department: s.department,
      photo_url: s.photo_url,
      phone: s.emergency_phone,
      shift: r ? (r.is_leave ? 'Leave' : r.is_off ? 'Off' : fmtShift(r.shift_start)) : null,
      lateBy: status === 'late' ? nowMin - start : null,
      checkIn: a?.check_in_at || null,
      checkOut: a?.check_out_at || null,
      minutesLate: a?.minutes_late || 0,
      status,
      gps
    }
  })

  const order = { away: 0, late: 1, on_duty: 2, on_break: 3, upcoming: 4, done: 5, no_roster: 6, off: 7 }
  rows.sort((x, y) => order[x.status] - order[y.status] || x.name.localeCompare(y.name))
  return { today, rows, zones }
}
