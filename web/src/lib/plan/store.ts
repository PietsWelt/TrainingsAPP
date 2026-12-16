// Speicherung von Rennen und Plan: Supabase, oder im Demo-Modus der Browser-Speicher.

import { supabase } from '../supabase'
import type { PlanWorkout, RaceEvent } from './types'

export interface PlanStore {
  listEvents(): Promise<RaceEvent[]>
  saveEvent(e: RaceEvent): Promise<void>
  deleteEvent(id: string): Promise<void>
  listWorkouts(): Promise<PlanWorkout[]>
  /** Ersetzt alle Einheiten eines Rennens ab `from` (inklusive) durch `workouts`. */
  replaceFrom(eventId: string, from: string, workouts: PlanWorkout[]): Promise<void>
  updateWorkouts(ws: PlanWorkout[]): Promise<void>
}

const EVENT_COLS = 'id,name,date,type,goal_time_s,days_per_week,long_day,notes'
// Ohne Migration 0016 merkt sich der Browser das Hauptrennen.
const PRIO_KEY = 'plan.priority'
let noPrioColumn = false
export const hasPriorityColumn = () => !noPrioColumn
function readPrio(): string | null {
  try {
    return localStorage.getItem(PRIO_KEY)
  } catch {
    return null
  }
}
function writePrio(id: string | null) {
  try {
    if (id) localStorage.setItem(PRIO_KEY, id)
    else localStorage.removeItem(PRIO_KEY)
  } catch {
    // ohne Speicher gilt die Wahl bis zum Neuladen nicht
  }
}
const WORKOUT_COLS =
  'id,event_id,date,sport,kind,title,description,duration_min,distance_km,key_session,phase,week_index,status,activity_id,moved_from'

function check<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message)
  return r.data as T
}

// Spalten aus späteren Migrationen (0003, 0004). Fehlen sie, läuft der Plan ohne die jeweilige Funktion.
const OPTIONAL = ['original', 'steps', 'feedback', 'garmin_workout_id'] as const
const missing = new Set<string>()
export const hasColumn = (c: (typeof OPTIONAL)[number]) => !missing.has(c)

// Felder, die es in der Datenbank (noch) nicht gibt, nicht mitschicken.
// garmin_workout_id schreibt nur der Sync; die App würde sonst einen veralteten Wert zurückschreiben.
function strip<T extends object>(w: T): T {
  const out = { ...w } as Record<string, unknown>
  delete out.garmin_workout_id
  for (const k of missing) delete out[k]
  return out as T
}

const supabaseStore = (): PlanStore => {
  const db = supabase!
  return {
    async listEvents() {
      if (!noPrioColumn) {
        const r = await db.from('events').select(`${EVENT_COLS},priority`).order('date')
        if (!(r.error && /\bpriority\b/.test(r.error.message))) return check(r) as unknown as RaceEvent[]
        noPrioColumn = true
      }
      const prio = readPrio()
      const ev = check(await db.from('events').select(EVENT_COLS).order('date')) as RaceEvent[]
      return ev.map((e) => ({ ...e, priority: e.id === prio }))
    },
    async saveEvent(e) {
      const row: Record<string, unknown> = { ...e, updated_at: new Date().toISOString() }
      if (noPrioColumn) {
        delete row.priority
        if (e.priority) writePrio(e.id)
        else if (readPrio() === e.id) writePrio(null)
      } else if (row.priority === undefined) row.priority = false
      check(await db.from('events').upsert(row))
    },
    async deleteEvent(id) {
      check(await db.from('events').delete().eq('id', id))
    },
    async listWorkouts() {
      for (;;) {
        const cols = [WORKOUT_COLS, ...OPTIONAL.filter((c) => !missing.has(c))].join(',')
        const r = await db.from('plan_workouts').select(cols).order('date')
        const gone = r.error && OPTIONAL.find((c) => !missing.has(c) && new RegExp(`\\b${c}\\b`).test(r.error!.message))
        if (!gone) return check(r) as unknown as PlanWorkout[]
        missing.add(gone)
      }
    },
    async replaceFrom(eventId, from, workouts) {
      check(await db.from('plan_workouts').delete().eq('event_id', eventId).gte('date', from))
      for (let i = 0; i < workouts.length; i += 200) check(await db.from('plan_workouts').insert(workouts.slice(i, i + 200).map(strip)))
    },
    async updateWorkouts(ws) {
      if (!ws.length) return
      const now = new Date().toISOString()
      check(await db.from('plan_workouts').upsert(ws.map((w) => strip({ ...w, updated_at: now }))))
    },
  }
}

const localStore = (): PlanStore => {
  const read = <T,>(k: string): T[] => {
    try {
      return JSON.parse(localStorage.getItem(k) ?? '[]') as T[]
    } catch {
      return []
    }
  }
  const write = (k: string, v: unknown) => {
    try {
      localStorage.setItem(k, JSON.stringify(v))
    } catch {
      // Speicher nicht verfügbar (z.B. privater Modus): Demo läuft dann nur bis zum Neuladen.
    }
  }
  let events = read<RaceEvent>('demo.events')
  let workouts = read<PlanWorkout>('demo.workouts')
  const persist = () => {
    write('demo.events', events)
    write('demo.workouts', workouts)
  }
  return {
    async listEvents() {
      return [...events].sort((a, b) => a.date.localeCompare(b.date))
    },
    async saveEvent(e) {
      events = [...events.filter((x) => x.id !== e.id), e]
      persist()
    },
    async deleteEvent(id) {
      events = events.filter((x) => x.id !== id)
      workouts = workouts.filter((w) => w.event_id !== id)
      persist()
    },
    async listWorkouts() {
      return [...workouts].sort((a, b) => a.date.localeCompare(b.date))
    },
    async replaceFrom(eventId, from, ws) {
      workouts = [...workouts.filter((w) => w.event_id !== eventId || w.date < from), ...ws]
      persist()
    },
    async updateWorkouts(ws) {
      // Wie upsert in Supabase: bekannte Einheiten ersetzen, neue anhängen.
      const byId = new Map(ws.map((w) => [w.id, w]))
      const known = new Set(workouts.map((w) => w.id))
      workouts = [...workouts.map((w) => byId.get(w.id) ?? w), ...ws.filter((w) => !known.has(w.id))]
      persist()
    },
  }
}

export const planStore: PlanStore = supabase ? supabaseStore() : localStore()
