import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabase'
import { verifyAdminRequest } from '../../../lib/auth'

export const dynamic = 'force-dynamic'

const LITE_COLUMNS = 'id,name,designation,contract_type,base_salary,per_day_rate,per_hour_rate,join_date,emergency_contact,emergency_phone,notes,is_active,created_at,serial,employee_id,shift_start,weekly_off,grace_minutes,is_rostered,department,rfid_code,nid,blood_group,shift_hours,overtime_hours_month,overtime_pay_month,hourly_rate'

export async function GET(request) {
  try {
    const auth = await verifyAdminRequest(request)
    if (!auth.authenticated) {
      return NextResponse.json({ error: auth.error }, { status: auth.status || 401 })
    }

    // ?lite=1 → everything except the photo. Photos are stored as large base64 text
    // (about 8 MB for all staff), so lists load them one by one from /api/staff/[id]/photo instead.
    const lite = new URL(request.url).searchParams.get('lite') === '1'
    const { data, error } = await supabaseAdmin
      .from('staff')
      .select(lite ? LITE_COLUMNS : '*')
      .order('serial', { ascending: true })
      .order('name', { ascending: true })

    if (!error && lite && data?.length) {
      const { data: withPhoto } = await supabaseAdmin
        .from('staff')
        .select('id')
        .not('photo_url', 'is', null)
        .neq('photo_url', '')
      const has = new Set((withPhoto || []).map((r) => r.id))
      for (const row of data) row.photo_url = has.has(row.id) ? `/api/staff/${row.id}/photo` : null
    }

    if (error) {
      console.error('API /api/staff error:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ data: data || [] }, { status: 200 })
  } catch (err) {
    console.error('API /api/staff server exception:', err)
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 })
  }
}
