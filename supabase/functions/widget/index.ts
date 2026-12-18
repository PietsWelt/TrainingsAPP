// Daten für das Homescreen-Widget (iPhone, Scriptable): nächstes Workout, Trainingsbelastung, Schlaf und HRV.
//
// Ein Widget kann sich nicht in die App einloggen. Darum schützt ein eigener Schlüssel diese Funktion:
// Function-Secret WIDGET_KEY (lange Zufallszeichenfolge), das Widget schickt ihn im Header x-widget-key.
// Die Funktion liest nur und gibt nur die paar Werte für das Widget heraus.
// Beim Anlegen in Supabase „Verify JWT“ ausschalten (der Schlüssel ersetzt den Login). README, Schritt 6.
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase selbst bereit.
//
// Die Rechnungen unten sind dieselben wie in der App (web/src/lib/fitness.ts, format.ts), nur ohne Imports,
// damit die Datei im Supabase-Editor allein lauffähig ist. Tests: web/src/lib/widget.test.ts.

export interface WActivity {
  id: number
  local_date: string
  sport: string
  training_load: number | null
  duration_s: number | null
}

export interface WWorkout {
  id: string
  event_id: string
  date: string
  sport: string
  kind: string
  title: string
  duration_min: number | null
  distance_km: number | null
  key_session: boolean
  status: string
  activity_id: number | null
}

export interface WEvent {
  id: string
  name: string
  priority?: boolean | null
}

export interface WDay {
  date: string
  sleep_s: number | null
  sleep_score: number | null
  hrv_last_night: number | null
  hrv_status: string | null
  hrv_baseline_low: number | null
  hrv_baseline_high: number | null
}

export interface WidgetData {
  updated: string
  today: string
  /** true, wenn für heute etwas geplant war und alles davon erledigt ist. */
  todayDone: boolean
  workout: {
    date: string
    when: string
    title: string
    sport: string
    kind: string
    duration_min: number | null
    distance_km: number | null
    key_session: boolean
    event: string | null
  } | null
  load: { week: number; fitness: number; fatigue: number; form: number; label: string; status: 'good' | 'warning' | 'serious' }
  sleep: { date: string; hours: number; score: number | null } | null
  hrv: { date: string; value: number; status: string | null; low: number | null; high: number | null } | null
}

// ---------- Datum (Europe/Berlin) ----------

export function berlinDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']

export function whenLabel(date: string, today: string): string {
  if (date === today) return 'Heute'
  if (date === addDays(today, 1)) return 'Morgen'
  const d = new Date(date + 'T12:00:00Z')
  return `${WD[d.getUTCDay()]}, ${d.getUTCDate()}.${d.getUTCMonth() + 1}.`
}

// ---------- wie in der App ----------

export function sportGroup(sport: string): 'run' | 'bike' | 'swim' | 'other' {
  if (sport.includes('run')) return 'run'
  if (sport.includes('cycl') || sport.includes('bik') || sport.includes('ride')) return 'bike'
  if (sport.includes('swim')) return 'swim'
  return 'other'
}

const isOptional = (w: Pick<WWorkout, 'title'>) => !!w.title?.includes('(optional)')
const planGroup = (sport: string) => (sport === 'race' ? 'run' : sport)

export function activityLoad(a: Pick<WActivity, 'training_load' | 'duration_s' | 'sport'>): number {
  if (a.training_load != null) return a.training_load
  const min = (a.duration_s ?? 0) / 60
  return min * (sportGroup(a.sport) === 'other' ? 0.6 : 1.2)
}

const K_FIT = 1 - Math.exp(-1 / 42)
const K_FAT = 1 - Math.exp(-1 / 7)

/** Fitness (42 Tage), Ermüdung (7 Tage) und Form am Tag `today`, wie formOn() in der App. */
export function formToday(activities: WActivity[], today: string): { fitness: number; fatigue: number; form: number } {
  const load = new Map<string, number>()
  for (const a of activities) load.set(a.local_date, (load.get(a.local_date) ?? 0) + activityLoad(a))
  const first = activities.reduce((m, a) => (a.local_date < m ? a.local_date : m), today)
  let fit = 0
  let fat = 0
  let form = 0
  // Wie in der App: Fitness und Ermüdung mit dem heutigen Training, Form vom Morgen vor dem Training.
  for (let d = first; d <= today; d = addDays(d, 1)) {
    form = fit - fat
    const l = load.get(d) ?? 0
    fit += (l - fit) * K_FIT
    fat += (l - fat) * K_FAT
  }
  return { fitness: Math.round(fit), fatigue: Math.round(fat), form: Math.round(form) }
}

export function formZone(form: number): { label: string; status: 'good' | 'warning' | 'serious' } {
  if (form > 25) return { label: 'Sehr frisch', status: 'warning' }
  if (form > 5) return { label: 'Frisch', status: 'good' }
  if (form >= -10) return { label: 'Ausgeglichen', status: 'good' }
  if (form >= -30) return { label: 'Im Aufbau', status: 'good' }
  return { label: 'Überlastet', status: 'serious' }
}

// ---------- nächstes Workout ----------

/**
 * Heute geplante Einheiten, die schon zu einer Aktivität von heute passen (gleiche Sportart), zählen als erledigt,
 * auch wenn die App die Aktivität noch nicht zugeordnet hat (das macht sie erst beim Öffnen).
 */
