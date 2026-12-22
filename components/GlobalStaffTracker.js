'use client'

import { useEffect } from 'react'

/**
 * GlobalStaffTracker — the ONE place that sends a staff member's location.
 *
 * - Runs only for staff logins (cc_role = staff and cc_staff_id set).
 * - First asks the server (no GPS) whether the person is on duty. GPS is read and sent
 *   only while they are on duty; the server says when to send next (about 2 min at the
 *   café, 45 s when away, 10 min re-check while off duty).
 * - Phones pause web pages when the screen locks, so it also sends right away whenever
 *   the app comes back to the screen.
 * - If the login has expired, staff on the portal are sent to the login page.
 */
export default function GlobalStaffTracker() {
  useEffect(() => {
    if (typeof window === 'undefined' || !navigator.geolocation) return

    let timer = null
    let busy = false
    let stopped = false
    let onDuty = false
    let battery = null

    if ('getBattery' in navigator) {
      navigator.getBattery().then((b) => { battery = b }).catch(() => {})
    }

    const isStaff = () => {
      try {
        return localStorage.getItem('cc_role') === 'staff' && !!localStorage.getItem('cc_staff_id')
      } catch (e) {
        return false
      }
    }

    const schedule = (sec) => {
      clearTimeout(timer)
      if (!stopped) timer = setTimeout(tick, Math.max(15, sec || 60) * 1000)
    }

    const post = async (payload) => {
      const res = await fetch('/api/staff/location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload)
      })
      if (res.status === 401) {
        stopped = true
        try { localStorage.removeItem('cc_token') } catch (e) {}
        if (window.location.pathname.startsWith('/staff-portal')) {
          window.location.href = '/staff/login?expired=1'
        }
        return null
      }
      return res.ok ? res.json() : { nextSec: 120 }
    }

    const readGps = () =>
      new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve(pos),
          () =>
            navigator.geolocation.getCurrentPosition(
              (pos) => resolve(pos),
              () => resolve(null),
              { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 }
            ),
          { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 }
        )
      })

    async function tick() {
      if (busy || stopped || !isStaff() || !navigator.onLine) return schedule(120)
      busy = true
      try {
        if (!onDuty) {
          const probe = await post({ probe: true })
          if (!probe) return
          onDuty = !!probe.tracking
          if (!onDuty) return schedule(probe.nextSec || 600)
        }

        const pos = await readGps()
        if (!pos) return schedule(120)
        const res = await post({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
          heading: pos.coords.heading,
          altitude: pos.coords.altitude,
          batteryLevel: battery ? Math.round(battery.level * 100) : null,
          isCharging: battery ? battery.charging : false,
          trackingMode: document.visibilityState === 'visible' ? 'foreground' : 'background'
        })
        if (!res) return
        if (res.tracking === false) onDuty = false
        schedule(res.nextSec || 120)
      } catch (e) {
        schedule(120)
      } finally {
        busy = false
      }
    }

    const wake = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer)
        tick()
      }
    }
    // Login / consent screens fire this after a staff member signs in
    const activate = () => {
      stopped = false
      onDuty = false
      clearTimeout(timer)
      tick()
    }

    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    window.addEventListener('crown_tracking_activated', activate)
    tick()

    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('crown_tracking_activated', activate)
    }
  }, [])

  return null
}
