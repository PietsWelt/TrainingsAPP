export type RunEventType = '5k' | '10k' | 'half' | 'marathon'
export type TriEventType = 'tri_sprint' | 'tri_olympic' | 'tri_70_3' | 'tri_ironman'
export type EventType = RunEventType | TriEventType

export const EVENT_TYPES: { value: EventType; label: string }[] = [
  { value: '5k', label: '5 km' },
  { value: '10k', label: '10 km' },
  { value: 'half', label: 'Halbmarathon' },
  { value: 'marathon', label: 'Marathon' },
  { value: 'tri_sprint', label: 'Triathlon Sprint' },
  { value: 'tri_olympic', label: 'Triathlon Olympisch' },
  { value: 'tri_70_3', label: 'Triathlon 70.3' },
  { value: 'tri_ironman', label: 'Triathlon Langdistanz' },
]

export const eventTypeLabel = (t: EventType) => EVENT_TYPES.find((e) => e.value === t)?.label ?? t
export const isTri = (t: EventType): t is TriEventType => t.startsWith('tri_')

export interface RaceEvent {
  id: string
  name: string
  date: string // YYYY-MM-DD
  type: EventType
  goal_time_s: number | null
  days_per_week: number // 3..7
  long_day: number // 0 = Montag … 6 = Sonntag
  notes: string | null
  /** Hauptrennen (A-Rennen), wenn mehrere Pläne gleichzeitig laufen. */
  priority?: boolean
}

export type Sport = 'run' | 'bike' | 'swim' | 'race'
export type Kind =
  | 'easy'
  | 'recovery'
  | 'long'
  | 'strides'
  | 'fartlek'
  | 'tempo'
  | 'intervals'
  | 'race_pace'
  | 'technique'
  | 'brick'
  | 'race'
export type Phase = 'base' | 'build' | 'peak' | 'taper'
export type WorkoutStatus = 'planned' | 'done' | 'skipped'
export type Feedback = 'easy' | 'ok' | 'hard'

/** Ein Schritt für die Uhr. Ohne Zeit und Strecke endet er per Runden-Taste. */
export interface WorkStep {
  type: 'warmup' | 'run' | 'recover' | 'cooldown'
  time_s?: number
  m?: number
  /** Zieltempo in s/km (die Uhr bekommt ein Fenster von ±5 s). */
  pace?: number
  /** Langsame Grenze, falls das Ziel ein Bereich ist (lockere Läufe): dann gilt pace … pace_slow. */
  pace_slow?: number
  /** Puls-Bereich in bpm (ruhige Abschnitte, aus der aeroben Schwelle). Hat auf der Uhr Vorrang vor dem Tempo. */
  hr_low?: number
  hr_high?: number
  note?: string
}
export interface RepeatStep {
  type: 'repeat'
  times: number
  steps: WorkStep[]
}
export type Step = WorkStep | RepeatStep

export interface PlanWorkout {
  id: string
  event_id: string
  date: string
  sport: Sport
  kind: Kind
  title: string
  description: string | null
  duration_min: number | null
  distance_km: number | null
  key_session: boolean
  phase: Phase
  week_index: number
  status: WorkoutStatus
  activity_id: number | null
  moved_from: string | null
  /** Ursprüngliche Werte, falls die Einheit wegen niedriger Readiness angepasst wurde. */
  original?: Pick<PlanWorkout, 'kind' | 'title' | 'description' | 'duration_min' | 'distance_km' | 'key_session' | 'status' | 'steps'> | null
  /** Aufbau für die Uhr (nur bei strukturierten Einheiten). */
  steps?: Step[] | null
  /** Eigene Einschätzung nach der Einheit. */
  feedback?: Feedback | null
  /** Gesetzt, sobald der Sync die Einheit in Garmin Connect angelegt hat. */
  garmin_workout_id?: number | null
}

/** Aktueller Trainingsstand, abgeleitet aus den letzten 6 Wochen Garmin-Daten. */
export interface Fitness {
  weeklyRunKm: number
  longestRunKm: number
  weeklyHours: { swim: number; bike: number; run: number }
  /** Gemessene Schwelle (s/km) als Ausgangspunkt der Tempos; ohne Messwert gelten die Tempos aus der Zielzeit. */
  threshold?: { pace: number; source: 'brustgurt' | 'garmin' | 'bestzeit'; date: string } | null
  /** Puls an der aeroben Schwelle (Brustgurt) für Puls-Ziele bei lockeren Läufen. */
  aetHr?: number | null
}

/** Kennzeichen im Titel: Die Einheit ist ein Angebot (Freitags-Schwimmen). Auslassen gilt nicht als verpasst. */
export const MARK_OPTIONAL = '(optional)'
export const isOptional = (w: Pick<PlanWorkout, 'title'>) => !!w.title?.includes(MARK_OPTIONAL)

/**
 * Urlaub oder eine Woche mit wenig Zeit, von dir eingetragen (YYYY-MM-DD, beide Tage inklusive).
 * An diesen Tagen gibt es nur wenige kurze, optionale Läufe, und die Woche zählt als Entlastungswoche.
 */
export interface PlanBreak {
  id: string
  from: string
  to: string
  /** Was du in der Zeit machst, z. B. „Skiurlaub: 4–5 Tage Snowboard“. */
  note: string
}

export const inBreak = (breaks: PlanBreak[], date: string) => breaks.find((b) => b.from <= date && date <= b.to)

export const PHASE_LABEL: Record<Phase, string> = {
  base: 'Grundlage',
  build: 'Aufbau',
  peak: 'Spitze',
  taper: 'Tapering',
}
