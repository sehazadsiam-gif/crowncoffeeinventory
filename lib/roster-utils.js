/**
 * lib/roster-utils.js
 * Standard 12-Hour AM/PM Time Formatting & Roster Utilities
 *
 * Crown Coffee duty day runs 10:00 AM – 11:00 PM with four shift starts:
 *   1. 10:00 AM (10:00)  → 10:00 AM – 8:00 PM
 *   2. 11:00 AM (11:00)  → 11:00 AM – 9:00 PM
 *   3. 12:00 PM (12:00)  → 12:00 PM – 10:00 PM
 *   4.  1:00 PM (13:00)  →  1:00 PM – 11:00 PM
 */

export const SHIFT_OPTIONS = [
  { label: '10:00 AM', value24: '10:00', hour: 10, end: '8:00 PM' },
  { label: '11:00 AM', value24: '11:00', hour: 11, end: '9:00 PM' },
  { label: '12:00 PM', value24: '12:00', hour: 12, end: '10:00 PM' },
  { label: '1:00 PM', value24: '13:00', hour: 13, end: '11:00 PM' }
]

// Snap any 24h hour to one of the four shift start hours.
export function snapShiftHour(h) {
  if (h === 1 || h >= 13) return 13
  if (h === 12) return 12
  if (h === 11) return 11
  return 10
}

// Unrostered check-in guess: before 10:30 → 10:00, before 11:30 → 11:00, before 12:30 → 12:00, else 1:00 PM.
export function guessShiftHourFromMinutes(minutesSinceMidnight) {
  if (minutesSinceMidnight < 10 * 60 + 30) return 10
  if (minutesSinceMidnight < 11 * 60 + 30) return 11
  if (minutesSinceMidnight < 12 * 60 + 30) return 12
  return 13
}

function parseHour(str) {
  let [hStr] = str.replace(/(AM|PM)/g, '').trim().split(':')
  let h = parseInt(hStr, 10)
  if (isNaN(h)) return NaN
  if (str.includes('PM') && h < 12) h += 12
  if (str.includes('AM') && h === 12) h = 0
  return h
}

/**
 * Normalizes any time string (e.g. '10:00:00', '11:00', '12:00', '13:00:00', '1:00 PM', 'OFF')
 * into '10:00 AM', '11:00 AM', '12:00 PM', '1:00 PM' or 'OFF'.
 */
export function normalizeShiftTime(timeStr, isOff = false) {
  if (isOff || !timeStr || timeStr === 'OFF') return 'OFF'
  const str = String(timeStr).trim().toUpperCase()
  if (str === 'OFF') return 'OFF'
  const h = parseHour(str)
  if (isNaN(h)) return '10:00 AM'
  const snapped = snapShiftHour(h)
  return SHIFT_OPTIONS.find(o => o.hour === snapped).label
}

/**
 * Converts any 12-hour or 24-hour time string into Postgres TIME format 'HH:MM:SS'.
 * Returns '10:00:00', '11:00:00', '12:00:00' or '13:00:00'.
 */
export function formatTo24HourTime(str) {
  if (!str || str === 'OFF') return { time: '10:00:00', isOff: true }
  const s = String(str).trim().toUpperCase()
  if (s === 'OFF') return { time: '10:00:00', isOff: true }
  const h = parseHour(s)
  if (isNaN(h)) return { time: '10:00:00', isOff: false }
  return { time: `${String(snapShiftHour(h)).padStart(2, '0')}:00:00`, isOff: false }
}