export function nextWorkout(
  plan: WWorkout[],
  events: WEvent[],
  activities: WActivity[],
  today: string,
): { workout: WWorkout | null; todayDone: boolean } {
  const relevant = plan.filter((w) => w.sport !== 'rest' && !isOptional(w) && w.date >= today)
  const used = new Set(plan.map((w) => w.activity_id).filter((x): x is number => x != null))
  const freeToday = activities.filter((a) => a.local_date === today && !used.has(a.id))
  const doneToday = new Set<string>()
  for (const w of relevant.filter((x) => x.date === today && x.status === 'planned')) {
    const i = freeToday.findIndex((a) => sportGroup(a.sport) === planGroup(w.sport))
    if (i >= 0) {
      doneToday.add(w.id)
      freeToday.splice(i, 1)
    }
  }
  const prio = new Set(events.filter((e) => e.priority).map((e) => e.id))
  const open = relevant
    .filter((w) => w.status === 'planned' && !doneToday.has(w.id))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        Number(prio.has(b.event_id)) - Number(prio.has(a.event_id)) ||
        Number(b.key_session) - Number(a.key_session),
    )
  const todays = relevant.filter((w) => w.date === today && w.status !== 'skipped')
  const todayDone = todays.length > 0 && todays.every((w) => w.status === 'done' || doneToday.has(w.id))
  return { workout: open[0] ?? null, todayDone }
}

// ---------- alles zusammen ----------

export function buildWidget(
  input: { activities: WActivity[]; plan: WWorkout[]; events: WEvent[]; days: WDay[] },
  now: Date,
): WidgetData {
  const today = berlinDate(now)
  const { workout, todayDone } = nextWorkout(input.plan, input.events, input.activities, today)
  const f = formToday(input.activities, today)
  const weekFrom = addDays(today, -6)
  const week = Math.round(input.activities.filter((a) => a.local_date >= weekFrom && a.local_date <= today).reduce((s, a) => s + activityLoad(a), 0))
  // Garmin trägt den Schlaf der letzten Nacht beim heutigen Datum ein. Fehlt er noch, gilt die Nacht davor.
  const days = [...input.days].filter((d) => d.date <= today).sort((a, b) => b.date.localeCompare(a.date))
  const s = days.find((d) => d.sleep_s != null && d.sleep_s > 0)
  const h = days.find((d) => d.hrv_last_night != null)
  return {
    updated: now.toISOString(),
    today,
    todayDone,
    workout: workout && {
      date: workout.date,
      when: whenLabel(workout.date, today),
      title: workout.title,
      sport: workout.sport,
      kind: workout.kind,
      duration_min: workout.duration_min,
      distance_km: workout.distance_km,
      key_session: workout.key_session,
      event: input.events.find((e) => e.id === workout.event_id)?.name ?? null,
    },
    load: { week, ...f, ...formZone(f.form) },
    sleep: s ? { date: s.date, hours: Math.round((s.sleep_s! / 3600) * 10) / 10, score: s.sleep_score } : null,
    hrv: h ? { date: h.date, value: h.hrv_last_night!, status: h.hrv_status, low: h.hrv_baseline_low, high: h.hrv_baseline_high } : null,
  }
}

// ---------- Supabase Edge Function ----------

type DenoLike = { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): unknown }
const D = (globalThis as { Deno?: DenoLike }).Deno

/** Vergleich in konstanter Zeit, damit die Antwortzeit nichts über den Schlüssel verrät. */
export function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

if (D) {
  const url = D.env.get('SUPABASE_URL')!
  const key = D.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const get = async <T>(path: string): Promise<T[]> => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
    if (!res.ok) {
      console.error('REST', path.split('?')[0], res.status, await res.text())
      return []
    }
    return (await res.json()) as T[]
  }

  D.serve(async (req) => {
    const want = D.env.get('WIDGET_KEY')
    // Mindestens 20 Zeichen, damit ein vergessener Kurz-Schlüssel nicht alles öffnet.
    if (!want || want.length < 20) return Response.json({ error: 'WIDGET_KEY fehlt oder ist zu kurz' }, { status: 500 })
    const given = req.headers.get('x-widget-key') ?? ''
    if (!sameSecret(given, want)) return Response.json({ error: 'Nicht erlaubt' }, { status: 403 })

    const now = new Date()
    const today = berlinDate(now)
    const [activities, plan, events, days] = await Promise.all([
      // 180 Tage reichen, damit die 42-Tage-Fitness eingeschwungen ist.
      get<WActivity>(`activities?select=id,local_date,sport,training_load,duration_s&local_date=gte.${addDays(today, -180)}`),
      get<WWorkout>(
        `plan_workouts?select=id,event_id,date,sport,kind,title,duration_min,distance_km,key_session,status,activity_id&date=gte.${today}&date=lte.${addDays(today, 30)}&order=date`,
      ),
      get<WEvent>('events?select=id,name,priority'),
      get<WDay>(
        `daily_metrics?select=date,sleep_s,sleep_score,hrv_last_night,hrv_status,hrv_baseline_low,hrv_baseline_high&date=gte.${addDays(today, -3)}&order=date.desc`,
      ),
    ])
    // Aktivitäten von heute, die schon einer Einheit zugeordnet sind, stehen in plan (activity_id) und werden übersprungen.
    return Response.json(buildWidget({ activities, plan, events, days }, now), { headers: { 'Cache-Control': 'no-store' } })
  })
}
