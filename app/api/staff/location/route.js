import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../../lib/supabase'
import { getDistanceMeters } from '../../../../lib/geofence-utils'
import { getSessionInfo, isAdminRole, getDutyState, getZones, locateInZones, buildBoard } from '../../../../lib/tracking'

export const dynamic = 'force-dynamic'

/**
 * POST /api/staff/location  (staff phones)
 * Body: { latitude, longitude, accuracy, speed, heading, altitude, batteryLevel, isCharging, trackingMode }
 * The staff id comes from the login session. Locations are stored only while the person is on duty.
 * Response tells the phone when to send next ({ tracking, nextSec }).
 */
export async function POST(request) {
  try {
    const { session, staffId } = await getSessionInfo(request)
    if (!session) return NextResponse.json({ error: 'Session expired. Please log in again.', relogin: true }, { status: 401 })
    if (!staffId) return NextResponse.json({ success: true, tracking: false, reason: 'not_staff', nextSec: 3600 })

    const duty = await getDutyState(staffId)
    if (!duty.onDuty) {
      return NextResponse.json({ success: true, tracking: false, reason: duty.reason, nextSec: 600 })
    }

    const body = await request.json().catch(() => ({}))
    // Phones first ask without coordinates; GPS is only read once the person is on duty
    if (body.probe) return NextResponse.json({ success: true, tracking: true, nextSec: 0 })
    const lat = parseFloat(body.latitude)
    const lon = parseFloat(body.longitude)
    if (isNaN(lat) || isNaN(lon)) return NextResponse.json({ error: 'Invalid coordinates' }, { status: 400 })
    const num = (v) => (v === null || v === undefined || v === '' || isNaN(parseFloat(v)) ? null : parseFloat(v))
    const accuracy = num(body.accuracy)
    const battery = num(body.batteryLevel) === null ? null : Math.round(num(body.batteryLevel))

    // Very rough fixes (cell-tower guesses) are not worth storing
    if (accuracy !== null && accuracy > 250) {
      return NextResponse.json({ success: true, tracking: true, stored: false, reason: 'low_accuracy', nextSec: 60 })
    }

    const zones = await getZones()
    const where = locateInZones(lat, lon, accuracy, zones)
    const nowIso = new Date().toISOString()

    const { data: prev } = await supabaseAdmin
      .from('staff_locations')
      .select('is_inside_geofence')
      .eq('staff_id', staffId)
      .maybeSingle()

    if (where.zone?.id && prev && prev.is_inside_geofence !== where.inside) {
      await supabaseAdmin.from('geofence_events').insert({
        staff_id: staffId,
        zone_id: where.zone.id,
        event_type: where.inside ? 'enter' : 'exit'
      })
    }

    const { error: upsertErr } = await supabaseAdmin.from('staff_locations').upsert(
      {
        staff_id: staffId,
        latitude: lat,
        longitude: lon,
        accuracy,
        speed: num(body.speed),
        heading: num(body.heading),
        altitude: num(body.altitude),
        battery_level: battery,
        is_charging: !!body.isCharging,
        tracking_mode: String(body.trackingMode || 'foreground').slice(0, 30),
        is_inside_geofence: where.inside,
        last_updated: nowIso
      },
      { onConflict: 'staff_id' }
    )
    if (upsertErr) {
      console.error('[POST /api/staff/location] upsert:', upsertErr.message)
      return NextResponse.json({ error: upsertErr.message }, { status: 500 })
    }

    // Trail: keep a point only if 2+ minutes passed, or they moved 25 m+ (at least 20 s apart)
    const { data: last } = await supabaseAdmin
      .from('staff_location_logs')
      .select('latitude, longitude, recorded_at')
      .eq('staff_id', staffId)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const ageSec = last ? (Date.now() - new Date(last.recorded_at).getTime()) / 1000 : Infinity
    const moved = last ? getDistanceMeters(lat, lon, last.latitude, last.longitude) : Infinity
    if (ageSec >= 120 || (ageSec >= 20 && moved >= 25)) {
      await supabaseAdmin.from('staff_location_logs').insert({
        staff_id: staffId,
        latitude: lat,
        longitude: lon,
        accuracy,
        speed: num(body.speed),
        battery_level: battery,
        recorded_at: nowIso
      })
    }

    return NextResponse.json({
      success: true,
      tracking: true,
      stored: true,
      isInsideGeofence: where.inside,
      distance: where.distance === null ? null : Math.round(where.distance),
      zoneName: where.zone?.name || null,
      nextSec: where.inside ? 120 : 45
    })
  } catch (err) {
    console.error('[POST /api/staff/location]', err)
    return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 })
  }
}

/**
 * GET /api/staff/location  (admins only)
 * Returns the "who is where" board plus map-ready locations and zones.
 */
export async function GET(request) {
  try {
    const { session } = await getSessionInfo(request)
    if (!session || !isAdminRole(session.role)) {
      return NextResponse.json({ success: false, error: 'Admin access required' }, { status: 403 })
    }

    const { today, rows, zones } = await buildBoard()

    const locations = rows
      .filter((r) => r.gps)
      .map((r) => ({
        staff_id: r.id,
        latitude: r.gps.latitude,
        longitude: r.gps.longitude,
        accuracy: r.gps.accuracy,
        speed: 0,
        heading: null,
        battery_level: r.gps.battery,
        is_charging: r.gps.charging,
        is_inside_geofence: r.gps.inside,
        last_updated: r.gps.lastUpdated,
        staff: { id: r.id, name: r.name, designation: r.designation, photo_url: r.photo_url, emergency_phone: r.phone }
      }))

    return NextResponse.json({ success: true, today, board: rows, locations, zones })
  } catch (err) {
    console.error('[GET /api/staff/location]', err)
    return NextResponse.json({ success: false, error: err.message || 'Server error', board: [], locations: [], zones: [] }, { status: 500 })
  }
}
