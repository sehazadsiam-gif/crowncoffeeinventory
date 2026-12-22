'use client'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../../lib/supabase'
import Navbar from '../../../components/Navbar'
import { useToast } from '../../../components/Toast'
import { Printer, Plus, Trash2, X, History, ChevronUp, ChevronDown, Calculator, RefreshCw, CheckCircle, AlertCircle } from 'lucide-react'
import PayrollCalculator from '../../../components/PayrollCalculator'
import dynamic from 'next/dynamic'
import { calculateOvertimePay } from '../../../lib/overtime'

function getShiftType(log, staffDefaultShift = '11:00') {
  if (log?.check_in_at) {
    const d = new Date(log.check_in_at)
    if (!isNaN(d.getTime())) {
      const bstHour = (d.getUTCHours() + 6) % 24
      const bstMin = d.getUTCMinutes()
      const totalMins = bstHour * 60 + bstMin
      // Overnight check-ins (e.g. 00:00 - 05:59 BST) are night shifts
      if (bstHour < 6) return 'night'
      // Checked in before 12:15 PM (735m, e.g. 8:00 AM, 10:00 AM, 11:00 AM) -> morning shift (৳110)
      // Checked in at or after 12:15 PM (e.g. 12:30 PM, 1:00 PM / 13:00) -> night shift (৳140)
      return totalMins < 735 ? 'morning' : 'night'
    }
  }

  const shiftStr = String(log?.shift_start || staffDefaultShift || '').trim()
  const hourMatch = shiftStr.match(/^(\d{1,2})/)
  if (hourMatch) {
    const h = parseInt(hourMatch[1], 10)
    if (h >= 13) return 'night'
    return 'morning'
  }
  return 'morning'
}

const PaySlip = dynamic(() => import('../../../components/PaySlip'), { ssr: false })

