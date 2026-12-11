
'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '../../../lib/supabase'
import Navbar from '../../../components/Navbar'
import Modal from '../../../components/Modal'
import { useToast } from '../../../components/Toast'
import Link from 'next/link'
import { Users, Plus, UserX, UserCheck, Trash2, QrCode, Wifi, Radio, User, Camera, Calendar, CalendarOff, Key, Lock, Edit2, ArrowUpDown, Check } from 'lucide-react'

export default function StaffDirectory() {
  const router = useRouter()
  const { addToast } = useToast()
  const [staff, setStaff] = useState([])
  const [filter, setFilter] = useState('all')
  const [showAddForm, setShowAddForm] = useState(false)
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({
    name: '', designation: '', contract_type: 'full_time',
    base_salary: '', join_date: new Date().toISOString().split('T')[0],
    emergency_contact: '', emergency_phone: '', notes: '',
    serial: 999, email: '', employee_id: '',
    shift_start: '10:00', weekly_off: 'Friday', grace_minutes: 15, is_rostered: true,
    department: 'front', rfid_code: '',
    nid: '', blood_group: '', photo_url: ''
  })
  const [selectedCardStaff, setSelectedCardStaff] = useState(null)
  const [editingStaff, setEditingStaff] = useState(null)
  const [isSorting, setIsSorting] = useState(false)
  const [tempSerials, setTempSerials] = useState({})
  
  // Staff Passcode / Credentials Modal States
  const [credModalStaff, setCredModalStaff] = useState(null)
  const [credPassword, setCredPassword] = useState('')
  const [credUsername, setCredUsername] = useState('')
  const [savingCreds, setSavingCreds] = useState(false)
  
  // Image Adjustment States
  const [photoZoom, setPhotoZoom] = useState(100)
  const [photoOffsetX, setPhotoOffsetX] = useState(0)
  const [photoOffsetY, setPhotoOffsetY] = useState(0)
  const [photoFit, setPhotoFit] = useState('cover')
  const [pdfLoading, setPdfLoading] = useState(false)

  async function downloadPdfCard() {
    if (!selectedCardStaff) return
    const cardEl = document.getElementById('printable-id-card')
    if (!cardEl) return

    setPdfLoading(true)
    try {
      const html2canvas = (await import('html2canvas')).default
      const { jsPDF } = await import('jspdf')

      const canvas = await html2canvas(cardEl, {
        scale: 4, // 300 DPI ultra sharpness
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#FFFFFF',
        logging: false
      })

      const imgData = canvas.toDataURL('image/png', 1.0)
      // Custom ID Card dimensions: 5.5 inches (breadth) x 8.5 inches (height)
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'in',
        format: [5.5, 8.5]
      })

      pdf.addImage(imgData, 'PNG', 0, 0, 5.5, 8.5, undefined, 'FAST')
      const fileName = `${(selectedCardStaff.name || 'Staff').replace(/\s+/g, '_')}_ID_Card_5.5x8.5in.pdf`
      pdf.save(fileName)
      addToast('ID Card PDF downloaded (5.5″ × 8.5″)!', 'success')
    } catch (err) {
      console.error('PDF download error:', err)
      addToast('Failed to generate PDF', 'error')
    } finally {
      setPdfLoading(false)
    }
  }

  async function handleSaveCredentials() {
    if (!credPassword || credPassword.length < 4) {
      addToast('Passcode must be at least 4 characters', 'error')
      return
    }
    setSavingCreds(true)
    try {
      const res = await fetch('/api/staff/set-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staff_id: credModalStaff.id,
          username: credUsername.trim(),
          password: credPassword.trim()
        })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to save passcode')

      addToast(`Portal passcode saved for ${credModalStaff.name}!`, 'success')
      setCredModalStaff(null)
      setCredPassword('')
      setCredUsername('')
    } catch (err) {
      addToast(err.message, 'error')
    } finally {
      setSavingCreds(false)
    }
  }

    useEffect(() => {
    const token = localStorage.getItem('cc_token')
    const role = localStorage.getItem('cc_role')
    if (!token || (role !== 'admin' && role !== 'sub_admin')) {
      router.replace('/')
      return
    }
     fetchStaff() }, [])

  async function fetchStaff() {
    try {
      setLoading(true)
      const res = await fetch(`/api/staff?t=${Date.now()}`)
      if (res.ok) {
        const body = await res.json()
        if (body.data) {
          setStaff(body.data)
          return
        }
      }
      // Fallback to direct Supabase query
      const { data, error } = await supabase.from('staff').select('*').order('serial', { ascending: true }).order('name', { ascending: true })
      if (error) throw error
      setStaff(data || [])
    } catch (err) {
      console.error('Error loading staff:', err)
      addToast('Error loading staff: ' + (err.message || 'Server error'), 'error')
    } finally {
      setLoading(false)
    }
  }

  async function handleAddStaff() {
    if (!form.name || !form.designation || !form.base_salary) {
      return addToast('Please fill required fields', 'error')
    }
    try {
      // Custom or auto generate CC-001 format ID
      const nextNum = (staff.length || 0) + 1
      const empId = form.employee_id.trim() || `CC-${String(nextNum).padStart(3, '0')}`

      const staffPayload = {
        name: form.name,
        designation: form.designation,
        contract_type: form.contract_type,
        base_salary: parseFloat(form.base_salary) || 0,
        join_date: form.join_date,
        emergency_contact: form.emergency_contact,
        emergency_phone: form.emergency_phone,
        notes: form.notes,
        serial: parseInt(form.serial) || 999,
        email: form.email || null,
        employee_id: empId,
        shift_start: form.shift_start || '10:00',
        weekly_off: form.weekly_off || 'Friday',
        grace_minutes: parseInt(form.grace_minutes) || 15,
        is_rostered: form.is_rostered !== false,
        department: form.department || 'front',
        rfid_code: form.rfid_code ? form.rfid_code.trim() : null,
        nid: form.nid,
        blood_group: form.blood_group,
        photo_url: form.photo_url
      }

      let { data, error } = await supabase.from('staff').insert([staffPayload]).select()

      if (error && error.message?.includes('email')) {
        const { email: _email, ...fallbackPayload } = staffPayload
        const retry = await supabase.from('staff').insert([fallbackPayload]).select()
        data = retry.data
        error = retry.error
      }

      if (error) throw error

      if (data && data.length > 0) {
        await supabase.from('leave_balance').insert([{
          staff_id: data[0].id,
          year: new Date().getFullYear()
        }])
        setSelectedCardStaff(data[0])
      }

      addToast(`Staff member added! ID: ${empId}`, 'success')
      setShowAddForm(false)
      setForm({
        name: '', designation: '', contract_type: 'full_time',
        base_salary: '', join_date: new Date().toISOString().split('T')[0],
        emergency_contact: '', emergency_phone: '', notes: '',
        serial: 999, email: '', employee_id: '',
        shift_start: '10:00', weekly_off: 'Friday', grace_minutes: 15, is_rostered: true,
        department: 'front', rfid_code: '',
        nid: '', blood_group: '', photo_url: ''
      })
      fetchStaff()
    } catch (err) {
      addToast(err.message || 'Error adding staff', 'error')
    }
  }

  async function handleUpdateStaff() {
    if (!editingStaff || !editingStaff.id) return
    try {
      const updatePayload = {
        name: editingStaff.name,
        employee_id: editingStaff.employee_id,
        designation: editingStaff.designation,
        email: editingStaff.email || null,
        shift_start: editingStaff.shift_start || '10:00',
        weekly_off: editingStaff.weekly_off || 'Friday',
        grace_minutes: parseInt(editingStaff.grace_minutes) || 15,
        is_rostered: editingStaff.is_rostered !== false,
        department: editingStaff.department || 'front',
        rfid_code: editingStaff.rfid_code ? editingStaff.rfid_code.trim() : null,
        base_salary: parseFloat(editingStaff.base_salary) || 0,
        nid: editingStaff.nid || null,
        blood_group: editingStaff.blood_group || null,
        photo_url: editingStaff.photo_url || null,
        emergency_contact: editingStaff.emergency_contact || null,
        emergency_phone: editingStaff.emergency_phone || null
      }

      let { error } = await supabase
        .from('staff')
        .update(updatePayload)
        .eq('id', editingStaff.id)

      if (error && error.message?.includes('email')) {
        const { email: _email, ...fallbackUpdate } = updatePayload
        const retry = await supabase.from('staff').update(fallbackUpdate).eq('id', editingStaff.id)
        error = retry.error
      }

      if (error) throw error

      addToast('Staff details updated successfully', 'success')
      setEditingStaff(null)
      fetchStaff()
    } catch (err) {
      addToast('Error updating staff: ' + err.message, 'error')
    }
  }

  async function toggleStatus(id, currentStatus) {
    try {
      const { error } = await supabase
        .from('staff')
        .update({ is_active: !currentStatus })
        .eq('id', id)
      if (error) throw error
      fetchStaff()
    } catch (err) {
      addToast('Error updating status', 'error')
    }
  }

  async function toggleRostered(id, currentRostered) {
    try {
      const { error } = await supabase
        .from('staff')
        .update({ is_rostered: !currentRostered })
        .eq('id', id)
      if (error) throw error
      fetchStaff()
    } catch (err) {
      addToast('Error updating roster status', 'error')
    }
  }

  async function deleteStaff(id, name) {
    if (!confirm(`Are you sure you want to permanently DELETE ${name}? This will remove all their records.`)) return
    try {
      const { error } = await supabase.from('staff').delete().eq('id', id)
      if (error) throw error
      addToast('Staff member deleted permanently', 'success')
      fetchStaff()
    } catch (err) {
      addToast('Error deleting staff: ' + err.message, 'error')
    }
  }

  async function handleSaveSerials() {
    try {
      setLoading(true)
      const updates = Object.entries(tempSerials).map(([id, serial]) => ({
        id,
        serial: parseInt(serial) || 999
      }))

      for (const update of updates) {
        const { error } = await supabase
          .from('staff')
          .update({ serial: update.serial })
          .eq('id', update.id)
        if (error) throw error
      }

      addToast('Staff ordering updated', 'success')
      setIsSorting(false)
      setTempSerials({})
      fetchStaff()
    } catch (err) {
      addToast('Error updating order: ' + err.message, 'error')
    } finally {
      setLoading(false)
    }
  }

  const filteredStaff = staff.filter(s => {
    if (filter === 'active') return s.is_active
    if (filter === 'inactive') return !s.is_active
    return true
  })

  return (
    <div className="hr-theme">
      <main style={{ maxWidth: '1152px', margin: '0 auto', padding: '32px 24px 60px' }}>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '24px' }}>
          <div>
            <h1 style={{ fontSize: '32px', color: 'var(--text-primary)' }}>Staff Directory</h1>
            <p style={{ color: 'var(--text-muted)', marginTop: '4px' }}>Manage your Crown Coffee team</p>
          </div>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
            <button
              onClick={() => {
                if (isSorting) {
                  handleSaveSerials()
                } else {
                  const initial = {}
                  staff.forEach(s => initial[s.id] = s.serial || 999)
                  setTempSerials(initial)
                  setIsSorting(true)
                }
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '9px 16px',
                borderRadius: '8px',
                background: isSorting ? '#10B981' : 'var(--bg-surface)',
                border: `1.5px solid ${isSorting ? '#059669' : 'var(--border-medium)'}`,
                color: isSorting ? '#ffffff' : 'var(--text-secondary)',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: isSorting ? '0 2px 8px rgba(16, 185, 129, 0.25)' : '0 1px 2px rgba(0,0,0,0.04)',
                transition: 'all 0.18s ease'
              }}
            >
              {isSorting ? <Check size={15} /> : <ArrowUpDown size={15} />}
              {isSorting ? 'Save Ordering' : 'Adjust Serials'}
            </button>
            {isSorting && (
              <button
                onClick={() => {
                  setIsSorting(false)
                  setTempSerials({})
                }}
                style={{
                  padding: '9px 14px',
                  borderRadius: '8px',
                  background: 'var(--bg-surface)',
                  border: '1.5px solid var(--border-medium)',
                  color: 'var(--text-muted)',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
            )}
            <button
              onClick={() => setShowAddForm(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '9px 18px',
                borderRadius: '8px',
                background: 'linear-gradient(135deg, var(--accent-blue), #1D4ED8)',
                border: 'none',
                color: '#ffffff',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(37, 99, 235, 0.28)',
                transition: 'all 0.18s ease'
              }}
            >
              <Plus size={16} /> Add Staff Member
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', marginBottom: '24px' }}>
          {['all', 'active', 'inactive'].map(f => {
            const isActive = filter === f
            return (
              <button
                key={f}
                onClick={() => setFilter(f)}
                style={{
                  padding: '7px 18px',
                  borderRadius: '24px',
                  border: '1.5px solid ' + (isActive ? 'var(--accent-blue)' : 'var(--border-light)'),
                  background: isActive ? 'var(--accent-blue)' : 'var(--bg-surface)',
                  color: isActive ? '#ffffff' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  textTransform: 'capitalize',
                  fontFamily: 'var(--font-body)',
                  fontSize: '13px',
                  fontWeight: isActive ? 700 : 500,
                  boxShadow: isActive ? '0 2px 8px rgba(37, 99, 235, 0.22)' : '0 1px 2px rgba(0, 0, 0, 0.04)',
                  transition: 'all 0.18s ease'
                }}
              >
                {f === 'all' ? 'All (' + staff.length + ')' : f.charAt(0).toUpperCase() + f.slice(1)}
              </button>
            )
          })}
        </div>

        {loading ? (
          <div style={{ padding: '60px', textAlign: 'center' }}>
            <div className="loader"></div>
          </div>
        ) : filteredStaff.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: '60px' }}>
            <Users
              size={40}
              style={{ margin: '0 auto 16px', color: 'var(--text-muted)', opacity: 0.4 }}
            />
            <p style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-body)' }}>
              No staff members found.
            </p>
          </div>
        ) : (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: '20px'
          }}>
            {filteredStaff.map(s => {
              const cardBorderColor = s.is_active ? 'var(--accent-blue)' : 'var(--text-muted)'
              const cardOpacity = s.is_active ? 1 : 0.7
              const statusBg = s.is_active ? '#e6f4ea' : '#fce8e6'
              const statusColor = s.is_active ? '#1e8e3e' : '#d93025'

              return (
                <div
                  key={s.id}
                  className="card"
                  style={{
                    opacity: cardOpacity,
                    borderLeft: '4px solid ' + cardBorderColor
                  }}
                >
                  <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-start' }}>
                    {/* Staff Photo Avatar */}
                    <Link href={`/staff/${s.id}`} style={{ textDecoration: 'none', position: 'relative' }}>
                      <div style={{
                        width: '60px',
                        height: '60px',
                        borderRadius: '50%',
                        overflow: 'hidden',
                        border: '2.5px solid var(--accent-brown, #6B3A2A)',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
                        background: '#FAF7F2',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        cursor: 'pointer'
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
                          fontSize: '18px'
                        }}>
                          {s.name ? s.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() : 'CC'}
                        </div>
                      </div>
                    </Link>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                        <Link href={`/staff/${s.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
                          <h2 style={{
                            fontSize: '20px',
                            marginBottom: '2px',
                            fontFamily: 'var(--font-display)',
                            color: 'var(--text-primary)',
                            cursor: 'pointer',
                            lineHeight: '1.2'
                          }}>
                            {s.name}
                          </h2>
                        </Link>
                        <span style={{
                          fontSize: '11px',
                          padding: '3px 9px',
                          borderRadius: '20px',
                          background: statusBg,
                          color: statusColor,
                          fontWeight: 600,
                          fontFamily: 'var(--font-body)',
                          letterSpacing: '0.05em',
                          whiteSpace: 'nowrap'
                        }}>
                          {s.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>

                      {isSorting ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Serial:</span>
                          <input
                            type="number"
                            className="input"
                            style={{ padding: '2px 8px', width: '70px', fontSize: '12px', height: '28px' }}
                            value={tempSerials[s.id] ?? s.serial ?? 999}
                            onChange={e => setTempSerials({ ...tempSerials, [s.id]: e.target.value })}
                          />
                        </div>
                      ) : (
                        <p style={{
                          fontSize: '11px',
                          textTransform: 'uppercase',
                          letterSpacing: '0.1em',
                          color: 'var(--text-muted)',
                          fontWeight: 600,
                          fontFamily: 'var(--font-body)',
                          marginTop: '2px'
                        }}>
                          {s.designation} {s.serial !== 999 && <span style={{ marginLeft: '8px', opacity: 0.6 }}>#{s.serial}</span>}
                        </p>
                      )}

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                        <span style={{
                          fontSize: '10px',
                          padding: '2px 8px',
                          borderRadius: '12px',
                          background: s.department === 'kitchen' ? '#FFF3E0' : '#E3F2FD',
                          color: s.department === 'kitchen' ? '#E65100' : '#1565C0',
                          fontWeight: 700,
                          textTransform: 'uppercase'
                        }}>
                          {s.department === 'kitchen' ? '🍳 Kitchen Staff' : '☕ Front Staff'}
                        </span>

                        <span style={{
                          fontSize: '10px',
                          padding: '2px 8px',
                          borderRadius: '12px',
                          background: s.rfid_code ? '#E8F5E9' : '#F5F5F5',
                          color: s.rfid_code ? '#2E7D32' : '#757575',
                          fontWeight: 600
                        }}>
                          💳 {s.rfid_code ? `RFID: ${s.rfid_code}` : 'No RFID'}
                        </span>

                        {s.is_rostered === false && (
                          <span style={{ fontSize: '10px', color: '#9E9E9E', fontStyle: 'italic' }}>
                            (Unrostered)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div style={{ margin: '16px 0', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Base Salary</span>
                      <span style={{ fontWeight: 600, color: 'var(--accent-blue)' }}>
                        ৳{s.base_salary?.toLocaleString()}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Per Day</span>
                      <span style={{ fontWeight: 500, color: 'var(--text-secondary)' }}>
                        ৳{Math.round(s.base_salary / 30).toLocaleString()}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Joined</span>
                      <span style={{ fontWeight: 500, color: 'var(--text-secondary)' }}>
                        {s.join_date
                          ? new Date(s.join_date).toLocaleDateString('en-GB', {
                            day: 'numeric', month: 'short', year: 'numeric'
                          })
                          : 'N/A'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px' }}>
                      <span style={{ color: 'var(--text-muted)' }}>Contract</span>
                      <span style={{ fontWeight: 500, color: 'var(--text-secondary)', textTransform: 'capitalize' }}>
                        {s.contract_type?.replace('_', ' ')}
                      </span>
                    </div>
                  </div>

                  {/* Action Section: Professional 2-Tier Layout */}
                  <div style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    paddingTop: '16px',
                    marginTop: 'auto',
                    borderTop: '1px solid var(--border-light)'
                  }}>
                    {/* Primary Row: View Profile & Edit Staff (Balanced 50/50 Grid) */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <Link
                        href={`/staff/${s.id}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                          padding: '8px 12px',
                          background: 'linear-gradient(135deg, #5A2810 0%, #7C3A1E 100%)',
                          border: 'none',
                          borderRadius: '8px',
                          color: '#ffffff',
                          fontSize: '13px',
                          fontWeight: 600,
                          textDecoration: 'none',
                          boxShadow: '0 2px 6px rgba(90, 40, 16, 0.18)',
                          transition: 'all 0.18s ease',
                          cursor: 'pointer'
                        }}
                        onMouseEnter={e => {
                          e.currentTarget.style.transform = 'translateY(-1px)'
                          e.currentTarget.style.boxShadow = '0 4px 12px rgba(90, 40, 16, 0.28)'
                        }}
                        onMouseLeave={e => {
                          e.currentTarget.style.transform = 'translateY(0)'
                          e.currentTarget.style.boxShadow = '0 2px 6px rgba(90, 40, 16, 0.18)'
                        }}
                      >
                        <User size={14} /> Profile
                      </Link>

                      <button
                        onClick={() => setEditingStaff({ ...s })}
                        title="Edit Staff Member Details"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                          padding: '8px 12px',
                          background: 'var(--bg-surface)',
                          border: '1px solid var(--border-medium)',
                          borderRadius: '8px',
                          color: 'var(--text-primary)',
                          fontSize: '13px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          transition: 'all 0.18s ease'
                        }}
                        onMouseEnter={e => {
                          e.currentTarget.style.borderColor = 'var(--accent-blue)'
                          e.currentTarget.style.color = 'var(--accent-blue)'
                          e.currentTarget.style.background = 'var(--bg-subtle)'
                          e.currentTarget.style.transform = 'translateY(-1px)'
                        }}
                        onMouseLeave={e => {
                          e.currentTarget.style.borderColor = 'var(--border-medium)'
                          e.currentTarget.style.color = 'var(--text-primary)'
                          e.currentTarget.style.background = 'var(--bg-surface)'
                          e.currentTarget.style.transform = 'translateY(0)'
                        }}
                      >
                        <Edit2 size={13} /> Edit
                      </button>
                    </div>

                    {/* Secondary Row: Quick Tools (ID Card, Passcode) + Controls */}
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <button
                        onClick={() => setSelectedCardStaff(s)}
                        title="Generate ID Card & QR Sticker"
                        style={{
                          flex: 1,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '5px',
                          height: '32px',
                          padding: '0 8px',
                          background: 'var(--bg-subtle)',
                          border: '1px solid var(--border-light)',
                          borderRadius: '7px',
                          color: 'var(--text-secondary)',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          transition: 'all 0.15s ease'
                        }}
                        onMouseEnter={e => {
                          e.currentTarget.style.borderColor = 'var(--accent-brown)'
                          e.currentTarget.style.color = 'var(--accent-brown)'
                          e.currentTarget.style.background = 'var(--bg-surface)'
                        }}
                        onMouseLeave={e => {
                          e.currentTarget.style.borderColor = 'var(--border-light)'
                          e.currentTarget.style.color = 'var(--text-secondary)'
                          e.currentTarget.style.background = 'var(--bg-subtle)'
                        }}
                      >
                        <QrCode size={13} style={{ color: 'var(--accent-brown)' }} /> ID Card
                      </button>

                      <button
                        onClick={() => {
                          setCredModalStaff(s)
                          setCredPassword('')
                          setCredUsername(s.employee_id || (s.email ? s.email.split('@')[0] : s.name.toLowerCase().replace(/[^a-z0-9]/g, '')))
                        }}
                        title="Set or Update Staff Portal Login Passcode"
                        style={{
                          flex: 1,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '5px',
                          height: '32px',
                          padding: '0 8px',
                          background: 'var(--bg-subtle)',
                          border: '1px solid var(--border-light)',
                          borderRadius: '7px',
                          color: 'var(--text-secondary)',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          transition: 'all 0.15s ease'
                        }}
                        onMouseEnter={e => {
                          e.currentTarget.style.borderColor = '#10B981'
                          e.currentTarget.style.color = '#059669'
                          e.currentTarget.style.background = 'var(--bg-surface)'
                        }}
                        onMouseLeave={e => {
                          e.currentTarget.style.borderColor = 'var(--border-light)'
                          e.currentTarget.style.color = 'var(--text-secondary)'
                          e.currentTarget.style.background = 'var(--bg-subtle)'
                        }}
                      >
                        <Key size={13} style={{ color: '#059669' }} /> Passcode
                      </button>

                      <div style={{ width: '1px', height: '18px', background: 'var(--border-light)', margin: '0 1px' }} />

                      {/* Roster Toggle */}
                      <button
                        onClick={() => toggleRostered(s.id, s.is_rostered !== false)}
                        title={s.is_rostered !== false ? 'Active in Duty Roster (Click to exclude)' : 'Excluded from Roster (Click to include)'}
                        style={{
                          width: '32px',
                          height: '32px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: s.is_rostered !== false ? 'rgba(37, 99, 235, 0.08)' : 'var(--bg-subtle)',
                          border: `1px solid ${s.is_rostered !== false ? 'rgba(37, 99, 235, 0.25)' : 'var(--border-light)'}`,
                          borderRadius: '7px',
                          color: s.is_rostered !== false ? 'var(--accent-blue)' : 'var(--text-muted)',
                          cursor: 'pointer',
                          flexShrink: 0,
                          transition: 'all 0.15s ease'
                        }}
                        onMouseEnter={e => {
                          e.currentTarget.style.transform = 'scale(1.06)'
                        }}
                        onMouseLeave={e => {
                          e.currentTarget.style.transform = 'scale(1)'
                        }}
                      >
                        {s.is_rostered !== false ? <Calendar size={14} /> : <CalendarOff size={14} />}
                      </button>

                      {/* Active Status Toggle */}
                      <button
                        onClick={() => toggleStatus(s.id, s.is_active)}
                        title={s.is_active ? 'Active Employee (Click to deactivate)' : 'Inactive (Click to activate)'}
                        style={{
                          width: '32px',
                          height: '32px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: s.is_active ? 'rgba(16, 185, 129, 0.08)' : 'rgba(239, 68, 68, 0.08)',
                          border: `1px solid ${s.is_active ? 'rgba(16, 185, 129, 0.25)' : 'rgba(239, 68, 68, 0.2)'}`,
                          borderRadius: '7px',
                          color: s.is_active ? '#059669' : '#DC2626',
                          cursor: 'pointer',
                          flexShrink: 0,
                          transition: 'all 0.15s ease'
                        }}
                        onMouseEnter={e => {
                          e.currentTarget.style.transform = 'scale(1.06)'
                        }}
                        onMouseLeave={e => {
                          e.currentTarget.style.transform = 'scale(1)'
                        }}
                      >
                        {s.is_active ? <UserCheck size={14} /> : <UserX size={14} />}
                      </button>

                      {/* Delete Permanently */}
                      <button
                        onClick={() => deleteStaff(s.id, s.name)}
                        title="Delete staff record permanently"
                        style={{
                          width: '32px',
                          height: '32px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: 'var(--bg-subtle)',
                          border: '1px solid var(--border-light)',
                          borderRadius: '7px',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          flexShrink: 0,
                          transition: 'all 0.15s ease'
                        }}
                        onMouseEnter={e => {
                          e.currentTarget.style.background = 'rgba(239, 68, 68, 0.1)'
                          e.currentTarget.style.color = '#DC2626'
                          e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.3)'
                          e.currentTarget.style.transform = 'scale(1.06)'
                        }}
                        onMouseLeave={e => {
                          e.currentTarget.style.background = 'var(--bg-subtle)'
                          e.currentTarget.style.color = 'var(--text-muted)'
                          e.currentTarget.style.borderColor = 'var(--border-light)'
                          e.currentTarget.style.transform = 'scale(1)'
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>

      {/* Set Staff Passcode Modal */}
      <Modal
        isOpen={!!credModalStaff}
        onClose={() => {
          setCredModalStaff(null)
          setCredPassword('')
          setCredUsername('')
        }}
        title={`Set Portal Passcode: ${credModalStaff?.name || ''}`}
        confirmLabel={savingCreds ? 'Saving...' : 'Save Passcode'}
        onConfirm={handleSaveCredentials}
        confirmDisabled={savingCreds || !credPassword || credPassword.length < 4}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary)', lineHeight: '1.5' }}>
            Set the login passcode for <strong>{credModalStaff?.name}</strong> to sign into the Crown Coffee Staff Portal ({credModalStaff?.employee_id ? `Employee ID: ${credModalStaff.employee_id}` : ''}).
          </p>

          <div>
            <label className="label" style={{ color: 'var(--text-secondary)' }}>Username / Login Alias</label>
            <input
              className="input"
              placeholder="e.g. CC104, rafat, or siam"
              value={credUsername}
              onChange={e => setCredUsername(e.target.value)}
            />
            <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px', display: 'block' }}>
              Used to identify this employee during login (default: Employee ID or name).
            </span>
          </div>

          <div>
            <label className="label" style={{ color: 'var(--text-secondary)' }}>Passcode / Password * (Min 4 characters)</label>
            <input
              className="input"
              type="text"
              placeholder="e.g. 1234 or rafat@cc"
              value={credPassword}
              onChange={e => setCredPassword(e.target.value)}
            />
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={showAddForm}
        onClose={() => setShowAddForm(false)}
        title="Add Staff Member"
        confirmLabel="Add Staff"
        onConfirm={handleAddStaff}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Full Name *</label>
              <input
                className="input"
                placeholder="e.g. Shahadat Hossain"
                value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Employee ID (e.g. CC-001)</label>
              <input
                className="input"
                placeholder="Auto-assigned if blank"
                value={form.employee_id}
                onChange={e => setForm({ ...form, employee_id: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label className="label" style={{ color: 'var(--text-secondary)' }}>Email Address (for notifications)</label>
            <input
              className="input"
              type="email"
              placeholder="e.g. staff@example.com"
              value={form.email}
              onChange={e => setForm({ ...form, email: e.target.value })}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Designation *</label>
              <input
                className="input"
                placeholder="e.g. Barista / Kitchen Staff"
                value={form.designation}
                onChange={e => setForm({ ...form, designation: e.target.value })}
              />
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Contract Type</label>
              <select
                className="input"
                value={form.contract_type}
                onChange={e => setForm({ ...form, contract_type: e.target.value })}
              >
                <option value="full_time">Full Time</option>
                <option value="part_time">Part Time</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Base Salary (৳) *</label>
              <input
                className="input"
                type="number"
                placeholder="e.g. 21000"
                value={form.base_salary}
                onChange={e => setForm({ ...form, base_salary: e.target.value })}
              />
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Join Date</label>
              <input
                className="input"
                type="date"
                value={form.join_date}
                onChange={e => setForm({ ...form, join_date: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Shift Start</label>
              <select
                className="input"
                value={form.shift_start || '10:00'}
                onChange={e => setForm({ ...form, shift_start: e.target.value })}
              >
                <option value="10:00">10:00 AM</option>
                <option value="11:00">11:00 AM</option>
                <option value="12:00">12:00 PM</option>
                <option value="13:00">1:00 PM (13:00)</option>
              </select>
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Weekly Off</label>
              <select
                className="input"
                value={form.weekly_off}
                onChange={e => setForm({ ...form, weekly_off: e.target.value })}
              >
                <option value="Friday">Friday</option>
                <option value="Saturday">Saturday</option>
                <option value="Sunday">Sunday</option>
                <option value="Monday">Monday</option>
                <option value="Tuesday">Tuesday</option>
                <option value="Wednesday">Wednesday</option>
                <option value="Thursday">Thursday</option>
              </select>
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Grace (Mins)</label>
              <input
                className="input"
                type="number"
                value={form.grace_minutes}
                onChange={e => setForm({ ...form, grace_minutes: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>NID Number</label>
              <input
                className="input"
                placeholder="National ID"
                value={form.nid}
                onChange={e => setForm({ ...form, nid: e.target.value })}
              />
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Blood Group</label>
              <select
                className="input"
                value={form.blood_group}
                onChange={e => setForm({ ...form, blood_group: e.target.value })}
              >
                <option value="">Select</option>
                <option value="A+">A+</option>
                <option value="A-">A-</option>
                <option value="B+">B+</option>
                <option value="B-">B-</option>
                <option value="O+">O+</option>
                <option value="O-">O-</option>
                <option value="AB+">AB+</option>
                <option value="AB-">AB-</option>
              </select>
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Staff Photo</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  className="input"
                  placeholder="Image URL or upload below"
                  value={form.photo_url}
                  onChange={e => setForm({ ...form, photo_url: e.target.value })}
                />
                <label style={{
                  padding: '8px 12px',
                  background: '#6B3A2A',
                  color: 'white',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  display: 'flex',
                  alignItems: 'center'
                }}>
                  Upload
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={e => {
                      const file = e.target.files?.[0]
                      if (!file) return
                      const reader = new FileReader()
                      reader.onload = ev => setForm({ ...form, photo_url: ev.target.result })
                      reader.readAsDataURL(file)
                    }}
                  />
                </label>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Emergency Contact Name</label>
              <input
                className="input"
                placeholder="e.g. Spouse / Relative"
                value={form.emergency_contact}
                onChange={e => setForm({ ...form, emergency_contact: e.target.value })}
              />
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Emergency Phone</label>
              <input
                className="input"
                placeholder="Emergency phone number"
                value={form.emergency_phone}
                onChange={e => setForm({ ...form, emergency_phone: e.target.value })}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>Department / Role</label>
              <select
                className="input"
                value={form.department}
                onChange={e => setForm({ ...form, department: e.target.value, is_rostered: e.target.value === 'front' })}
              >
                <option value="front">Front Staff (Service / Barista / Counter)</option>
                <option value="kitchen">Kitchen Staff (Cook / Chef / Kitchen)</option>
              </select>
            </div>
            <div>
              <label className="label" style={{ color: 'var(--text-secondary)' }}>💳 RFID Card Code</label>
              <input
                className="input"
                placeholder="Tap card on reader or enter code"
                value={form.rfid_code || ''}
                onChange={e => setForm({ ...form, rfid_code: e.target.value })}
              />
            </div>
          </div>

          <div style={{ background: '#FAF7F2', padding: '12px 16px', borderRadius: '8px', border: '1px solid #E8E0D4' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 600, color: '#6B3A2A', fontSize: '13px' }}>
              <input
                type="checkbox"
                checked={form.is_rostered}
                onChange={e => setForm({ ...form, is_rostered: e.target.checked })}
              /> Include in Duty Roster & Attendance Tracking
            </label>
            <p style={{ fontSize: '11px', color: '#888', margin: '4px 0 0 24px' }}>
              Toggle to control whether this employee appears on weekly duty rosters.
            </p>
          </div>
        </div>
      </Modal>

      {/* Edit Staff Modal */}
      {editingStaff && (
        <Modal
          isOpen={!!editingStaff}
          onClose={() => setEditingStaff(null)}
          title="Edit Staff Member Details"
          confirmLabel="Save Changes"
          onConfirm={handleUpdateStaff}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label className="label">Full Name</label>
                <input
                  className="input"
                  value={editingStaff.name || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, name: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Employee ID (Key)</label>
                <input
                  className="input"
                  value={editingStaff.employee_id || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, employee_id: e.target.value })}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label className="label">Designation</label>
                <input
                  className="input"
                  value={editingStaff.designation || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, designation: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Base Salary (৳)</label>
                <input
                  className="input"
                  type="number"
                  value={editingStaff.base_salary || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, base_salary: e.target.value })}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
              <div>
                <label className="label">NID Number</label>
                <input
                  className="input"
                  value={editingStaff.nid || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, nid: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Blood Group</label>
                <select
                  className="input"
                  value={editingStaff.blood_group || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, blood_group: e.target.value })}
                >
                  <option value="">Select</option>
                  <option value="A+">A+</option>
                  <option value="A-">A-</option>
                  <option value="B+">B+</option>
                  <option value="B-">B-</option>
                  <option value="O+">O+</option>
                  <option value="O-">O-</option>
                  <option value="AB+">AB+</option>
                  <option value="AB-">AB-</option>
                </select>
              </div>
              <div>
                <label className="label">Staff Photo</label>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    className="input"
                    placeholder="Image URL or upload"
                    value={editingStaff.photo_url || ''}
                    onChange={e => setEditingStaff({ ...editingStaff, photo_url: e.target.value })}
                  />
                  <label style={{
                    padding: '6px 10px',
                    background: '#6B3A2A',
                    color: 'white',
                    borderRadius: '8px',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    display: 'flex',
                    alignItems: 'center'
                  }}>
                    Upload
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={e => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        const reader = new FileReader()
                        reader.onload = ev => setEditingStaff({ ...editingStaff, photo_url: ev.target.result })
                        reader.readAsDataURL(file)
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label className="label">Emergency Contact Name</label>
                <input
                  className="input"
                  value={editingStaff.emergency_contact || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, emergency_contact: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Emergency Phone</label>
                <input
                  className="input"
                  value={editingStaff.emergency_phone || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, emergency_phone: e.target.value })}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
              <div>
                <label className="label">Shift Start</label>
                <select
                  className="input"
                  value={editingStaff.shift_start || '10:00'}
                  onChange={e => setEditingStaff({ ...editingStaff, shift_start: e.target.value })}
                >
                  <option value="10:00">10:00 AM</option>
                  <option value="11:00">11:00 AM</option>
                  <option value="12:00">12:00 PM</option>
                  <option value="13:00">1:00 PM (13:00)</option>
                </select>
              </div>
              <div>
                <label className="label">Weekly Off</label>
                <select
                  className="input"
                  value={editingStaff.weekly_off || 'Friday'}
                  onChange={e => setEditingStaff({ ...editingStaff, weekly_off: e.target.value })}
                >
                  <option value="Friday">Friday</option>
                  <option value="Saturday">Saturday</option>
                  <option value="Sunday">Sunday</option>
                  <option value="Monday">Monday</option>
                  <option value="Tuesday">Tuesday</option>
                  <option value="Wednesday">Wednesday</option>
                  <option value="Thursday">Thursday</option>
                </select>
              </div>
              <div>
                <label className="label">Grace (Mins)</label>
                <input
                  className="input"
                  type="number"
                  value={editingStaff.grace_minutes || 15}
                  onChange={e => setEditingStaff({ ...editingStaff, grace_minutes: e.target.value })}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label className="label">Department / Role</label>
                <select
                  className="input"
                  value={editingStaff.department || 'front'}
                  onChange={e => setEditingStaff({ ...editingStaff, department: e.target.value })}
                >
                  <option value="front">Front Staff (Service / Barista / Counter)</option>
                  <option value="kitchen">Kitchen Staff (Cook / Chef / Kitchen)</option>
                </select>
              </div>
              <div>
                <label className="label">💳 RFID Card Code</label>
                <input
                  className="input"
                  placeholder="Tap card on reader or enter code"
                  value={editingStaff.rfid_code || ''}
                  onChange={e => setEditingStaff({ ...editingStaff, rfid_code: e.target.value })}
                />
              </div>
            </div>

            <div style={{ background: '#FAF7F2', padding: '12px 16px', borderRadius: '8px', border: '1px solid #E8E0D4' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 600, color: '#6B3A2A', fontSize: '13px' }}>
                <input
                  type="checkbox"
                  checked={editingStaff.is_rostered !== false}
                  onChange={e => setEditingStaff({ ...editingStaff, is_rostered: e.target.checked })}
                /> Include in Duty Roster & Attendance Tracking
              </label>
            </div>
          </div>
        </Modal>
      )}

      {/* Printable Staff ID Card Modal */}
      {selectedCardStaff && (
        <Modal
          isOpen={!!selectedCardStaff}
          onClose={() => setSelectedCardStaff(null)}
          title="Printable Staff ID Card"
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '20px' }}>
            {/* Simple ID Card Container */}
            <div id="printable-id-card" style={{
              width: '320px',
              background: '#FFFFFF',
              border: '2px solid #6B3A2A',
              borderRadius: '16px',
              padding: '20px',
              color: '#1C1410',
              boxShadow: '0 8px 24px rgba(0,0,0,0.08)',
              textAlign: 'center',
              position: 'relative',
              fontFamily: 'system-ui, -apple-system, sans-serif'
            }}>
              {/* Header Banner */}
              <div style={{
                background: '#6B3A2A',
                color: 'white',
                margin: '-20px -20px 16px -20px',
                padding: '14px 12px',
                borderTopLeftRadius: '14px',
                borderTopRightRadius: '14px'
              }}>
                <div style={{ fontSize: '18px', fontWeight: 900, letterSpacing: '1px', color: '#D4933A' }}>CROWN COFFEE</div>
                <div style={{ fontSize: '9px', textTransform: 'uppercase', letterSpacing: '2px', opacity: 0.9 }}>Official Staff ID Card</div>
              </div>

              {/* Photo & Main Badges with HD Print Adjustments */}
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
                <div style={{
                  width: '84px',
                  height: '84px',
                  borderRadius: '50%',
                  overflow: 'hidden',
                  border: '3.5px solid #6B3A2A',
                  position: 'relative',
                  background: '#FAF7F2',
                  boxShadow: '0 4px 10px rgba(0,0,0,0.1)'
                }}>
                  {selectedCardStaff.photo_url ? (
                    <img
                      src={selectedCardStaff.photo_url}
                      alt={selectedCardStaff.name}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: photoFit,
                        transform: `scale(${photoZoom / 100}) translate(${photoOffsetX}px, ${photoOffsetY}px)`,
                        transformOrigin: 'center center',
                        imageRendering: '-webkit-optimize-contrast',
                        WebkitPrintColorAdjust: 'exact',
                        printColorAdjust: 'exact'
                      }}
                    />
                  ) : (
                    <div style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '24px',
                      fontWeight: 800,
                      color: '#6B3A2A'
                    }}>
                      {selectedCardStaff.name ? selectedCardStaff.name.split(' ').map(n => n[0]).join('').slice(0, 2) : 'CC'}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ fontSize: '18px', fontWeight: 800, color: '#1C1410', marginBottom: '2px' }}>{selectedCardStaff.name}</div>
              <div style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '1px', color: '#6B3A2A', fontWeight: 700, marginBottom: '10px' }}>
                {selectedCardStaff.designation}
              </div>

              <div style={{
                display: 'inline-block',
                background: '#FAF7F2',
                border: '1px dashed #6B3A2A',
                padding: '4px 12px',
                borderRadius: '6px',
                fontSize: '14px',
                fontFamily: 'monospace',
                fontWeight: 700,
                color: '#6B3A2A',
                marginBottom: '14px'
              }}>
                ID: {selectedCardStaff.employee_id || 'CC-001'}
              </div>

              {/* Details Grid */}
              <div style={{
                background: '#F9F6F0',
                borderRadius: '8px',
                padding: '10px 12px',
                fontSize: '11px',
                textAlign: 'left',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                marginBottom: '14px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#777' }}>NID:</span>
                  <span style={{ fontWeight: 600 }}>{selectedCardStaff.nid || 'N/A'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#777' }}>Blood Group:</span>
                  <span style={{ fontWeight: 700, color: '#d32f2f' }}>{selectedCardStaff.blood_group || 'N/A'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#777' }}>Emergency Contact:</span>
                  <span style={{ fontWeight: 600 }}>{selectedCardStaff.emergency_phone || selectedCardStaff.emergency_contact || 'N/A'}</span>
                </div>
              </div>

              {/* RFID Contactless Wireless Badge */}
              <div style={{
                background: '#FAF7F2',
                border: '1.5px solid #6B3A2A',
                borderRadius: '12px',
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '12px',
                boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.03)'
              }}>
                <div style={{
                  background: '#6B3A2A',
                  color: 'white',
                  borderRadius: '50%',
                  width: '38px',
                  height: '38px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <Wifi size={22} style={{ transform: 'rotate(90deg)' }} />
                </div>
                <div style={{ textAlign: 'left' }}>
                  <div style={{ fontSize: '11px', fontWeight: 900, letterSpacing: '1px', color: '#6B3A2A' }}>
                    RFID SMART CARD
                  </div>
                  <div style={{ fontSize: '9px', color: '#64748B', fontWeight: 600 }}>
                    Contactless Tap Attendance
                  </div>
                  {selectedCardStaff.rfid_code ? (
                    <div style={{ fontSize: '10px', fontFamily: 'monospace', fontWeight: 800, color: '#059669', marginTop: '2px' }}>
                      CODE: {selectedCardStaff.rfid_code}
                    </div>
                  ) : (
                    <div style={{ fontSize: '9px', color: '#D97706', fontWeight: 700, marginTop: '2px' }}>
                      ● Tap to pair card
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Photo Adjuster Controls */}
            {selectedCardStaff.photo_url && (
              <div style={{
                width: '100%',
                background: '#FAF7F2',
                border: '1px solid #E8E0D4',
                borderRadius: '12px',
                padding: '12px 16px',
                fontSize: '11px',
                display: 'grid',
                gap: '10px'
              }}>
                <div style={{ fontWeight: 800, color: '#6B3A2A', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>🎛️ Adjust Photo Size & Position</span>
                  <span style={{ fontSize: '10px', background: '#6B3A2A', color: 'white', padding: '2px 8px', borderRadius: '10px' }}>
                    Zoom: {photoZoom}%
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', color: '#666', fontWeight: 600, marginBottom: '2px' }}>Zoom / Size</label>
                    <input
                      type="range"
                      min="50"
                      max="250"
                      value={photoZoom}
                      onChange={e => setPhotoZoom(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', color: '#666', fontWeight: 600, marginBottom: '2px' }}>Crop Mode</label>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        type="button"
                        onClick={() => setPhotoFit('cover')}
                        style={{ flex: 1, padding: '4px', fontSize: '10px', fontWeight: 700, borderRadius: '4px', border: '1px solid #6B3A2A', background: photoFit === 'cover' ? '#6B3A2A' : 'white', color: photoFit === 'cover' ? 'white' : '#6B3A2A', cursor: 'pointer' }}
                      >
                        Cover
                      </button>
                      <button
                        type="button"
                        onClick={() => setPhotoFit('contain')}
                        style={{ flex: 1, padding: '4px', fontSize: '10px', fontWeight: 700, borderRadius: '4px', border: '1px solid #6B3A2A', background: photoFit === 'contain' ? '#6B3A2A' : 'white', color: photoFit === 'contain' ? 'white' : '#6B3A2A', cursor: 'pointer' }}
                      >
                        Contain
                      </button>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', color: '#666', fontWeight: 600, marginBottom: '2px' }}>Move Horizontal (X)</label>
                    <input
                      type="range"
                      min="-50"
                      max="50"
                      value={photoOffsetX}
                      onChange={e => setPhotoOffsetX(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', color: '#666', fontWeight: 600, marginBottom: '2px' }}>Move Vertical (Y)</label>
                    <input
                      type="range"
                      min="-50"
                      max="50"
                      value={photoOffsetY}
                      onChange={e => setPhotoOffsetY(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: '10px', width: '100%' }}>
              <label style={{
                flex: 1,
                padding: '10px',
                background: '#FAF7F2',
                border: '1px solid #6B3A2A',
                color: '#6B3A2A',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                textAlign: 'center',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px'
              }}>
                📷 Upload / Change Photo
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={async e => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    const reader = new FileReader()
                    reader.onload = async ev => {
                      const newPhotoUrl = ev.target.result
                      setSelectedCardStaff({ ...selectedCardStaff, photo_url: newPhotoUrl })
                      setStaff(staff.map(s => s.id === selectedCardStaff.id ? { ...s, photo_url: newPhotoUrl } : s))
                      await supabase.from('staff').update({ photo_url: newPhotoUrl }).eq('id', selectedCardStaff.id)
                      addToast('Photo updated on Staff ID Card!', 'success')
                    }
                    reader.readAsDataURL(file)
                  }}
                />
              </label>

              <button
                onClick={downloadPdfCard}
                disabled={pdfLoading}
                className="btn-primary"
                style={{
                  flex: 1,
                  background: '#059669',
                  color: 'white',
                  border: 'none',
                  padding: '10px',
                  borderRadius: '8px',
                  fontWeight: 700,
                  fontSize: '13px',
                  cursor: pdfLoading ? 'wait' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                {pdfLoading ? '⏳ Generating PDF...' : '📄 Download PDF (85×53.5mm)'}
              </button>

              <button
                onClick={() => window.print()}
                className="btn-primary"
                style={{
                  flex: 1,
                  background: '#6B3A2A',
                  color: 'white',
                  border: 'none',
                  padding: '10px',
                  borderRadius: '8px',
                  fontWeight: 700,
                  fontSize: '13px',
                  cursor: 'pointer'
                }}
              >
                🖨️ Print HD Card
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
