import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { resolveStudentParam, studentCodeLookup } from '../students-api/students-logic.mjs'
import { fetchAll, monthRange } from './attendance-logic.mjs'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-api-key, x-session-id',
}

const API_KEYS = [Deno.env.get('CHESS_EMPIRE_API_KEY') ?? '', Deno.env.get('CHESS_EMPIRE_READONLY_KEY') ?? ''].filter((k) => k !== '')
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const CE_SECRET_KEY = Deno.env.get('CE_SECRET_KEY') ?? ''
const DB_KEY = CE_SECRET_KEY || SERVICE_ROLE_KEY
const LEGACY_SERVICE_KEY = Deno.env.get('CE_LEGACY_SERVICE_KEY') ?? ''
function validBearer(header: string | null): boolean {
  if (!header) return false
  if (SERVICE_ROLE_KEY !== '' && header === `Bearer ${SERVICE_ROLE_KEY}`) return true
  if (CE_SECRET_KEY !== '' && header === `Bearer ${CE_SECRET_KEY}`) return true
  return LEGACY_SERVICE_KEY !== '' && header === `Bearer ${LEGACY_SERVICE_KEY}`
}


function authenticate(req: Request): boolean {
  return API_KEYS.includes(req.headers.get('x-api-key') ?? '') || validBearer(req.headers.get('authorization'))
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (!authenticate(req)) return json({ success: false, error: 'Unauthorized' }, 401)

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', DB_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
    const url = new URL(req.url)
    const p = (k: string) => url.searchParams.get(k)
    const action = p('action') || 'list'
    const limit = parseInt(p('limit') || '100')
    const offset = parseInt(p('offset') || '0')

    // student_id → { student_code, name } for per-student aggregates.
    // deno-lint-ignore no-explicit-any
    const studentInfo = async (ids: string[]): Promise<Map<string, any>> => {
      const map = new Map()
      for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await supabase.from('students')
          .select('id, student_code, first_name, last_name').in('id', ids.slice(i, i + 100))
        if (error) throw error
        for (const s of data || []) map.set(s.id, s)
      }
      return map
    }

    if (action === 'list') {
      const ref = await resolveStudentParam(studentCodeLookup(supabase), { student_id: p('student_id'), student_code: p('student_code') })
      if (ref.error) return json({ success: false, error: ref.error }, ref.status)
      let query = supabase.from('attendance').select('*, students(student_code, first_name, last_name)', { count: 'exact' })
      if (p('branch_id')) query = query.eq('branch_id', p('branch_id'))
      if (p('schedule_type')) query = query.eq('schedule_type', p('schedule_type'))
      if (ref.id) query = query.eq('student_id', ref.id)
      if (p('coach_id')) query = query.eq('coach_id', p('coach_id'))
      if (p('status')) query = query.eq('status', p('status'))
      if (p('from')) query = query.gte('attendance_date', p('from'))
      if (p('to')) query = query.lte('attendance_date', p('to'))
      query = query.order('attendance_date', { ascending: false }).range(offset, offset + limit - 1)
      const { data, error, count } = await query
      if (error) throw error
      return json({ success: true, data, count, meta: { limit, offset } })
    }

    if (action === 'rates') {
      const branchId = p('branch_id')
      if (!branchId) return json({ success: false, error: 'branch_id required' }, 400)
      
      const data = await fetchAll(() => {
        let query = supabase.from('attendance').select('student_id, status').eq('branch_id', branchId)
        if (p('schedule_type')) query = query.eq('schedule_type', p('schedule_type'))
        if (p('from')) query = query.gte('attendance_date', p('from'))
        if (p('to')) query = query.lte('attendance_date', p('to'))
        return query.order('id')
      })

      const studentStats: Record<string, { total: number; present: number }> = {}
      for (const r of data || []) {
        if (!studentStats[r.student_id]) studentStats[r.student_id] = { total: 0, present: 0 }
        studentStats[r.student_id].total++
        if (r.status === 'present') studentStats[r.student_id].present++
      }

      const info = await studentInfo(Object.keys(studentStats))
      const rates = Object.entries(studentStats).map(([id, s]) => ({
        student_id: id,
        student_code: info.get(id)?.student_code ?? null,
        total: s.total,
        present: s.present,
        rate: Math.round(s.present / s.total * 1000) / 10,
      })).sort((a, b) => b.rate - a.rate)

      return json({ success: true, data: rates, count: rates.length })
    }

    if (action === 'summary') {
      const branchId = p('branch_id')
      const year = p('year')
      const month = p('month')
      
      const range = year && month ? monthRange(year, month) : null
      if (year && month && !range) return json({ success: false, error: 'invalid year/month' }, 400)
      const rows = await fetchAll(() => {
        let query = supabase.from('attendance').select('status, schedule_type, student_id')
        if (branchId) query = query.eq('branch_id', branchId)
        if (range) query = query.gte('attendance_date', range.from).lte('attendance_date', range.to)
        return query.order('id')
      })

      const statusCounts: Record<string, number> = {}
      const bySchedule: Record<string, number> = {}
      const uniqueStudents = new Set<string>()
      for (const r of rows) {
        statusCounts[r.status] = (statusCounts[r.status] || 0) + 1
        bySchedule[r.schedule_type || 'unknown'] = (bySchedule[r.schedule_type || 'unknown'] || 0) + 1
        uniqueStudents.add(r.student_id)
      }

      return json({
        success: true,
        data: {
          total_records: rows.length,
          unique_students: uniqueStudents.size,
          by_status: statusCounts,
          by_schedule: bySchedule,
          attendance_rate: rows.length ? Math.round((statusCounts['present'] || 0) / rows.length * 1000) / 10 : 0,
        },
      })
    }

    if (action === 'alerts') {
      const branchId = p('branch_id')
      const threshold = parseInt(p('threshold') || '70')
      if (!branchId) return json({ success: false, error: 'branch_id required' }, 400)

      const data = await fetchAll(() => {
        let query = supabase.from('attendance').select('student_id, status').eq('branch_id', branchId)
        if (p('from')) query = query.gte('attendance_date', p('from'))
        if (p('to')) query = query.lte('attendance_date', p('to'))
        return query.order('id')
      })

      const stats: Record<string, { total: number; present: number }> = {}
      for (const r of data || []) {
        if (!stats[r.student_id]) stats[r.student_id] = { total: 0, present: 0 }
        stats[r.student_id].total++
        if (r.status === 'present') stats[r.student_id].present++
      }

      const alerts = Object.entries(stats)
        .map(([id, s]) => ({ student_id: id, total: s.total, present: s.present, rate: Math.round(s.present / s.total * 1000) / 10 }))
        .filter(s => s.rate < threshold)
        .sort((a, b) => a.rate - b.rate)

      // Get student codes + names
      const info = await studentInfo(alerts.map(a => a.student_id))
      const rows = alerts.map((a) => {
        const s = info.get(a.student_id)
        return { ...a, student_code: s ? s.student_code : null, student_name: s ? `${s.first_name} ${s.last_name}` : 'Unknown' }
      })

      return json({ success: true, data: rows, count: rows.length, meta: { threshold } })
    }

    if (action === 'calendar') {
      const branchId = p('branch_id')
      const year = p('year')
      const month = p('month')
      if (!branchId || !year || !month) return json({ success: false, error: 'branch_id, year, month required' }, 400)

      const range = monthRange(year, month)
      if (!range) return json({ success: false, error: 'invalid year/month' }, 400)
      const data = await fetchAll(() => {
        let query = supabase.from('attendance').select('attendance_date, student_id, students(student_code), status, schedule_type, time_slot')
          .eq('branch_id', branchId).gte('attendance_date', range.from).lte('attendance_date', range.to)
        if (p('schedule_type')) query = query.eq('schedule_type', p('schedule_type'))
        return query.order('attendance_date', { ascending: true }).order('id')
      })

      // Group by date
      const calendar: Record<string, any[]> = {}
      for (const r of data || []) {
        if (!calendar[r.attendance_date]) calendar[r.attendance_date] = []
        calendar[r.attendance_date].push(r)
      }

      return json({ success: true, data: calendar, total_records: (data || []).length })
    }

    return json({ success: false, error: 'Invalid action. Use: list, rates, summary, alerts, calendar' }, 400)
  } catch (error) {
    return json({ success: false, error: error.message }, 500)
  }
})