export default function PayrollPage() {
  const router = useRouter()
  const { addToast } = useToast()
  const [staff, setStaff] = useState([])
  const [payroll, setPayroll] = useState({})
  const [payments, setPayments] = useState({})
  const [showPaymentForm, setShowPaymentForm] = useState(null)
  const [showHistory, setShowHistory] = useState(null)
  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    date: new Date().toISOString().split('T')[0],
    notes: ''
  })
  const now = new Date()
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const [month, setMonth] = useState(prevMonthDate.getMonth() + 1)
  const [year, setYear] = useState(prevMonthDate.getFullYear())
  const [loading, setLoading] = useState(true)
  const [printData, setPrintData] = useState(null)
  const [nameSort, setNameSort] = useState('asc') // 'asc' | 'desc'
  const [waivedStaff, setWaivedStaff] = useState({})
  const [showCalculator, setShowCalculator] = useState(false)
  const [editingSalary, setEditingSalary] = useState(null)
  const [salaryInput, setSalaryInput] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  // Auto-save states and refs for bulletproof editing without stale closures
  const [autoSaveStatus, setAutoSaveStatus] = useState('idle') // 'idle' | 'pending' | 'saving' | 'saved' | 'error'
  const autoSaveTimers = useRef({}) // { [staffId]: timeoutId }
  const payrollRef = useRef({})
  const staffRef = useRef([])
  const waivedRef = useRef({})
  const resetSavedTimer = useRef(null)

  useEffect(() => {
    payrollRef.current = payroll
  }, [payroll])

  useEffect(() => {
    staffRef.current = staff
  }, [staff])

  useEffect(() => {
    waivedRef.current = waivedStaff
  }, [waivedStaff])

  useEffect(() => {
    return () => {
      // Clear timers on unmount or month/year switch
      Object.keys(autoSaveTimers.current).forEach(id => {
        clearTimeout(autoSaveTimers.current[id])
      })
      if (resetSavedTimer.current) clearTimeout(resetSavedTimer.current)
    }
  }, [month, year])

  async function handleRefresh() {
    flushAllSaves()
    setRefreshing(true)
    try {
      await fetchAll(month, year)
      addToast('Payroll refreshed', 'success')
    } catch (e) {
      addToast('Failed to refresh payroll', 'error')
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    const token = localStorage.getItem('cc_token')
    const role = localStorage.getItem('cc_role')
    if (!token || (role !== 'admin' && role !== 'sub_admin')) {
      router.replace('/')
      return
    }
    fetchAll(month, year)
  }, [month, year, router])

  async function fetchAll(m, y) {
    setLoading(true)
    await Promise.all([fetchPayroll(m, y), fetchPayments(m, y)])
    setLoading(false)
  }

  async function fetchPayroll(m, y) {
    try {
      const startDate = `${y}-${String(m).padStart(2, '0')}-01`
      const lastDay = new Date(y, m, 0).getDate()
      const endDate = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`

      // Start the slow server requests together instead of one after another
      const staffPromise = fetch('/api/staff?lite=1')
      const reportPromise = fetch(`/api/attendance/report?month=${m}&year=${y}`).catch(() => null)

      // Fetch staff robustly via API route first, fallback to client Supabase
      let activeStaffList = []
      try {
        const staffApiResponse = await staffPromise
        if (staffApiResponse.ok) {
          const staffApiJson = await staffApiResponse.json()
          if (staffApiJson.data && staffApiJson.data.length > 0) {
            activeStaffList = staffApiJson.data.filter(s => s.is_active)
          }
        }
      } catch (err) {
        console.warn('API /api/staff fetch fallback to client:', err)
      }

      if (activeStaffList.length === 0) {
        const clientStaffRes = await supabase.from('staff').select('id,name,designation,base_salary,hourly_rate,shift_start,serial,employee_id,department,is_active').eq('is_active', true).order('serial', { ascending: true }).order('name', { ascending: true })
        activeStaffList = clientStaffRes.data || []
      }

      // safe() wraps Supabase thenables in a real Promise so .catch() works
      const safe = (q) => Promise.resolve(q).catch(() => ({ data: [] }))

      const [payRes, advRes, unpaidRes, lateRes, presentRes, summaryRes, otRes, logRes, penaltyRes] = await Promise.all([
        safe(supabase.from('payroll_entries').select('*').eq('month', m).eq('year', y)),
        safe(supabase.from('advance_log').select('staff_id, amount').eq('month', m).eq('year', y)),
        safe(supabase.from('attendance').select('staff_id').eq('leave_type', 'unpaid').gte('date', startDate).lte('date', endDate)),
        safe(supabase.from('attendance').select('staff_id').eq('status', 'late').gte('date', startDate).lte('date', endDate)),
        safe(supabase.from('attendance').select('staff_id').eq('status', 'present').gte('date', startDate).lte('date', endDate)),
        safe(supabase.from('monthly_attendance_summary').select('*').eq('month', m).eq('year', y)),
        safe(supabase.from('overtime_logs').select('staff_id, overtime_hours, overtime_pay, manual_override, manual_overtime_hours, manual_overtime_pay').gte('date', startDate).lte('date', endDate)),
        safe(supabase.from('attendance_log').select('staff_id, status, hours_worked, overtime_minutes, shift_start, check_in_at').gte('date', startDate).lte('date', endDate)),
        safe(supabase.from('staff_penalties').select('staff_id, penalty_percent').gte('date', startDate).lte('date', endDate))
      ])

      const staffRes = { data: activeStaffList }

      const summaryMap = {}
      ;(summaryRes.data || []).forEach(s => {
        summaryMap[s.staff_id] = s
      })

      const advancesMap = {}
      ;(advRes.data || []).forEach(a => {
        advancesMap[a.staff_id] = (advancesMap[a.staff_id] || 0) + Number(a.amount)
      })

      const penaltyPercentMap = {}
      if (penaltyRes?.data && penaltyRes.data.length > 0) {
        penaltyRes.data.forEach(p => {
          penaltyPercentMap[p.staff_id] = (penaltyPercentMap[p.staff_id] || 0) + Number(p.penalty_percent || 0)
        })
      } else {
        try {
          const pRes = await fetch(`/api/staff/penalties?month=${m}&year=${y}`)
          const pJson = await pRes.json()
          ;(pJson.penalties || []).forEach(p => {
            penaltyPercentMap[p.staff_id] = (penaltyPercentMap[p.staff_id] || 0) + Number(p.penalty_percent || 0)
          })
        } catch (e) {
          console.warn('Failed to load penalties fallback:', e)
        }
      }

      // Fetch month-wise attendance report holding the exact duty times and shift classifications
      const reportStaffMap = {}
      try {
        const reportRes = await reportPromise
        if (reportRes && reportRes.ok) {
          const reportJson = await reportRes.json()
          ;(reportJson.reports || []).forEach(r => {
            reportStaffMap[r.staff_id] = r
          })
        }
      } catch (err) {
        console.warn('Failed to fetch attendance report in payroll:', err)
      }

      const unpaidMap = {}
      ;(unpaidRes.data || []).forEach(a => {
        unpaidMap[a.staff_id] = (unpaidMap[a.staff_id] || 0) + 1
      })

      const lateMap = {}
      ;(lateRes.data || []).forEach(a => {
        lateMap[a.staff_id] = (lateMap[a.staff_id] || 0) + 1
      })

      const presentMap = {}
      ;(presentRes.data || []).forEach(a => {
        presentMap[a.staff_id] = (presentMap[a.staff_id] || 0) + 1
      })

      const attLogs = logRes?.data || []
      const logLateMap = {}
      const logPresentMap = {}
      const logAbsentMap = {}
      const logOffMap = {}
      const logOtMap = {}
      const logMorningDays = {}
      const logNightDays = {}

      attLogs.forEach(l => {
        if (l.status === 'late') logLateMap[l.staff_id] = (logLateMap[l.staff_id] || 0) + 1
        if (l.status === 'present' || l.status === 'late') {
          logPresentMap[l.staff_id] = (logPresentMap[l.staff_id] || 0) + 1
          const staffMember = activeStaffList.find(st => st.id === l.staff_id)
          const shift = getShiftType(l, staffMember?.shift_start)
          if (shift === 'morning') {
            logMorningDays[l.staff_id] = (logMorningDays[l.staff_id] || 0) + 1
          } else {
            logNightDays[l.staff_id] = (logNightDays[l.staff_id] || 0) + 1
          }
        }
        if (l.status === 'absent') logAbsentMap[l.staff_id] = (logAbsentMap[l.staff_id] || 0) + 1
        if (l.status === 'off') logOffMap[l.staff_id] = (logOffMap[l.staff_id] || 0) + 1
        const otMins = l.overtime_minutes || Math.max(0, Math.round((l.hours_worked || 0) * 60) - 600)
        logOtMap[l.staff_id] = (logOtMap[l.staff_id] || 0) + (otMins / 60)
      })

      const otLogs = otRes?.data || []
      const otMap = {}
      otLogs.forEach(log => {
        if (!otMap[log.staff_id]) otMap[log.staff_id] = { hours: 0, pay: 0 }
        if (log.manual_override) {
          otMap[log.staff_id].hours += Number(log.manual_overtime_hours || 0)
          otMap[log.staff_id].pay += Number(log.manual_overtime_pay || 0)
        } else {
          otMap[log.staff_id].hours += Number(log.overtime_hours || 0)
          otMap[log.staff_id].pay += Number(log.overtime_pay || 0)
        }
      })

      const payMap = {}
      ;(payRes.data || []).forEach(p => {
        payMap[p.staff_id] = {
          ...p,
          advance_taken: Number(p.advance_taken || 0),
          manual_unpaid_days: p.manual_unpaid_days ?? null,
          waived_unpaid_days: p.waived_unpaid_days || 0,
          overtime_manual: p.miscellaneous_plus === 1,
          lunch_dinner_manual: Boolean(p.lunch_dinner_manual)
        }
      })

      const activeStaff = staffRes.data || []
      for (const s of activeStaff) {
        const summary = summaryMap[s.id]
        const reportEntry = reportStaffMap[s.id]

        const lateDays = (reportEntry && reportEntry.total_days_worked > 0)
          ? reportEntry.late
          : (summary ? Number(summary.late_days ?? summary.total_late ?? 0) : (logLateMap[s.id] || lateMap[s.id] || 0))

        let presentCount = 0
        if (reportEntry && reportEntry.total_days_worked > 0) {
          // reportEntry.total_days_worked includes both present and late days
          presentCount = reportEntry.total_days_worked
        } else if (logPresentMap[s.id] !== undefined && logPresentMap[s.id] > 0) {
          // logPresentMap already combines present + late from attendance_log
          presentCount = logPresentMap[s.id]
        } else if (summary) {
          const sumPres = Number(summary.present_days ?? summary.total_present ?? 0)
          const sumLate = Number(summary.late_days ?? summary.total_late ?? 0)
          const sumAbs = Number(summary.absent_days ?? summary.total_absent ?? 0)
          // If sumPres + sumLate + sumAbs <= 31 and sumLate > 0, sumPres was on-time only, so add late days for total worked days
          if (sumPres + sumLate + sumAbs <= 31 && sumLate > 0) {
            presentCount = sumPres + sumLate
          } else {
            presentCount = sumPres
          }
        } else {
          // Direct attendance table: combine on-time present and late days
          presentCount = (presentMap[s.id] || 0) + (lateMap[s.id] || 0)
        }
        
        // Consider off days as absent (and unworked days in standard 30-day month)
        const explicitOffAbsent = (logAbsentMap[s.id] || 0) + (logOffMap[s.id] || 0)
        const unworkedDays = Math.max(0, 30 - presentCount)
        const computedAbsent = Math.max(explicitOffAbsent, unworkedDays)
        const absentCount = summary && Number(summary.absent_days) > 0
          ? Math.max(Number(summary.absent_days), computedAbsent)
          : computedAbsent

        const loggedMorning = logMorningDays[s.id] || 0
        const loggedNight = logNightDays[s.id] || 0
        const unassigned = Math.max(0, presentCount - (loggedMorning + loggedNight))
        const defaultShift = getShiftType({ shift_start: s.shift_start }, s.shift_start)
        
        // Use exact duty time shift counts from month-wise attendance report
        const morningDays = reportEntry ? reportEntry.morning_days : (defaultShift === 'night' ? loggedMorning : loggedMorning + unassigned)
        const nightDays = reportEntry ? reportEntry.night_days : (defaultShift === 'night' ? loggedNight + unassigned : loggedNight)
        // Food allowance: flat ৳140/day for all worked days (both on-time and late)
        const autoFoodTotal = (reportEntry && reportEntry.total_food > 0) ? reportEntry.total_food : (presentCount * 140)
        const autoMorningFood = 0
        const autoLunchDinner = autoFoodTotal

        const perDay = Math.round(Number(s.base_salary) / 30)
        const lateDeductionDays = Math.floor(lateDays / 3)
        const lateDeduction = lateDeductionDays * perDay

        const summaryOtHours = summary ? Number(summary.overtime_hours ?? summary.total_overtime_hours ?? 0) : 0
        const logOt = Math.round((logOtMap[s.id] || 0) * 100) / 100
        const trackedOt = otMap[s.id]?.hours || 0
        const autoOtHours = summaryOtHours > 0 ? summaryOtHours : (trackedOt > 0 ? trackedOt : logOt)

        const hourlyRate = s.hourly_rate ? Number(s.hourly_rate) : Math.floor(Math.round((Number(s.base_salary) || 0) / 30) / 10)
        const summaryOtPay = summary ? Number(summary.overtime_pay ?? summary.total_overtime_pay ?? 0) : 0
        const autoOtPay = summaryOtPay > 0 ? Math.round(summaryOtPay) : calculateOvertimePay(autoOtHours, hourlyRate)

        if (!payMap[s.id]) {
          payMap[s.id] = {
            staff_id: s.id, month: m, year: y,
            overtime_hours: autoOtHours, 
            overtime_pay: autoOtPay,
            overtime_auto_hours: autoOtHours,
            overtime_auto_pay: autoOtPay,
            overtime_manual: false,
            service_charge: 0, bonus: 0,
            lunch_dinner: autoLunchDinner,
            lunch_dinner_auto: autoLunchDinner,
            lunch_dinner_manual: false,
            morning_food: autoMorningFood,
            morning_food_auto: autoMorningFood,
            morning_food_manual: false,
            morning_days: morningDays,
            night_days: nightDays,
            advance_taken: advancesMap[s.id] || 0,
            others_taken: 0, miscellaneous: 0,
            is_paid: false,
            manual_unpaid_days: null,
            waived_unpaid_days: 0,
            late_days: lateDays,
            late_deduction_days: lateDeductionDays,
            late_deduction: lateDeduction,
            present_days: presentCount,
            absent_days: absentCount,
            penalty_percent: penaltyPercentMap[s.id] || 0,
            isNew: true
          }
        } else {
          payMap[s.id].penalty_percent = penaltyPercentMap[s.id] || 0
          payMap[s.id].late_days = lateDays
          payMap[s.id].late_deduction_days = lateDeductionDays
          payMap[s.id].late_deduction = lateDeduction
          payMap[s.id].present_days = presentCount
          payMap[s.id].absent_days = absentCount
          payMap[s.id].morning_days = morningDays
          payMap[s.id].night_days = nightDays
          payMap[s.id].lunch_dinner_auto = autoLunchDinner
          payMap[s.id].morning_food_auto = autoMorningFood
          // Update auto OT values
          payMap[s.id].overtime_auto_hours = autoOtHours
          payMap[s.id].overtime_auto_pay = autoOtPay
          // Update OT if not manually overridden
          if (!payMap[s.id].overtime_manual) {
            payMap[s.id].overtime_hours = autoOtHours
            payMap[s.id].overtime_pay = autoOtPay
          }
          if (!payMap[s.id].lunch_dinner_manual) {
            payMap[s.id].lunch_dinner = autoLunchDinner
            payMap[s.id].morning_food = autoMorningFood
            payMap[s.id].morning_food_manual = false
          } else {
            payMap[s.id].morning_food_manual = Number(payMap[s.id].morning_food || 0) !== autoMorningFood
          }
        }
      }

      setStaff(activeStaff)
      setPayroll(payMap)
      staffRef.current = activeStaff
      payrollRef.current = payMap

      const initialWaived = {}
      for (const s of activeStaff) {
        if (payMap[s.id]?.late_waived) {
          initialWaived[s.id] = true
        }
      }
      setWaivedStaff(initialWaived)
      waivedRef.current = initialWaived
    } catch (err) {
      console.error('Fetch payroll error:', err)
      addToast('Error loading payroll', 'error')
    }
  }

  async function fetchPayments(m, y) {
    const { data } = await supabase
      .from('salary_payments')
      .select('*')
      .eq('month', m)
      .eq('year', y)
    const map = {}
    ;(data || []).forEach(p => {
      if (!map[p.staff_id]) map[p.staff_id] = []
      map[p.staff_id].push(p)
    })
    setPayments(map)
  }

  async function saveSalary(staffId) {
    const val = Number(salaryInput)
    if (!val || val <= 0) return addToast('Enter valid salary', 'error')
    try {
      const { error } = await supabase.from('staff').update({ base_salary: val }).eq('id', staffId)
      if (error) throw error
      setStaff(prev => prev.map(s => s.id === staffId ? { ...s, base_salary: val } : s))
      staffRef.current = staffRef.current.map(s => s.id === staffId ? { ...s, base_salary: val } : s)
      setEditingSalary(null)
      addToast('Salary updated', 'success')
      await fetchAll(month, year)
      saveStaffPayroll(staffId, { silent: true })
    } catch (err) {
      addToast('Failed to update salary', 'error')
    }
  }

  function calculateFinalSalary(s, p, isLateWaived) {
    if (!s || !p) return 0
    const base = Number(s.base_salary) || 0
    const perHourRate = s.hourly_rate ? Number(s.hourly_rate) : Math.floor(Math.floor(base / 30) / 10)
    const ot = p.overtime_pay !== undefined && p.overtime_pay !== null && p.overtime_pay !== ''
      ? Math.round(Number(p.overtime_pay))
      : calculateOvertimePay(p.overtime_hours, perHourRate)
    const sc = Number(p.service_charge) || 0
    const bonus = Number(p.bonus) || 0
    const lunch = Number(p.lunch_dinner) || 0
    const morn = Number(p.morning_food) || 0
    const misc = Number(p.miscellaneous) || 0
    const adv = Number(p.advance_taken) || 0
    const others = Number(p.others_taken) || 0
    const perDay = Math.round(base / 30)

    const absentDays = Number(p.absent_days) || 0
    const freeAbsentDays = 4
    const autoUnpaidDays = Math.max(0, absentDays - freeAbsentDays)
    const waivedDays = Number(p.waived_unpaid_days) || 0
    const finalUnpaidDays = p.manual_unpaid_days !== undefined && p.manual_unpaid_days !== null
      ? Number(p.manual_unpaid_days)
      : Math.max(0, autoUnpaidDays - waivedDays)
    const unpaidDeduction = finalUnpaidDays * perDay

    const isWaived = isLateWaived !== undefined ? isLateWaived : Boolean(p.late_waived)
    const late = isWaived ? 0 : (Number(p.late_deduction) || 0)

    const netBeforePenalty = Math.max(0, base + ot + sc + bonus + lunch + morn + misc - adv - others - unpaidDeduction - late)
    const penaltyPercent = Number(p.penalty_percent) || 0
    const penaltyCut = Math.round(netBeforePenalty * (penaltyPercent / 100))

    return Math.max(0, netBeforePenalty - penaltyCut)
  }

  const saveStaffPayroll = useCallback(async (staffId, { overrideRow, overrideWaived, silent = true } = {}) => {
    if (autoSaveTimers.current[staffId]) {
      clearTimeout(autoSaveTimers.current[staffId])
      delete autoSaveTimers.current[staffId]
    }

    const row = overrideRow || payrollRef.current[staffId]
    const s = staffRef.current.find(st => st.id === staffId)
    if (!s || !row) return

    const isWaived = overrideWaived !== undefined ? overrideWaived : Boolean(waivedRef.current[staffId])
    const finalSalary = calculateFinalSalary(s, row, isWaived)

    setAutoSaveStatus('saving')
    if (resetSavedTimer.current) clearTimeout(resetSavedTimer.current)

    try {
      const payload = {
        staff_id: staffId,
        month: Number(row.month || month),
        year: Number(row.year || year),
        overtime_hours: Number(row.overtime_hours) || 0,
        overtime_pay: Math.round(Number(row.overtime_pay)) || 0,
        service_charge: Number(row.service_charge) || 0,
        bonus: Number(row.bonus) || 0,
        lunch_dinner: Number(row.lunch_dinner) || 0,
        morning_food: Number(row.morning_food) || 0,
        advance_taken: Number(row.advance_taken) || 0,
        others_taken: Number(row.others_taken) || 0,
        miscellaneous: Number(row.miscellaneous) || 0,
        miscellaneous_note: row.miscellaneous_note || '',
        miscellaneous_plus: row.overtime_manual ? 1 : 0,
        is_paid: Boolean(row.is_paid),
        manual_unpaid_days:
          row.manual_unpaid_days === null ||
          row.manual_unpaid_days === undefined ||
          row.manual_unpaid_days === ''
            ? null
            : Number(row.manual_unpaid_days),
        waived_unpaid_days: Number(row.waived_unpaid_days) || 0,
        absent_days: Number(row.absent_days) || 0,
        late_waived: isWaived,
        lunch_dinner_manual: Boolean(row.lunch_dinner_manual),
        final_salary: finalSalary
      }

      let saveOk = false
      try {
        const res = await fetch('/api/payroll/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        })
        if (res.ok) {
          saveOk = true
        } else {
          const errData = await res.json()
          console.warn('API /api/payroll/save error, fallback to Supabase:', errData)
        }
      } catch (apiErr) {
        console.warn('API fetch failed, fallback to Supabase:', apiErr)
      }

      if (!saveOk) {
        const { error } = await supabase
          .from('payroll_entries')
          .upsert(payload, { onConflict: 'staff_id,month,year' })
        if (error) throw error
      }

      setAutoSaveStatus('saved')
      resetSavedTimer.current = setTimeout(() => {
        setAutoSaveStatus('idle')
      }, 2500)

      if (!silent) {
        addToast(`Saved payroll for ${s.name}`, 'success')
      }

      if (row.isNew) {
        setPayroll(prev => ({
          ...prev,
          [staffId]: { ...(prev[staffId] || row), isNew: false }
        }))
        if (payrollRef.current[staffId]) {
          payrollRef.current[staffId].isNew = false
        }
      }
    } catch (err) {
      console.error('Save error for', s?.name, err)
      setAutoSaveStatus('error')
      addToast('Save failed: ' + (err.message || 'Unknown error'), 'error')
    }
  }, [month, year, addToast])

  function handleInput(staffId, field, value) {
    let updatedRow
    setPayroll(prev => {
      const row = { ...prev[staffId], [field]: value }
      if (field === 'overtime_hours') {
        const autoVal = row.overtime_auto_hours || 0
        row.overtime_manual = Number(value) !== autoVal
        const s = staffRef.current.find(st => st.id === staffId)
        const perHourRate = s?.hourly_rate ? Number(s.hourly_rate) : Math.floor(Math.round((Number(s?.base_salary) || 0) / 30) / 10)
        row.overtime_pay = calculateOvertimePay(value, perHourRate)
      }
      if (field === 'lunch_dinner') {
        const autoVal = row.lunch_dinner_auto || 0
        row.lunch_dinner_manual = Number(value) !== autoVal
      }
      updatedRow = row
      return { ...prev, [staffId]: row }
    })

    if (payrollRef.current[staffId]) {
      payrollRef.current[staffId] = { ...payrollRef.current[staffId], [field]: value }
      if (updatedRow) {
        payrollRef.current[staffId] = updatedRow
      }
    }

    setAutoSaveStatus('pending')
    if (autoSaveTimers.current[staffId]) {
      clearTimeout(autoSaveTimers.current[staffId])
    }

    autoSaveTimers.current[staffId] = setTimeout(() => {
      saveStaffPayroll(staffId, { silent: true })
    }, 700)
  }

  function flushSave(staffId) {
    if (autoSaveTimers.current[staffId]) {
      clearTimeout(autoSaveTimers.current[staffId])
      delete autoSaveTimers.current[staffId]
    }
    saveStaffPayroll(staffId, { silent: true })
  }

  function flushAllSaves() {
    Object.keys(autoSaveTimers.current).forEach(staffId => {
      flushSave(staffId)
    })
  }

  const handleBlur = flushSave

  async function savePayment(staffId) {
    const amount = parseFloat(paymentForm.amount)
    if (!amount || amount <= 0) return addToast('Enter valid amount', 'error')

    const s = staff.find(st => st.id === staffId)
    const row = payroll[staffId]
    const finalSalary = calculateFinalSalary(s, row, waivedStaff[staffId])
    const alreadyPaid = (payments[staffId] || []).reduce((sum, p) => sum + Number(p.amount_paid || p.amount || 0), 0)
    const remaining = finalSalary - alreadyPaid

    if (amount > remaining) return addToast('Exceeds remaining ৳' + remaining.toLocaleString(), 'error')

    try {
      const { error } = await supabase.from('salary_payments').insert([{
        staff_id: staffId, month, year, amount_paid: amount,
        payment_date: paymentForm.date, notes: paymentForm.notes
      }])
      if (error) throw error

      // Email Notification for Payment
      const { data: staffData } = await supabase
        .from('staff')
        .select('email, name')
        .eq('id', staffId)
        .single()

      if (staffData?.email) {
        try {
          await fetch('/api/email/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'payment',
              to: staffData.email,
              name: staffData.name,
              month: months[month - 1],
              year,
              amount: amount.toLocaleString(),
              remaining: Math.max(0, remaining - amount).toLocaleString()
            })
          })
        } catch (emailErr) {
          console.error('Email send failed:', emailErr)
        }
      }

      addToast('Payment recorded', 'success')
      setShowPaymentForm(null)
      setPaymentForm({ amount: '', date: new Date().toISOString().split('T')[0], notes: '' })
      await fetchPayments(month, year)
    } catch (err) {
      addToast('Payment error', 'error')
    }
  }

  async function deletePayment(paymentId) {
    if (!confirm('Undo this payment?')) return
    try {
      const { error } = await supabase.from('salary_payments').delete().eq('id', paymentId)
      if (error) throw error
      addToast('Payment undone', 'success')
      await fetchPayments(month, year)
    } catch (err) {
      addToast('Delete failed', 'error')
    }
  }

  async function deletePayrollEntry(staffId) {
    if (!confirm('Permanently delete this month\'s payroll data for this staff?')) return
    try {
      const { error } = await supabase.from('payroll_entries').delete().eq('staff_id', staffId).eq('month', month).eq('year', year)
      if (error) throw error
      addToast('Entry deleted', 'success')
      await fetchPayroll(month, year)
    } catch (err) {
      addToast('Delete failed', 'error')
    }
  }

  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

  const sortedStaff = [...staff].sort((a, b) => {
    if ((a.serial || 999) !== (b.serial || 999)) {
      return (a.serial || 999) - (b.serial || 999)
    }
    return nameSort === 'asc'
      ? a.name.localeCompare(b.name)
      : b.name.localeCompare(a.name)
  })

  const grandTotal = sortedStaff.reduce((acc, s) => acc + calculateFinalSalary(s, payroll[s.id] || {}, waivedStaff[s.id]), 0)
  const totalPaidAll = sortedStaff.reduce((acc, s) => {
    const staffPayments = payments[s.id] || []
    return acc + staffPayments.reduce((pAcc, p) => pAcc + Number(p.amount_paid || p.amount || 0), 0)
  }, 0)
  const totalRemainingAll = grandTotal - totalPaidAll

  const inputStyle = {
    width: '100%', maxWidth: '85px', minWidth: '60px', height: '34px', padding: '6px 8px', fontSize: '13px', fontWeight: '600', borderRadius: '6px', border: '1.5px solid var(--border-medium)',
    outline: 'none', background: 'var(--bg-surface)', color: 'var(--text-primary)', textAlign: 'center',
    transition: 'all 0.15s ease', boxSizing: 'border-box'
  }

  const colHeaders = [
    'Staff',
    'Base Salary',
    'Overtime Hours',
    'Service Charge',
    'Bonus',
    'Food Allowance (৳140)',
    'Advance',
    'Others',
    'Unpaid Leave',
    'Late Deduction',
    'Penalty Cut',
    'Miscellaneous',
    'Net Pay',
    'Payment'
  ]

  return (
    <div style={{ background: 'var(--bg-base)', minHeight: '100vh', fontFamily: 'Inter, sans-serif', color: 'var(--text-primary)', transition: 'background-color 0.3s ease, color 0.3s ease' }}>
      <Navbar />
      <main style={{ width: '100%', maxWidth: '100%', margin: '0 auto', padding: '24px 32px', boxSizing: 'border-box' }}>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: '24px', fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>Payroll Center</h1>
              {autoSaveStatus === 'pending' && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#B45309', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '20px', padding: '3px 10px' }}>
                  <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#D97706', display: 'inline-block' }} />
                  Unsaved changes...
                </span>
              )}
              {autoSaveStatus === 'saving' && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#2563EB', background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '20px', padding: '3px 10px' }}>
                  <RefreshCw size={12} style={{ animation: 'spin 1s linear infinite' }} />
                  Auto-saving...
                </span>
              )}
              {autoSaveStatus === 'saved' && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#059669', background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '20px', padding: '3px 10px' }}>
                  <CheckCircle size={13} />
                  All changes saved
                </span>
              )}
              {autoSaveStatus === 'error' && (
                <span
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#DC2626', background: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: '20px', padding: '3px 10px', cursor: 'pointer' }}
                  onClick={() => flushAllSaves()}
                  title="Click to retry saving"
                >
                  <AlertCircle size={13} />
                  Save failed (Retry)
                </span>
              )}
            </div>
            <p style={{ color: '#64748B', fontSize: '14px', margin: '4px 0 0 0' }}>{months[month - 1]} {year}</p>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="input" style={{ width: '130px' }} value={month} onChange={e => { flushAllSaves(); setMonth(Number(e.target.value)) }}>
              {months.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
            <input type="number" className="input" style={{ width: '85px' }} value={year} onChange={e => { flushAllSaves(); setYear(Number(e.target.value)) }} />
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                padding: '9px 14px', borderRadius: '8px',
                background: 'var(--bg-surface)',
                color: 'var(--text-primary)',
                border: '1.5px solid var(--border-medium)',
                cursor: refreshing ? 'wait' : 'pointer',
                fontSize: '13px', fontWeight: 700,
                boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                transition: 'all 0.15s ease'
              }}
              title="Refresh payroll data"
            >
              <RefreshCw size={15} style={{ animation: refreshing ? 'spin 1s linear infinite' : 'none' }} />
              <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>
            <button
              onClick={() => setShowCalculator(true)}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                padding: '9px 14px', borderRadius: '8px',
                background: 'linear-gradient(135deg, #6366F1, #8B5CF6)',
                color: 'white', border: 'none', cursor: 'pointer',
                fontSize: '13px', fontWeight: 700,
                boxShadow: '0 2px 8px rgba(99,102,241,0.35)'
              }}
            >
              <Calculator size={15} /> Calculator
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px', marginBottom: '20px' }}>
          <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-light)', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
            <p style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700, margin: '0 0 4px 0' }}>Grand Total Salary</p>
            <p style={{ fontSize: '24px', fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>৳{grandTotal.toLocaleString()}</p>
          </div>
          <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-light)', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
            <p style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700, margin: '0 0 4px 0' }}>Grand Paid Amount</p>
            <p style={{ fontSize: '24px', fontWeight: 800, color: '#34D399', margin: 0 }}>৳{totalPaidAll.toLocaleString()}</p>
          </div>
          <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-light)', borderRadius: '12px', padding: '16px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
            <p style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700, margin: '0 0 4px 0' }}>Grand Remaining to Pay</p>
            <p style={{ fontSize: '24px', fontWeight: 800, color: totalRemainingAll > 0 ? '#F87171' : '#34D399', margin: 0 }}>৳{totalRemainingAll.toLocaleString()}</p>
          </div>
        </div>

        <div style={{
          background: 'var(--warning-bg)',
          border: '1px solid var(--border-accent)',
          borderLeft: '4px solid var(--warning)',
          borderRadius: '8px',
          padding: '12px 16px',
          marginBottom: '20px',
          fontSize: '13px',
          color: 'var(--warning)',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px'
        }}>
          <p style={{ margin: 0, fontWeight: 700 }}>Automatic Deduction & Allowance Rules:</p>
          <p style={{ margin: 0 }}>
            1. Unpaid Leave: First 4 absent days are free. From the 5th absent day, each day deducts Base Salary / 30 from final salary. You can waive days or override manually.
          </p>
          <p style={{ margin: 0 }}>
            2. Late Attendance: Every 3 late days in a month counts as 1 unpaid absent day.
          </p>
          <p style={{ margin: 0 }}>
            3. Advance: Total advance taken in the month is automatically deducted.
          </p>
          <p style={{ margin: 0 }}>
            4. Food Allowance: Flat ৳140/day for all shifts (both morning and night).
          </p>
        </div>

        <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-light)', borderRadius: '12px', boxShadow: 'var(--shadow-lg)', overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto', position: 'relative' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'center', minWidth: '100%' }}>
              <thead>
                <tr style={{ background: 'var(--bg-subtle)', borderBottom: '2px solid var(--border-medium)' }}>
                  {colHeaders.map(h => h === 'Staff' ? (
                    <th key={h} style={{ padding: '12px 12px', fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, whiteSpace: 'nowrap', textAlign: 'left', cursor: 'pointer', userSelect: 'none', position: 'sticky', top: 0, left: 0, zIndex: 25, background: 'var(--bg-subtle)', borderBottom: '2px solid var(--border-medium)', boxShadow: '2px 0 5px rgba(0,0,0,0.05)' }}
                      onClick={() => setNameSort(nameSort === 'asc' ? 'desc' : 'asc')}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        Staff
                        {nameSort === 'asc'
                          ? <ChevronUp size={12} style={{ opacity: 0.7 }} />
                          : <ChevronDown size={12} style={{ opacity: 0.7 }} />}
                      </span>
                    </th>
                  ) : (
                    <th key={h} style={{ padding: '12px 8px', fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 700, whiteSpace: 'nowrap', position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-subtle)', borderBottom: '2px solid var(--border-medium)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortedStaff.map(s => {
                  const row = payroll[s.id]; if (!row) return null
                  const finalSalary = calculateFinalSalary(s, row, waivedStaff[s.id])
                  const staffPayments = (payments[s.id] || [])
                  const paid = staffPayments.reduce((acc, p) => acc + Number(p.amount_paid || p.amount || 0), 0)
                  const rem = finalSalary - paid

                  const base = Number(s.base_salary) || 0
                  const perDay = Math.round(base / 30)

                  const autoUnpaid = Math.max(0, (Number(row.absent_days) || 0) - 4)
                  const waived = Number(row.waived_unpaid_days) || 0
                  const finalUnpaidDays = Math.max(0, autoUnpaid - waived)

                  return (
                    <tr key={s.id} style={{ borderBottom: '1px solid var(--border-light)' }}>
                      <td style={{ padding: '10px 12px', textAlign: 'left', position: 'sticky', left: 0, zIndex: 15, background: 'var(--bg-surface)', boxShadow: '2px 0 5px rgba(0,0,0,0.05)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{
                            width: '38px',
                            height: '38px',
                            borderRadius: '50%',
                            overflow: 'hidden',
                            border: '2px solid #8B5E3C',
                            boxShadow: '0 2px 5px rgba(0,0,0,0.1)',
                            background: '#FAF7F2',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0
                          }}>
                            {s.photo_url ? (
                              <img
                                src={s.photo_url}
                                alt={s.name}
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                onError={(e) => {
                                  e.target.style.display = 'none';
                                  if (e.target.nextSibling) e.target.nextSibling.style.display = 'flex';
                                }}
                              />
                            ) : null}
                            <div style={{
                              display: s.photo_url ? 'none' : 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: '100%',
                              height: '100%',
                              background: 'linear-gradient(135deg, #6B3A2A 0%, #8B5E3C 100%)',
                              color: 'white',
                              fontWeight: 700,
                              fontSize: '14px'
                            }}>
                              {s.name?.charAt(0)?.toUpperCase() || 'S'}
                            </div>
                          </div>
                          <div>
                            <p style={{ fontWeight: 700, fontSize: '13px', margin: 0, color: 'var(--text-primary)' }}>{s.name}</p>
                            <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '2px 0 0 0' }}>{s.designation}</p>
                            {Number(row.present_days) > 0 && <p style={{ fontSize: '11px', color: '#34D399', marginTop: '3px', fontWeight: 600 }}>Present: {row.present_days}d</p>}
                            {Number(row.late_days) > 0 && <p style={{ fontSize: '11px', color: '#FBBF24', marginTop: '3px', fontWeight: 600 }}>Late: {row.late_days}d</p>}
                            {Number(row.absent_days) > 0 && <p style={{ fontSize: '11px', color: '#F87171', marginTop: '3px', fontWeight: 600 }}>Off/Absent: {row.absent_days}d</p>}
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '10px 8px' }}>
                        {editingSalary === s.id ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'center' }}>
                            <input type="number" autoFocus value={salaryInput} onChange={e => setSalaryInput(e.target.value)}
                              style={{ width: '80px', padding: '4px 6px', fontSize: '12px', borderRadius: '6px', border: '1px solid var(--border-medium)', background: 'var(--bg-surface)', color: 'var(--text-primary)', textAlign: 'center', outline: 'none' }}
                              onKeyDown={e => { if (e.key === 'Enter') saveSalary(s.id); if (e.key === 'Escape') setEditingSalary(null) }}
                            />
                            <div style={{ display: 'flex', gap: '4px' }}>
                              <button onClick={() => saveSalary(s.id)} style={{ fontSize: '10px', padding: '2px 7px', background: '#10B981', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 700 }}>✓</button>
                              <button onClick={() => setEditingSalary(null)} style={{ fontSize: '10px', padding: '2px 7px', background: '#374151', color: '#9CA3AF', border: 'none', borderRadius: '4px', cursor: 'pointer' }}>✕</button>
                            </div>
                          </div>
                        ) : (
                          <div onDoubleClick={() => { setEditingSalary(s.id); setSalaryInput(base) }} style={{ cursor: 'pointer' }} title="Double-click to edit salary">
                            <div style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '13px' }}>৳{base.toLocaleString()}</div>
                            <div style={{ fontSize: '9px', color: 'var(--text-muted)', marginTop: '1px' }}>✎ edit</div>
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px 8px' }}>
                        <input
                          type="number"
                          style={inputStyle}
                          value={row.overtime_hours ?? ''}
                          onChange={e => handleInput(s.id, 'overtime_hours', e.target.value)}
                          onBlur={() => flushSave(s.id)}
                          onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                        />
                        {row.overtime_manual && (
                          <p style={{ fontSize: '10px', color: '#fa7b17', marginTop: '2px', fontWeight: 600 }}>Manual</p>
                        )}
                        {row.overtime_manual && (
                          <button
                            onClick={() => {
                              const autoHours = row.overtime_auto_hours || 0
                              const autoPay = Math.round(row.overtime_auto_pay || 0)
                              const updatedRow = {
                                ...row,
                                overtime_hours: autoHours,
                                overtime_pay: autoPay,
                                overtime_manual: false
                              }
                              setPayroll(prev => ({ ...prev, [s.id]: updatedRow }))
                              payrollRef.current[s.id] = updatedRow
                              saveStaffPayroll(s.id, { overrideRow: updatedRow })
                            }}
                            style={{
                              color: '#94A3B8', background: 'none', border: 'none',
                              cursor: 'pointer', padding: 0, marginTop: '2px', textDecoration: 'underline'
                            }}
                          >Reset</button>
                        )}
                        {Number(row.overtime_pay) > 0 && <p style={{ fontSize: '10px', color: '#34D399', margin: '2px 0 0 0', fontWeight: 700 }}>+৳{Math.round(Number(row.overtime_pay)).toLocaleString()}</p>}
                      </td>
                      <td style={{ padding: '12px 8px' }}>
                        <input
                          type="number"
                          style={inputStyle}
                          value={row.service_charge ?? ''}
                          onChange={e => handleInput(s.id, 'service_charge', e.target.value)}
                          onBlur={() => flushSave(s.id)}
                          onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                        />
                      </td>
                      <td style={{ padding: '12px 8px' }}>
                        <input
                          type="number"
                          style={inputStyle}
                          value={row.bonus ?? ''}
                          onChange={e => handleInput(s.id, 'bonus', e.target.value)}
                          onBlur={() => flushSave(s.id)}
                          onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                        />
                      </td>
                      <td style={{ padding: '14px 8px' }}>
                        <input
                          type="number"
                          style={inputStyle}
                          value={row.lunch_dinner ?? ''}
                          onChange={e => handleInput(s.id, 'lunch_dinner', e.target.value)}
                          onBlur={() => flushSave(s.id)}
                          onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                        />
                        <p style={{ fontSize: '10px', color: '#64748B', margin: '3px 0 0' }}>
                          {(row.present_days || (Number(row.night_days || 0) + Number(row.morning_days || 0)))}d × ৳140{Number(row.late_days) > 0 ? ` (inc. ${row.late_days}d late)` : ''}
                        </p>
                        {row.lunch_dinner_manual && (
                          <p style={{ fontSize: '10px', color: '#FBBF24', margin: '2px 0 0', fontWeight: 600 }}>
                            Manual
                          </p>
                        )}
                        {row.lunch_dinner_manual && (
                          <button
                            onClick={() => {
                              const autoFood = row.lunch_dinner_auto || 0
                              const updatedRow = {
                                ...row,
                                lunch_dinner: autoFood,
                                lunch_dinner_manual: false
                              }
                              setPayroll(prev => ({ ...prev, [s.id]: updatedRow }))
                              payrollRef.current[s.id] = updatedRow
                              saveStaffPayroll(s.id, { overrideRow: updatedRow })
                            }}
                            style={{
                              fontSize: '10px', color: '#94A3B8',
                              background: 'none', border: 'none',
                              cursor: 'pointer', padding: 0,
                              marginTop: '2px', textDecoration: 'underline'
                            }}
                          >
                            Reset
                          </button>
                        )}
                      </td>

                      <td style={{ padding: '12px 8px' }}>
                        <input
                          type="number"
                          style={{ ...inputStyle, color: '#F87171' }}
                          value={row.advance_taken ?? ''}
                          onChange={e => handleInput(s.id, 'advance_taken', e.target.value)}
                          onBlur={() => flushSave(s.id)}
                          onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                        />
                      </td>
                      <td style={{ padding: '12px 8px' }}>
                        <input
                          type="number"
                          style={{ ...inputStyle, color: '#F87171' }}
                          value={row.others_taken ?? ''}
                          onChange={e => handleInput(s.id, 'others_taken', e.target.value)}
                          onBlur={() => flushSave(s.id)}
                          onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                        />
                      </td>

                      <td style={{ padding: '14px 8px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'center' }}>
                          <p style={{ margin: 0, fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 600 }}>
                            Auto: <span style={{ color: '#F87171' }}>{autoUnpaid}d</span> <span style={{ opacity: 0.8 }}>(-৳{(autoUnpaid * perDay).toLocaleString()})</span>
                          </p>
                          
                          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '2px', alignItems: 'center' }}>
                            <label style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Waive</label>
                            <input
                              type="number"
                              min="0"
                              style={inputStyle}
                              value={row.waived_unpaid_days || ''}
                              placeholder="0"
                              onChange={e => handleInput(s.id, 'waived_unpaid_days', e.target.value)}
                              onBlur={() => flushSave(s.id)}
                              onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                            />
                          </div>
 
                          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '2px', alignItems: 'center' }}>
                            <label style={{ fontSize: '10px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Override</label>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', width: '100%' }}>
                              <input
                                type="number"
                                min="0"
                                style={inputStyle}
                                placeholder="Auto"
                                value={row.manual_unpaid_days ?? ''}
                                onChange={e => handleInput(s.id, 'manual_unpaid_days', e.target.value === '' ? null : Number(e.target.value))}
                                onBlur={() => flushSave(s.id)}
                                onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                              />
                              {row.manual_unpaid_days !== null && (
                                <button
                                  onClick={() => {
                                    const updatedRow = {
                                      ...row,
                                      manual_unpaid_days: null
                                    }
                                    setPayroll(prev => ({ ...prev, [s.id]: updatedRow }))
                                    payrollRef.current[s.id] = updatedRow
                                    saveStaffPayroll(s.id, { overrideRow: updatedRow })
                                  }}
                                  style={{ fontSize: '10px', color: '#F87171', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
                                >Reset</button>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td style={{ padding: '14px 8px' }}>
                        {Number(row.late_days) > 0 ? (
                          <div>
                            <p style={{ fontSize: '12px', color: '#FBBF24', fontWeight: 700, margin: 0 }}>{row.late_days} late</p>
                            <p style={{ fontSize: '10px', color: '#F87171', marginTop: '2px', textDecoration: waivedStaff[s.id] ? 'line-through' : 'none' }}>-৳{Number(row.late_deduction).toLocaleString()}</p>
                            <button
                              onClick={() => {
                                const newWaived = !waivedStaff[s.id]
                                setWaivedStaff(prev => ({ ...prev, [s.id]: newWaived }))
                                waivedRef.current[s.id] = newWaived
                                saveStaffPayroll(s.id, { overrideWaived: newWaived })
                              }}
                              style={{ padding: '2px 6px', fontSize: '10px', borderRadius: '4px', border: 'none', cursor: 'pointer', background: waivedStaff[s.id] ? '#0D2B1A' : '#1C1500', color: waivedStaff[s.id] ? '#34D399' : '#D4A017' }}
                            >
                              {waivedStaff[s.id] ? 'Waived' : 'Waive'}
                            </button>
                          </div>
                        ) : '—'}
                      </td>
                      <td style={{ padding: '14px 8px' }}>
                        {Number(row.penalty_percent) > 0 ? (
                          <div>
                            <p style={{ fontSize: '12px', color: '#EF4444', fontWeight: 800, margin: 0 }}>
                              -{row.penalty_percent}% Cut
                            </p>
                            <p style={{ fontSize: '11px', color: '#F87171', marginTop: '2px', fontWeight: 700 }}>
                              -৳{Math.round(Math.max(0, base + (row.overtime_pay || 0) + Number(row.service_charge || 0) + Number(row.bonus || 0) + Number(row.lunch_dinner || 0) + Number(row.morning_food || 0) + Number(row.miscellaneous || 0) - Number(row.advance_taken || 0) - Number(row.others_taken || 0) - (finalUnpaidDays * perDay) - (waivedStaff[s.id] ? 0 : Number(row.late_deduction || 0))) * (Number(row.penalty_percent) / 100)).toLocaleString()}
                            </p>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: '12px 8px' }}>
                        <input
                          type="number"
                          style={inputStyle}
                          value={row.miscellaneous ?? ''}
                          onChange={e => handleInput(s.id, 'miscellaneous', e.target.value)}
                          onBlur={() => flushSave(s.id)}
                          onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }}
                        />
                      </td>
                      <td style={{ padding: '12px 8px', fontWeight: 800, color: '#34D399', fontSize: '14px' }}>৳{finalSalary.toLocaleString()}</td>
                      <td style={{ padding: '12px 8px', position: 'relative' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '6px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 700, color: '#34D399' }}>Paid: ৳{paid.toLocaleString()}</span>
                          {rem > 0 && <span style={{ fontSize: '10px', fontWeight: 600, color: '#F87171' }}>Due: ৳{rem.toLocaleString()}</span>}
                        </div>
                        <div style={{ display: 'flex', gap: '4px', justifyContent: 'center' }}>
                          <button onClick={() => setShowPaymentForm(s.id)} style={{ padding: '5px', borderRadius: '4px', background: '#10B981', color: '#fff', border: 'none', cursor: 'pointer' }}><Plus size={14} /></button>
                          <button onClick={() => setShowHistory(showHistory === s.id ? null : s.id)} style={{ padding: '5px', borderRadius: '4px', background: '#1C2233', color: '#94A3B8', border: 'none', cursor: 'pointer' }} title="Payment History"><History size={14} /></button>
                          <button onClick={() => setPrintData({ staff: s, payroll: { ...row, final_salary: finalSalary, is_paid: paid >= finalSalary, is_waived: waivedStaff[s.id] }, month: months[month - 1], year })} style={{ padding: '5px', borderRadius: '4px', background: '#1C2233', color: '#94A3B8', border: 'none', cursor: 'pointer' }}><Printer size={14} /></button>
                          <button onClick={() => deletePayrollEntry(s.id)} style={{ padding: '5px', borderRadius: '4px', background: '#2D1515', color: '#F87171', border: 'none', cursor: 'pointer' }}><Trash2 size={14} /></button>
                        </div>

                        {staffPayments.length > 0 && (
                          <div style={{ 
                            display: showHistory === s.id ? 'block' : 'none',
                            position: 'absolute', 
                            right: '10px', 
                            top: 'calc(100% + 4px)',
                            background: '#1C2233', 
                            border: '1px solid #2D3A52', 
                            padding: '12px', 
                            borderRadius: '10px', 
                            boxShadow: '0 10px 25px rgba(0,0,0,0.5)', 
                            zIndex: 101, 
                            width: '240px', 
                            textAlign: 'left' 
                          }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                              <h4 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#E2E8F0' }}>Payment History</h4>
                              <button onClick={() => setShowHistory(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}><X size={14} /></button>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxH: '200px', overflowY: 'auto' }}>
                              {staffPayments.map(p => (
                                <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', padding: '8px', background: '#252F45', borderRadius: '6px', border: '1px solid #2D3A52' }}>
                                  <div>
                                    <div style={{ fontWeight: 700, color: '#E2E8F0' }}>৳{Number(p.amount_paid || p.amount || 0).toLocaleString()}</div>
                                    <div style={{ color: '#64748B', fontSize: '10px' }}>{new Date(p.payment_date).toLocaleDateString()}</div>
                                    {p.notes && <div style={{ color: '#94A3B8', fontSize: '9px', marginTop: '2px' }}>{p.notes}</div>}
                                  </div>
                                  <button onClick={() => deletePayment(p.id)} style={{ color: '#EF4444', background: 'none', border: 'none', cursor: 'pointer' }}><Trash2 size={12} /></button>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {showPaymentForm === s.id && (
                          <div style={{ position: 'absolute', right: '10px', top: 'calc(100% + 4px)', background: '#1C2233', border: '1px solid #2D3A52', padding: '12px', borderRadius: '10px', boxShadow: '0 10px 25px rgba(0,0,0,0.5)', zIndex: 100, width: '220px', textAlign: 'left' }}>
                            <h4 style={{ margin: '0 0 10px 0', fontSize: '12px', fontWeight: 700, color: '#E2E8F0' }}>Record Payment</h4>
                            <input type="number" className="input" placeholder="Amount" value={paymentForm.amount} onChange={e => setPaymentForm({ ...paymentForm, amount: e.target.value })} style={{ marginBottom: '8px' }} />
                            <input type="date" className="input" value={paymentForm.date} onChange={e => setPaymentForm({ ...paymentForm, date: e.target.value })} style={{ marginBottom: '10px' }} />
                            <button onClick={() => savePayment(s.id)} style={{ width: '100%', padding: '8px', background: '#10B981', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 700, cursor: 'pointer' }}>Confirm</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </main>
      {printData && <PaySlip data={printData} onClose={() => setPrintData(null)} />}
      {showCalculator && staff.length > 0 && (
        <PayrollCalculator
          staff={staff}
          payroll={payroll}
          waivedStaff={waivedStaff}
          month={month}
          year={year}
          monthName={months[month - 1]}
          onClose={() => setShowCalculator(false)}
          onApply={(staffId, sandboxValues) => {
            let updated
            setPayroll(prev => {
              updated = { ...prev[staffId], ...sandboxValues }
              if (Number(updated.lunch_dinner) !== Number(updated.lunch_dinner_auto)) {
                updated.lunch_dinner_manual = true;
              } else {
                updated.lunch_dinner_manual = false;
              }
              return { ...prev, [staffId]: updated }
            })
            if (payrollRef.current[staffId]) {
              payrollRef.current[staffId] = updated || { ...payrollRef.current[staffId], ...sandboxValues }
            }
            saveStaffPayroll(staffId, { overrideRow: updated, silent: false })
            setShowCalculator(false)
          }}
        />
      )}
      <style jsx>{`.input { width: 100%; padding: 8px; border: 1px solid var(--border-medium); border-radius: 6px; font-size: 13px; outline: none; background: var(--bg-surface); color: var(--text-primary); transition: all 0.15s ease; }`}</style>
    </div>
  )
}