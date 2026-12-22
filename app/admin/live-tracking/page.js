'use client'

import { useEffect, useMemo, useState, useCallback } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { ArrowLeft, RefreshCw, MapPin, Phone, Route, Settings, X, Battery, Crosshair } from 'lucide-react'

const LiveTrackingMap = dynamic(() => import('../../../components/LiveTrackingMap'), {
  ssr: false,
  loading: () => <div className="map-loading">Loading map…</div>
})

const STATUS = {
  away: { label: 'Away from café', color: '#B91C1C', bg: '#FEF2F2', alert: true },
  late: { label: 'Late, not checked in', color: '#C2410C', bg: '#FFF7ED', alert: true },
  on_duty: { label: 'At work', color: '#047857', bg: '#ECFDF5' },
  on_break: { label: 'On break', color: '#B45309', bg: '#FFFBEB' },
  upcoming: { label: 'Shift later', color: '#475569', bg: '#F1F5F9' },
  done: { label: 'Checked out', color: '#475569', bg: '#F1F5F9' },
  no_roster: { label: 'No roster today', color: '#64748B', bg: '#F8FAFC' },
  off: { label: 'Off today', color: '#64748B', bg: '#F8FAFC' }
}

function ago(iso) {
  if (!iso) return ''
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.floor(h / 24)} d ago`
}

function clock(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dhaka' })
}

function distanceText(m) {
  if (m === null || m === undefined) return ''
  return m < 1000 ? `${m} m away` : `${(m / 1000).toFixed(1)} km away`
}

function gpsLine(gps) {
  if (!gps) return { text: 'No location shared yet', tone: 'muted' }
  if (!gps.fresh) return { text: `Last location ${ago(gps.lastUpdated)}`, tone: 'muted' }
  if (gps.inside) return { text: `At café · ${ago(gps.lastUpdated)}`, tone: 'good' }
  return { text: `${distanceText(gps.distance)} · ${ago(gps.lastUpdated)}`, tone: 'bad' }
}

export default function LiveTrackingPage() {
  const [data, setData] = useState({ board: [], locations: [], zones: [], today: '' })
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [filter, setFilter] = useState('working')
  const [selectedId, setSelectedId] = useState(null)
  const [route, setRoute] = useState({ points: [], staff: null })
  const [showZone, setShowZone] = useState(false)
  const [zoneForm, setZoneForm] = useState(null)
  const [savingZone, setSavingZone] = useState(false)
  const [, setTick] = useState(0)

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true)
    try {
      const res = await fetch('/api/staff/location', { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not load')
      setData(json)
      setError(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    load()
    const poll = setInterval(load, 30000)
    const clockTimer = setInterval(() => setTick((t) => t + 1), 30000)
    const onVis = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(poll)
      clearInterval(clockTimer)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [load])

  const counts = useMemo(() => {
    const c = { working: 0, away: 0, late: 0, upcoming: 0, done: 0, off: 0, all: data.board.length }
    for (const r of data.board) {
      if (r.status === 'on_duty' || r.status === 'on_break' || r.status === 'away') c.working++
      if (r.status === 'away') c.away++
      if (r.status === 'late') c.late++
      if (r.status === 'upcoming') c.upcoming++
      if (r.status === 'done') c.done++
      if (r.status === 'off' || r.status === 'no_roster') c.off++
    }
    return c
  }, [data.board])

  const rows = useMemo(() => {
    return data.board.filter((r) => {
      if (filter === 'all') return true
      if (filter === 'working') return ['away', 'late', 'on_duty', 'on_break'].includes(r.status)
      if (filter === 'later') return ['upcoming', 'done'].includes(r.status)
      if (filter === 'off') return ['off', 'no_roster'].includes(r.status)
      return true
    })
  }, [data.board, filter])

  const alerts = data.board.filter((r) => STATUS[r.status]?.alert)

  async function showTrail(r) {
    try {
      const res = await fetch(`/api/staff/location-history?staffId=${r.id}&date=${data.today}`)
      const json = await res.json()
      const points = json.points || []
      if (points.length < 2) {
        alert(`${r.name}: not enough location points today to draw a trail.`)
        return
      }
      setRoute({ points, staff: { id: r.id, name: r.name } })
      setSelectedId(r.id)
    } catch (e) {
      alert(e.message)
    }
  }

  function openZone() {
    const z = data.zones[0] || {}
    setZoneForm({ id: z.id, name: z.name || 'Crown Coffee', latitude: z.latitude || '', longitude: z.longitude || '', radius_m: z.radius_m || 40 })
    setShowZone(true)
  }

  function useMyLocation() {
    if (!navigator.geolocation) return alert('This device cannot share its location.')
    navigator.geolocation.getCurrentPosition(
      (p) => setZoneForm((f) => ({ ...f, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) })),
      (e) => alert(e.message),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    )
  }

  async function saveZone(e) {
    e.preventDefault()
    setSavingZone(true)
    try {
      const res = await fetch('/api/geofence/zones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(zoneForm)
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Could not save')
      setShowZone(false)
      load()
    } catch (err) {
      alert(err.message)
    } finally {
      setSavingZone(false)
    }
  }

  const tabs = [
    { id: 'working', label: `Working now (${counts.working + counts.late})` },
    { id: 'later', label: `Later / done (${counts.upcoming + counts.done})` },
    { id: 'off', label: `Off (${counts.off})` },
    { id: 'all', label: `All (${counts.all})` }
  ]

  return (
    <div className="lt">
      <header className="lt-head">
        <Link href="/admin/dashboard" className="icon-btn" aria-label="Back"><ArrowLeft size={18} /></Link>
        <div className="lt-title">
          <h1>Staff location</h1>
          <p>Today’s roster + RFID check-in + phone GPS · updates every 30 s</p>
        </div>
        <button className="icon-btn" onClick={openZone} aria-label="Café area settings"><Settings size={18} /></button>
        <button className="icon-btn primary" onClick={() => load(true)} aria-label="Refresh">
          <RefreshCw size={18} className={refreshing ? 'spin' : ''} />
        </button>
      </header>

      <div className="lt-body">
        <section className="lt-list">
          <div className="stats">
            <Stat n={counts.working} label="At work" color="#047857" />
            <Stat n={counts.away} label="Away" color="#B91C1C" />
            <Stat n={counts.late} label="Late" color="#C2410C" />
            <Stat n={counts.upcoming} label="Coming later" color="#475569" />
          </div>

          {error && <div className="banner bad">Could not load: {error}</div>}

          {alerts.length > 0 && (
            <div className="banner bad">
              <strong>Needs attention:</strong>{' '}
              {alerts.map((a) => `${a.name} (${a.status === 'away' ? distanceText(a.gps?.distance) : `${a.lateBy} min late`})`).join(', ')}
            </div>
          )}

          <div className="tabs">
            {tabs.map((t) => (
              <button key={t.id} className={filter === t.id ? 'on' : ''} onClick={() => setFilter(t.id)}>{t.label}</button>
            ))}
          </div>

          {loading ? (
            <div className="empty">Loading…</div>
          ) : rows.length === 0 ? (
            <div className="empty">Nobody in this list right now.</div>
          ) : (
            rows.map((r) => {
              const st = STATUS[r.status] || STATUS.no_roster
              const g = gpsLine(r.gps)
              return (
                <article key={r.id} className={`card ${selectedId === r.id ? 'sel' : ''}`}>
                  <div className="row1">
                    <div className="avatar" style={{ borderColor: st.color }}>
                      {r.photo_url ? <img src={r.photo_url} alt="" /> : (r.name || '?').charAt(0)}
                    </div>
                    <div className="who">
                      <div className="name">{r.name}</div>
                      <div className="sub">{r.designation || 'Staff'}{r.shift ? ` · Shift ${r.shift}` : ''}</div>
                    </div>
                    <span className="pill" style={{ color: st.color, background: st.bg }}>
                      {r.status === 'late' ? `Late ${r.lateBy} min` : r.status === 'upcoming' && r.shift ? `Starts ${r.shift}` : st.label}
                    </span>
                  </div>
                  <div className="row2">
                    <span>
                      {r.checkIn ? `In ${clock(r.checkIn)}` : 'Not checked in'}
                      {r.checkOut ? ` · Out ${clock(r.checkOut)}` : ''}
                      {r.minutesLate > 0 ? ` · ${r.minutesLate} min late` : ''}
                    </span>
                    <span className={`gps ${g.tone}`}><MapPin size={12} /> {g.text}</span>
                    {r.gps?.battery != null && r.gps.fresh && (
                      <span className="muted"><Battery size={12} /> {r.gps.battery}%</span>
                    )}
                  </div>
                  <div className="row3">
                    {r.gps && <button onClick={() => setSelectedId(r.id)}><Crosshair size={13} /> Show on map</button>}
                    {r.gps && <button onClick={() => showTrail(r)}><Route size={13} /> Today’s trail</button>}
                    {r.phone && <a href={`tel:${r.phone}`}><Phone size={13} /> Call</a>}
                  </div>
                </article>
              )
            })
          )}

          <p className="note">
            Location is shared only while a person is on duty, and only while the staff app is open on their phone.
            Phones pause websites when the screen is locked, so the time shown is the last time their app sent a location.
            RFID check-in/out is the reliable record of attendance.
          </p>
        </section>

        <section className="lt-map">
          <LiveTrackingMap
            locations={data.locations}
            zones={data.zones}
            selectedStaffId={selectedId}
            onSelectStaff={setSelectedId}
            routePoints={route.points}
            routeStaff={route.staff}
            onClearRoute={() => setRoute({ points: [], staff: null })}
            sosAlerts={[]}
            heatmapMode={false}
            onToggleHeatmap={() => {}}
          />
        </section>
      </div>

      {showZone && zoneForm && (
        <div className="modal" onClick={() => setShowZone(false)}>
          <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={saveZone}>
            <div className="sheet-head">
              <h2>Café area</h2>
              <button type="button" className="icon-btn" onClick={() => setShowZone(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <p className="muted">Staff count as “at café” within this distance of the centre point (plus the phone’s GPS error, up to 40 m).</p>
            <label>Name<input value={zoneForm.name} onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })} required /></label>
            <div className="two">
              <label>Latitude<input value={zoneForm.latitude} onChange={(e) => setZoneForm({ ...zoneForm, latitude: e.target.value })} required /></label>
              <label>Longitude<input value={zoneForm.longitude} onChange={(e) => setZoneForm({ ...zoneForm, longitude: e.target.value })} required /></label>
            </div>
            <button type="button" className="ghost" onClick={useMyLocation}><Crosshair size={14} /> Use this phone’s location (stand inside the café)</button>
            <label>Radius (metres)<input type="number" min="15" max="500" value={zoneForm.radius_m} onChange={(e) => setZoneForm({ ...zoneForm, radius_m: e.target.value })} required /></label>
            <button type="submit" className="save" disabled={savingZone}>{savingZone ? 'Saving…' : 'Save'}</button>
          </form>
        </div>
      )}

      <style jsx global>{`
        .lt { min-height: 100dvh; background: #F8FAFC; color: #0F172A; font-family: system-ui, -apple-system, sans-serif; display: flex; flex-direction: column; }
        .lt-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px; background: #FFFFFF; border-bottom: 1px solid #E2E8F0; position: sticky; top: 0; z-index: 1100; }
        .lt-title { flex: 1; min-width: 0; }
        .lt-title h1 { font-size: 17px; font-weight: 800; margin: 0; }
        .lt-title p { font-size: 12px; color: #64748B; margin: 2px 0 0; }
        .icon-btn { width: 38px; height: 38px; border-radius: 10px; border: 1px solid #E2E8F0; background: #FFFFFF; color: #334155; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; }
        .icon-btn.primary { background: #107C41; border-color: #107C41; color: #FFFFFF; }
        .spin { animation: lt-spin 1s linear infinite; }
        @keyframes lt-spin { to { transform: rotate(360deg); } }
        .lt-body { flex: 1; display: grid; grid-template-columns: minmax(340px, 440px) 1fr; min-height: 0; }
        .lt-list { padding: 14px 16px 24px; overflow-y: auto; max-height: calc(100dvh - 63px); }
        .lt-map { position: relative; min-height: 420px; height: calc(100dvh - 63px); position: sticky; top: 63px; }
        .map-loading { height: 100%; display: flex; align-items: center; justify-content: center; color: #64748B; background: #E2E8F0; }
        .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
        .stat { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; padding: 10px 6px; text-align: center; }
        .stat b { display: block; font-size: 22px; line-height: 1.1; }
        .stat span { font-size: 11px; color: #64748B; font-weight: 600; }
        .banner { border-radius: 12px; padding: 10px 12px; font-size: 13px; margin-bottom: 12px; }
        .banner.bad { background: #FEF2F2; color: #991B1B; border: 1px solid #FECACA; }
        .tabs { display: flex; gap: 6px; overflow-x: auto; margin-bottom: 12px; padding-bottom: 2px; }
        .tabs button { white-space: nowrap; border: 1px solid #E2E8F0; background: #FFFFFF; color: #475569; border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 700; cursor: pointer; }
        .tabs button.on { background: #0F172A; border-color: #0F172A; color: #FFFFFF; }
        .empty { text-align: center; color: #64748B; padding: 32px 8px; font-size: 14px; }
        .card { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 12px; margin-bottom: 10px; }
        .card.sel { border-color: #107C41; box-shadow: 0 0 0 2px rgba(16,124,65,0.15); }
        .row1 { display: flex; align-items: center; gap: 10px; }
        .avatar { width: 40px; height: 40px; border-radius: 50%; border: 3px solid; background: #E2E8F0; display: flex; align-items: center; justify-content: center; font-weight: 800; overflow: hidden; flex-shrink: 0; }
        .avatar img { width: 100%; height: 100%; object-fit: cover; }
        .who { flex: 1; min-width: 0; }
        .name { font-weight: 700; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sub { font-size: 12px; color: #64748B; }
        .pill { font-size: 11px; font-weight: 800; padding: 4px 8px; border-radius: 999px; white-space: nowrap; }
        .row2 { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 12px; color: #334155; margin-top: 8px; }
        .row2 span { display: inline-flex; align-items: center; gap: 4px; }
        .gps.good { color: #047857; font-weight: 600; }
        .gps.bad { color: #B91C1C; font-weight: 700; }
        .gps.muted, .muted { color: #94A3B8; }
        .row3 { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
        .row3 button, .row3 a { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 700; color: #334155; background: #F1F5F9; border: none; border-radius: 8px; padding: 6px 10px; cursor: pointer; text-decoration: none; }
        .note { font-size: 11.5px; color: #94A3B8; line-height: 1.5; margin-top: 16px; }
        .modal { position: fixed; inset: 0; background: rgba(15,23,42,0.55); z-index: 5000; display: flex; align-items: center; justify-content: center; padding: 16px; }
        .sheet { background: #FFFFFF; border-radius: 16px; padding: 18px; width: 100%; max-width: 420px; display: flex; flex-direction: column; gap: 10px; }
        .sheet-head { display: flex; align-items: center; justify-content: space-between; }
        .sheet-head h2 { font-size: 17px; margin: 0; }
        .sheet label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 700; color: #475569; }
        .sheet input { border: 1px solid #CBD5E1; border-radius: 10px; padding: 9px 10px; font-size: 14px; }
        .sheet .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        .sheet .ghost { display: inline-flex; align-items: center; gap: 6px; justify-content: center; border: 1px dashed #94A3B8; background: #F8FAFC; border-radius: 10px; padding: 9px; font-size: 13px; font-weight: 600; cursor: pointer; }
        .sheet .save { background: #107C41; color: #FFFFFF; border: none; border-radius: 10px; padding: 11px; font-size: 15px; font-weight: 700; cursor: pointer; }
        @media (max-width: 860px) {
          .lt-body { grid-template-columns: 1fr; }
          .lt-list { max-height: none; overflow: visible; }
          .lt-map { position: relative; top: 0; height: 60vh; min-height: 360px; }
          .stats { grid-template-columns: repeat(4, 1fr); }
          .stat b { font-size: 19px; }
        }
      `}</style>
    </div>
  )
}

function Stat({ n, label, color }) {
  return (
    <div className="stat">
      <b style={{ color }}>{n}</b>
      <span>{label}</span>
    </div>
  )
}
