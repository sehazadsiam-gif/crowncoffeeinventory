import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * POST /api/staff/location/batch
 * Retired: phones now send one live location at a time to /api/staff/location
 * (stored only while on duty). Old app versions may still call this; accept and drop.
 */
export async function POST() {
  return NextResponse.json({ success: true, insertedCount: 0, retired: true })
}
