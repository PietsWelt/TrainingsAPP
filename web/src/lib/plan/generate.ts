// Regelbasierter Trainingsplan: Periodisierung (Grundlage → Aufbau → Spitze → Tapering),
// ~8 % Steigerung pro Woche, Entlastung nach 3 Belastungswochen bzw. am Phasenende, ca. 80 % locker / 20 % intensiv.
// Tempos starten bei deiner gemessenen Schwelle und nähern sich dem Ziel um höchstens 3 %.

import { anchorText } from './anchor'
import { addDays, daysBetween, mondayOf } from './dates'
import { inBreak, isTri, MARK_OPTIONAL, type EventType, type PlanBreak, type RepeatStep, type Step, type WorkStep, type Fitness, type Kind, type Phase, type PlanWorkout, type RaceEvent, type RunEventType, type Sport, type TriEventType } from './types'

interface RunSpec {
  km: number
  taper: number
  minKm: number
  peakKm: number
  longMin: number
  longMax: number
}
const RUN: Record<RunEventType, RunSpec> = {
  '5k': { km: 5, taper: 1, minKm: 20, peakKm: 45, longMin: 6, longMax: 14 },
  '10k': { km: 10, taper: 1, minKm: 25, peakKm: 55, longMin: 8, longMax: 18 },
  half: { km: 21.0975, taper: 2, minKm: 30, peakKm: 65, longMin: 10, longMax: 22 },
  marathon: { km: 42.195, taper: 3, minKm: 35, peakKm: 85, longMin: 14, longMax: 32 },
}

interface TriSpec {
  taper: number
  minH: number
  peakH: number
  runLike: RunEventType
}
const TRI: Record<TriEventType, TriSpec> = {
  tri_sprint: { taper: 1, minH: 4, peakH: 7, runLike: '5k' },
  tri_olympic: { taper: 1, minH: 5, peakH: 9, runLike: '10k' },
  tri_70_3: { taper: 2, minH: 6, peakH: 12, runLike: 'half' },
  tri_ironman: { taper: 3, minH: 8, peakH: 16, runLike: 'marathon' },
}

export const raceDistanceKm = (t: EventType): number | null => (isTri(t) ? null : RUN[t].km)

// ---------- Phasen und Umfang ----------

export function phasesFor(weeks: number, taper: number): Phase[] {
  const t = Math.min(taper, weeks)
  const n = weeks - t
  const peak = n >= 5 ? Math.max(1, Math.round(n * 0.2)) : n >= 2 ? 1 : 0
  const base = n >= 6 ? Math.round((n - peak) * 0.45) : Math.floor((n - peak) / 3)
  const build = n - peak - base
  return [...Array(base).fill('base'), ...Array(build).fill('build'), ...Array(peak).fill('peak'), ...Array(t).fill('taper')]
}

// Tapering: Umfang insgesamt um gut 40 % senken, Intensität und Häufigkeit halten (Bosquet et al. 2007).
const TAPER_FACTORS: Record<number, number[]> = { 1: [0.55], 2: [0.65, 0.5], 3: [0.75, 0.6, 0.45] }

/**
 * Entlastungswochen: nach 3 Belastungswochen, oder in der letzten Woche einer Phase, wenn davor
 * mindestens 2 Belastungswochen lagen. Nie im Tapering und nie direkt davor, das Tapering entlastet ohnehin.
 */
export function deloadWeeks(phases: Phase[], forced: boolean[] = []): boolean[] {
  let loads = 0
  return phases.map((p, i) => {
    const next = phases[i + 1]
    if (p === 'taper') {
      loads++
      return false
    }
    // Von dir festgelegt (Urlaub, wenig Zeit): immer Entlastung, danach beginnt der Rhythmus neu.
    if (forced[i]) {
      loads = 0
      return true
    }
    if (next === 'taper') {
      loads++
      return false
    }
    // Die nächste Woche ist schon als Entlastung festgelegt: hier keine zweite.
    const deload = !forced[i + 1] && (loads >= 3 || (next !== undefined && next !== p && loads >= 2))
    loads = deload ? 0 : loads + 1
    return deload
  })
}

/** Wochenumfang je Woche (km oder Stunden). */
export function volumesFor(phases: Phase[], start: number, peak: number, forced: boolean[] = []): number[] {
  const out: number[] = []
  let v = start
  let lastFull = start
  const nTaper = phases.filter((p) => p === 'taper').length
  const taperF = TAPER_FACTORS[nTaper] ?? TAPER_FACTORS[3].slice(-nTaper)
  const deload = deloadWeeks(phases, forced)
  let ti = 0
  phases.forEach((p, i) => {
    if (p === 'taper') {
      out.push(lastFull * taperF[ti++])
    } else if (deload[i]) {
      out.push(lastFull * 0.75) // Entlastungswoche
    } else if (forced[i - 1]) {
      // Nach Urlaub oder einer Woche mit wenig Zeit: etwas unter dem Stand von davor wieder einsteigen, ohne Steigerung.
      out.push(lastFull * 0.9)
    } else {
      out.push(v)
      lastFull = v
      v = Math.min(peak, v * 1.08)
    }
  })
  return out
}

// ---------- Tempobereiche ----------

export interface Paces {
  race: number // s/km
  interval: number
  threshold: number
  marathon: number
  easy: [number, number]
  /** Zieltempo, wenn das Wettkampftempo nach deiner Form langsamer angesetzt ist als das Ziel. */
  goalRace?: number
}

/**
 * Abgeleitet aus der Zielzeit über die Riegel-Formel (T2 = T1 · (D2/D1)^k). Für längere Strecken
 * k = 1,08 statt 1,06: Riegel schätzt Hobbyläufer auf langen Strecken zu schnell
 * (Vickers & Vertosick 2016), sonst würden Marathon- und Grundlagentempo zu schnell.
 */
export function pacesFor(type: EventType, goalS: number | null): Paces | null {
  if (!goalS || isTri(type)) return null
  const d = RUN[type].km
  const pace = (km: number) => (goalS * Math.pow(km / d, km > d ? 1.08 : 1.06)) / km
  const m = pace(42.195)
  return {
    race: goalS / d,
    interval: pace(5),
    threshold: (pace(10) + pace(21.0975)) / 2,
    marathon: m,
    easy: [m * 1.12, m * 1.25],
  }
}

/** Bis zum Tapering werden die Trainingstempos höchstens so viel schneller als deine heutige Schwelle. */
export const MAX_GAIN = 0.03
/** Liegt das Ziel höchstens so weit über deiner Form, wird im Wettkampftempo das Zieltempo trainiert. */
const RACE_REACH = 0.05

/** Tempos zu einer Schwelle: Alle Tempos in `pacesFor()` sind proportional zur Zielzeit. */
export function pacesFromThreshold(type: EventType, pace: number): Paces | null {
  const unit = pacesFor(type, 1)
  return unit ? pacesFor(type, pace / unit.threshold) : null
}

/**
 * Tempos je Woche (0 = erste Woche): Start bei der gemessenen Schwelle, bis zum Tapering (`buildWeeks`)
 * linear zum Ziel, aber höchstens `MAX_GAIN` schneller als heute. Ohne Messwert die Tempos aus der Zielzeit.
 */
export function paceSchedule(type: EventType, goalS: number | null, anchor: number | null | undefined, buildWeeks: number): (week: number) => Paces | null {
  const goal = pacesFor(type, goalS)
  const now = anchor ? pacesFromThreshold(type, anchor) : null
  if (!now) return () => goal
  // Bist du schon schneller als das Ziel, bleibt es bei den heutigen Tempos.
  const end = goal ? Math.min(now.threshold, Math.max(goal.threshold, now.threshold * (1 - MAX_GAIN))) : now.threshold
  const reachable = !goal || goal.threshold >= now.threshold * (1 - RACE_REACH)
  const race = goal && reachable ? goal.race : pacesFromThreshold(type, end)!.race
  return (week) => {
    const f = buildWeeks > 0 ? Math.min(1, Math.max(0, week / buildWeeks)) : 1
    const p = pacesFromThreshold(type, now.threshold + (end - now.threshold) * f)!
    const out: Paces = { ...p, race }
    if (goal && !reachable) out.goalRace = goal.race
    // Beim Marathon ist das Marathontempo das Wettkampftempo.
    if (type === 'marathon') out.marathon = race
    return out
  }
}

/**
 * Schwelle, mit der die nächsten Einheiten im Plan gerechnet sind: aus dem Tempo des nächsten lockeren
 * Abschnitts zurückgerechnet (locker und Schwelle stehen in `pacesFor()` in festem Verhältnis).
 */
export function planThreshold(workouts: PlanWorkout[], type: EventType, today: string): number | null {
  const unit = pacesFor(type, 1)
  if (!unit) return null
  const easyStep = (steps: Step[] | null | undefined): WorkStep | undefined =>
    steps?.flatMap((s) => (s.type === 'repeat' ? s.steps : [s])).find((s) => s.pace != null && s.pace_slow != null)
  for (const w of workouts) {
    if (w.date <= today || w.status !== 'planned' || w.sport !== 'run' || w.original) continue
    const s = easyStep(w.steps)
    if (s) return s.pace! / (unit.easy[0] / unit.threshold)
  }
  return null
}

/** Ab dieser Abweichung zwischen gemessener Schwelle und Plan bietet die App an, die Tempos anzupassen. */
export const RETUNE_AT = 0.03

export function fmtPace(s: number): string {
  const m = Math.floor(s / 60)
  const r = Math.round(s % 60)
  return r === 60 ? `${m + 1}:00` : `${m}:${String(r).padStart(2, '0')}`
}

type Zone = 'easy' | 'threshold' | 'interval' | 'race' | 'marathon'
const ZONE_TEXT: Record<Zone, string> = {
  easy: 'locker, Zone 2',
  threshold: 'Schwelle, Zone 4, „angenehm hart“',
  interval: '5-km-Tempo, Zone 5',
  race: 'Wettkampftempo',
  marathon: 'Marathontempo',
}
function at(z: Zone, p: Paces | null): string {
  if (!p) return ZONE_TEXT[z]
  if (z === 'easy') return `${fmtPace(p.easy[1])}–${fmtPace(p.easy[0])}/km`
  if (p.goalRace && (z === 'race' || (z === 'marathon' && p.marathon === p.race)))
    return `Zieltempo ${fmtPace(p.goalRace)}/km, nach deiner Form realistisch ${fmtPace(p.race)}/km`
  return `${fmtPace(p[z])}/km`
}

// ---------- Wochenvorlagen ----------

/** Wochentag des optionalen Schwimmens (0 = Montag): Freitag. */
export const SWIM_DAY = 4

type RunRole = 'Q1' | 'Q2' | 'E' | 'R' | 'L'
// Basis: langer Lauf am Sonntag (Index 6); wird auf den gewünschten Tag rotiert.
const RUN_TEMPLATES: Record<number, Partial<Record<number, RunRole>>> = {
  3: { 1: 'Q1', 3: 'E', 6: 'L' },
  4: { 1: 'Q1', 2: 'E', 4: 'Q2', 6: 'L' },
  5: { 0: 'E', 1: 'Q1', 3: 'Q2', 4: 'E', 6: 'L' },
  6: { 0: 'E', 1: 'Q1', 2: 'E', 3: 'Q2', 5: 'E', 6: 'L' },
  7: { 0: 'R', 1: 'Q1', 2: 'E', 3: 'Q2', 4: 'E', 5: 'E', 6: 'L' },
}

type TriRole = 'S' | 'RQ' | 'BQ' | 'BL' | 'RL' | 'RE'
// Basis: lange Radausfahrt am Samstag (Index 5), langer Lauf am Sonntag.
const TRI_TEMPLATES: Record<number, Partial<Record<number, TriRole>>> = {
  3: { 1: 'S', 3: 'RQ', 5: 'BL' },
  4: { 1: 'S', 3: 'RQ', 5: 'BL', 6: 'RL' },
  5: { 0: 'S', 1: 'RQ', 3: 'BQ', 5: 'BL', 6: 'RL' },
  6: { 0: 'S', 1: 'RQ', 2: 'S', 3: 'BQ', 5: 'BL', 6: 'RL' },
  7: { 0: 'S', 1: 'RQ', 2: 'S', 3: 'BQ', 4: 'RE', 5: 'BL', 6: 'RL' },
}

function rotate<T>(tpl: Partial<Record<number, T>>, baseLong: number, longDay: number): [number, T][] {
  const shift = (longDay - baseLong + 7) % 7
  return Object.entries(tpl).map(([d, r]) => [(Number(d) + shift) % 7, r as T])
}

/**
 * Freitag ohne harte Einheit, weil dort das optionale Schwimmen liegt (nach dem Schwimmen gehen lockere
 * Läufe, harte nicht). Liegt eine harte Einheit auf Freitag, wandert sie auf einen Tag ohne harte oder
 * lange Einheit davor und danach (notfalls neben dem langen Lauf), bevorzugt einen freien Tag, sonst tauscht
 * sie mit einem lockeren Lauf. Passt kein Tag, bleibt sie am Freitag.
 */
export function keepFridayEasy<T extends string>(layout: [number, T][], hard: readonly T[], long: readonly T[]): [number, T][] {
  const at = new Map(layout)
  const q = at.get(SWIM_DAY)
  if (!q || !hard.includes(q)) return layout
  const role = (d: number) => (d === SWIM_DAY ? undefined : at.get(((d % 7) + 7) % 7))
  // Erst ohne harte oder lange Einheit daneben, sonst nur ohne harte daneben (neben dem langen Lauf ist es vertretbar).
  const pick = (heavy: (r: T | undefined) => boolean) =>
    [0, 1, 2, 3, 5, 6]
      .filter((d) => !heavy(role(d)) && !long.includes(role(d) as T) && !heavy(role(d - 1)) && !heavy(role(d + 1)))
      .sort((a, b) => Number(at.has(a)) - Number(at.has(b)) || Math.abs(a - SWIM_DAY) - Math.abs(b - SWIM_DAY))[0]
  const isHard = (r: T | undefined) => r !== undefined && hard.includes(r)
  const to = pick((r) => isHard(r) || (r !== undefined && long.includes(r))) ?? pick(isHard)
  if (to === undefined) return layout
  const there = at.get(to)
  return layout.map(([d, r]): [number, T] => (d === SWIM_DAY ? [to, r] : d === to && there ? [SWIM_DAY, r] : [d, r]))
}

// ---------- Einheiten ----------

interface Draft {
  sport: Sport
  kind: Kind
  title: string
  description: string
  duration_min: number | null
  distance_km: number | null
  key_session: boolean
  steps?: Step[]
}

const r1 = (x: number) => Math.round(x * 10) / 10
const r5 = (x: number) => Math.max(20, Math.round(x / 5) * 5)

/** Mittleres lockeres Tempo in s/km (ohne Tempos 6:00/km). */
const easyMid = (p: Paces | null) => (p ? (p.easy[0] + p.easy[1]) / 2 : 360)

function runMinutes(km: number, p: Paces | null, factor = 1): number {
  return Math.round((km * easyMid(p) * factor) / 60 / 5) * 5
}

/**
 * Geschätzte Dauer (s) und Strecke (m) eines Ablaufs, inklusive Ein- und Auslaufen und Trabpausen.
 * Schritte ohne Tempo-Ziel (Einlaufen, Pausen, nur Puls) zählen mit `easyPace`, Bereiche mit ihrer Mitte.
 * Schritte bis zur Rundentaste zählen nicht.
 */
export function stepTotals(steps: Step[], easyPace: number): { s: number; m: number } {
  let s = 0
  let m = 0
  for (const st of steps) {
    const list = st.type === 'repeat' ? st.steps : [st]
    const times = st.type === 'repeat' ? st.times : 1
    for (const x of list) {
      const pace = x.pace ? (x.pace_slow ? (x.pace + x.pace_slow) / 2 : x.pace) : easyPace
      const sec = x.time_s ?? (x.m ? (x.m / 1000) * pace : 0)
      s += sec * times
      m += (x.m ?? (sec / pace) * 1000) * times
    }
  }
  return { s, m }
}

/** Dauer und Strecke aus dem Ablauf, damit Ein- und Auslaufen und Pausen in der Zeitangabe stecken. */
function fitToSteps(d: Draft, p: Paces | null): Draft {
  if (!d.steps?.length) return d
  const t = stepTotals(d.steps, easyMid(p))
  return { ...d, duration_min: r5(t.s / 60), distance_km: r1(t.m / 1000) }
}

// Bausteine für die Uhr
const WU: WorkStep = { type: 'warmup', time_s: 12 * 60, note: 'Locker einlaufen' }
const CD: WorkStep = { type: 'cooldown', time_s: 10 * 60, note: 'Locker auslaufen' }
const work = (x: Omit<WorkStep, 'type'>): WorkStep => ({ type: 'run', ...x })
const jog = (x: Omit<WorkStep, 'type'>): WorkStep => ({ type: 'recover', note: 'Traben', ...x })
const repeat = (times: number, ...steps: WorkStep[]): RepeatStep => ({ type: 'repeat', times, steps })
const pz = (z: Exclude<Zone, 'easy'>, p: Paces | null) => (p ? Math.round(p[z]) : undefined)
const easyPace = (p: Paces | null) => (p ? { pace: Math.round(p.easy[0]), pace_slow: Math.round(p.easy[1]) } : {})

/**
 * Puls-Bereich für ruhige Abschnitte aus der aeroben Schwelle (AeT). Locker und lang: AeT − 20 bis AeT,
 * passend zur Auswertung (zu hart ab AeT + 5, zu leicht unter AeT − 20). Regeneration: AeT − 30 bis AeT − 10.
 */
export function hrRange(aet: number, recovery = false): { hr_low: number; hr_high: number } {
  return recovery ? { hr_low: aet - 30, hr_high: aet - 10 } : { hr_low: aet - 20, hr_high: aet }
}
const easyTarget = (p: Paces | null, aet: number | null | undefined) => ({ ...easyPace(p), ...(aet ? hrRange(aet) : {}) })
export const hrText = (aet: number | null | undefined, recovery = false) => {
  if (!aet) return ''
  const r = hrRange(aet, recovery)
  return ` Puls ${r.hr_low}–${r.hr_high}${recovery ? '' : ', das Tempo ist nur Orientierung'}.`
}
const meters = (km: number) => Math.round(km * 10) * 100

/** Qualitätseinheit (bzw. lockerer Lauf mit Steigerungen). Dauer und Strecke folgen dem Ablauf. */
function runQuality(slot: 'Q1' | 'Q2', type: RunEventType, phase: Phase, pw: number, km: number, p: Paces | null, aet?: number | null): Draft {
  return fitToSteps(qualityDraft(slot, type, phase, pw, km, p, aet), p)
}

function qualityDraft(slot: 'Q1' | 'Q2', type: RunEventType, phase: Phase, pw: number, km: number, p: Paces | null, aet?: number | null): Draft {
  const short = type === '5k' || type === '10k'
  const base = { sport: 'run' as Sport, distance_km: r1(km), duration_min: runMinutes(km, p, 0.92), key_session: true }
  const wu = 'Ein- und Auslaufen je 10–15 min locker.'
  const strides = (n: number): Draft => ({
    ...base,
    kind: 'strides',
    key_session: false,
    title: 'Lockerer Lauf mit Steigerungen',
    description: `Locker (${at('easy', p)}), am Ende ${n} × 20 s Steigerungen.${hrText(aet)}`,
    steps: [work({ m: Math.max(1000, meters(km - 0.5)), note: 'Locker', ...easyTarget(p, aet) }), repeat(n, work({ time_s: 20, note: 'Steigerung' }), jog({ time_s: 60 })), CD],
  })
  if (phase === 'base') {
    if (slot === 'Q1') {
      const n = 6 + Math.min(pw, 4)
      return {
        ...base,
        kind: 'fartlek',
        title: 'Fahrtspiel',
        description: `${n} × 1 min zügig (${at('threshold', p)}) / 1 min locker. ${wu}`,
        steps: [WU, repeat(n, work({ time_s: 60, pace: pz('threshold', p), note: 'Zügig' }), jog({ time_s: 60 })), CD],
      }
    }
    return strides(6)
  }
  if (phase === 'build') {
    if (slot === 'Q1') {
      const reps = Math.min(4, 2 + Math.floor(pw / 2))
      const len = short ? 8 : 10 + (pw % 2) * 2
      return {
        ...base,
        kind: 'tempo',
        title: 'Schwellenlauf',
        description: `${reps} × ${len} min @ ${at('threshold', p)}, 2 min Trabpause. ${wu}`,
        steps: [WU, repeat(reps, work({ time_s: len * 60, pace: pz('threshold', p), note: 'Schwelle' }), jog({ time_s: 120 })), CD],
      }
    }
    if (short) {
      const n = 5 + Math.min(pw, 3)
      return {
        ...base,
        kind: 'intervals',
        title: 'Intervalle',
        description: `${n} × 800 m @ ${at('interval', p)}, 400 m Trabpause. ${wu}`,
        steps: [WU, repeat(n, work({ m: 800, pace: pz('interval', p) }), jog({ m: 400 })), CD],
      }
    }
    if (type === 'half') {
      const n = 4 + Math.min(pw, 2)
      return {
        ...base,
        kind: 'intervals',
        title: 'Intervalle',
        description: `${n} × 1 km @ ${at('interval', p)}, 2 min Trabpause. ${wu}`,
        steps: [WU, repeat(n, work({ m: 1000, pace: pz('interval', p) }), jog({ time_s: 120 })), CD],
      }
    }
    const mk = 8 + 2 * Math.min(pw, 4)
    return {
      ...base,
      kind: 'race_pace',
      title: 'Marathontempo',
      description: `${mk} km @ ${at('marathon', p)}. ${wu}`,
      steps: [WU, work({ m: mk * 1000, pace: pz('marathon', p), note: 'Marathontempo' }), CD],
    }
  }
  if (phase === 'peak') {
    if (slot === 'Q1') {
      const blocks: Record<RunEventType, [number, number, number]> = {
        '5k': [6, 1000, 120],
        '10k': [4, 2000, 120],
        half: pw === 0 ? [2, 5000, 180] : [3, 4000, 120],
        marathon: [1, (12 + 2 * Math.min(pw, 2)) * 1000, 0],
      }
      const [n, m, pause] = blocks[type]
      const text = n === 1 ? `${m / 1000} km @ RACE am Stück.` : `${n} × ${m / 1000} km @ RACE, ${pause / 60} min Trabpause.`
      const steps: Step[] =
        n === 1
          ? [WU, work({ m, pace: pz('race', p), note: 'Wettkampftempo' }), CD]
          : [WU, repeat(n, work({ m, pace: pz('race', p), note: 'Wettkampftempo' }), jog({ time_s: pause })), CD]
      return { ...base, kind: 'race_pace', title: 'Wettkampftempo', description: `${text.replace('RACE', at('race', p))} ${wu}`, steps }
    }
    if (short)
      return {
        ...base,
        kind: 'intervals',
        title: 'Kurze Intervalle',
        description: `8 × 400 m schnell (schneller als ${at('interval', p)}), 200 m Trabpause. ${wu}`,
        steps: [WU, repeat(8, work({ m: 400, pace: p ? Math.round(p.interval - 8) : undefined, note: 'Schnell' }), jog({ m: 200 })), CD],
      }
    return {
      ...base,
      kind: 'tempo',
      title: 'Schwellenlauf',
      description: `3 × 10 min @ ${at('threshold', p)}, 2 min Trabpause. ${wu}`,
      steps: [WU, repeat(3, work({ time_s: 600, pace: pz('threshold', p), note: 'Schwelle' }), jog({ time_s: 120 })), CD],
    }
  }
  // taper
  if (slot === 'Q1')
    return {
      ...base,
      kind: 'race_pace',
      title: 'Kurz und knackig',
      description: `4 × 1 km @ ${at('race', p)}, 2 min Trabpause. ${wu}`,
      steps: [WU, repeat(4, work({ m: 1000, pace: pz('race', p), note: 'Wettkampftempo' }), jog({ time_s: 120 })), CD],
    }
  return strides(4)
}

/** Längste Dauer eines langen Laufs in Minuten: Darüber steigen Ermüdung und Verletzungsrisiko stärker als der Nutzen. */
export const LONG_MAX_MIN: Record<RunEventType, number> = { '5k': 90, '10k': 105, half: 150, marathon: 180 }

/** Strecke, die in `LONG_MAX_MIN` passt (mit dem Faktor 1,03 wie in `runMinutes` für lange Läufe). */
export function longCapKm(type: RunEventType, p: Paces | null): number {
  return (LONG_MAX_MIN[type] * 60) / (easyMid(p) * 1.03)
}

const fmtHours = (min: number) => (min % 60 ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h` : `${min / 60} h`)

function runLong(type: RunEventType, phase: Phase, pw: number, km: number, p: Paces | null, capped = false, aet?: number | null): Draft {
  let description = `Ruhig und gleichmäßig (${at('easy', p)}).`
  let steps: Step[] | undefined
  const total = meters(km)
  steps = p || aet ? [work({ m: total, note: 'Ruhig', ...easyTarget(p, aet) })] : undefined
  if (phase === 'build' && type !== '5k') {
    description += ' Die letzten 2 km etwas zügiger.'
    steps = [work({ m: Math.max(1000, total - 2000), note: 'Ruhig', ...easyTarget(p, aet) }), work({ m: 2000, note: 'Etwas zügiger' })]
  }
  if (phase === 'peak' && type === 'marathon') {
    const fast = 6 + 2 * Math.min(pw, 2)
    description = `Ruhig beginnen, die letzten ${fast} km im ${at('marathon', p)}.`
    steps = [work({ m: Math.max(1000, total - fast * 1000), note: 'Ruhig', ...easyTarget(p, aet) }), work({ m: fast * 1000, pace: pz('marathon', p), note: 'Marathontempo' })]
  }
  if (phase === 'peak' && type === 'half') {
    description = `Ruhig beginnen, die letzten 4 km im ${at('race', p)}.`
    steps = [work({ m: Math.max(1000, total - 4000), note: 'Ruhig', ...easyTarget(p, aet) }), work({ m: 4000, pace: pz('race', p), note: 'Wettkampftempo' })]
  }
  description += hrText(aet)
  if (capped) description += ` Höchstens ${fmtHours(LONG_MAX_MIN[type])}, auch wenn du dafür nicht die volle Strecke schaffst.`
  return { sport: 'run', kind: 'long', title: 'Langer Lauf', description, distance_km: r1(km), duration_min: runMinutes(km, p, 1.03), key_session: true, steps }
}

function runEasy(km: number, p: Paces | null, recovery = false, aet?: number | null): Draft {
  return {
    sport: 'run',
    kind: recovery ? 'recovery' : 'easy',
    title: recovery ? 'Regenerationslauf' : 'Lockerer Lauf',
    description: (recovery ? 'Sehr locker, Zone 1. Lieber zu langsam als zu schnell.' : `Locker (${at('easy', p)}). Du solltest dich unterhalten können.`) + hrText(aet, recovery),
    distance_km: r1(km),
    duration_min: runMinutes(km, p, recovery ? 1.08 : 1),
    key_session: false,
    // Regeneration ohne Tempovorgabe: lieber langsamer als die Uhr verlangt. Mit Schwelle gibt es ein Puls-Ziel.
    steps: recovery
      ? aet
        ? [work({ m: meters(km), note: 'Sehr locker', ...hrRange(aet, true) })]
        : undefined
      : p || aet
        ? [work({ m: meters(km), note: 'Locker', ...easyTarget(p, aet) })]
        : undefined,
  }
}

function runWeek(type: RunEventType, phase: Phase, pw: number, km: number, roles: RunRole[], p: Paces | null, longCap = Infinity, aet?: number | null): Map<RunRole, Draft> {
  const spec = RUN[type]
  const wanted = Math.min(longCap, spec.longMax, Math.max(spec.longMin * (phase === 'taper' ? 0.7 : 1), km * 0.3))
  const timeCap = longCapKm(type, p)
  const long = Math.min(wanted, timeCap)
  const q = Math.min(16, Math.max(6, km * 0.17))
  const easyRoles = roles.filter((r) => r === 'E' || r === 'R').length
  const q1 = runQuality('Q1', type, phase, pw, q, p, aet)
  const q2 = runQuality('Q2', type, phase, pw, q, p, aet)
  // Tatsächliche Strecke der Qualitätseinheiten (mit Ein- und Auslaufen), damit der Wochenumfang stimmt.
  const qKm = roles.reduce((a, r) => a + (r === 'Q1' ? (q1.distance_km ?? q) : r === 'Q2' ? (q2.distance_km ?? q) : 0), 0)
  // Ein lockerer Lauf soll nie länger als ~70 % des langen Laufs werden; bei wenigen Tagen sinkt dann der Wochenumfang.
  const easy = easyRoles ? Math.min(long * 0.7, Math.max(4, (km - long - qKm) / easyRoles)) : 0
  const m = new Map<RunRole, Draft>()
  m.set('Q1', q1)
  m.set('Q2', q2)
  m.set('L', runLong(type, phase, pw, long, p, wanted > timeCap, aet))
  m.set('E', runEasy(easy, p, false, aet))
  m.set('R', runEasy(Math.min(easy, 6), p, true, aet))
  return m
}

function triWeek(type: TriEventType, phase: Phase, pw: number, hours: number, roles: TriRole[]): Map<TriRole, Draft> {
  const has = (r: TriRole) => roles.includes(r)
  const nSwim = roles.filter((r) => r === 'S').length
  const swim = (hours * 0.2 * 60) / Math.max(1, nSwim)
  const bike = hours * 0.5 * 60
  const run = hours * 0.3 * 60
  const bl = has('BQ') ? bike * 0.6 : bike
  const bq = bike * 0.4
  const [rl, rq, re] = has('RE') ? [0.45, 0.3, 0.25] : has('RL') ? [0.55, 0.45, 0] : [0, 1, 0]
  const m = new Map<TriRole, Draft>()
  const d = (sport: Sport, kind: Kind, title: string, description: string, min: number, key: boolean): Draft => ({
    sport,
    kind,
    title,
    description,
    duration_min: r5(min),
    distance_km: null,
    key_session: key,
  })

  const swimText: Record<Phase, [Kind, string, string]> = {
    base: ['technique', 'Schwimmen: Technik', '200 m einschwimmen, 8 × 50 m Technikübungen, 6 × 100 m locker.'],
    build: ['intervals', 'Schwimmen: Intervalle', '300 m einschwimmen, 8–10 × 100 m zügig mit 20 s Pause, 200 m aus.'],
    peak: ['race_pace', 'Schwimmen: Wettkampftempo', '300 m einschwimmen, 4 × 400 m im Wettkampftempo mit 30 s Pause.'],
    taper: ['easy', 'Schwimmen: locker', 'Locker schwimmen, zwischendurch 4 × 50 m zügig.'],
  }
  const bikeQ: Record<Phase, [Kind, string, string]> = {
    base: ['easy', 'Rad: Trittfrequenz', 'Locker (Zone 2) mit 5 × 3 min hoher Trittfrequenz (100+ U/min).'],
    build: ['tempo', 'Rad: Sweet Spot', '3 × 12 min knapp unter der Schwelle (Zone 3–4), 4 min locker dazwischen.'],
    peak: ['race_pace', 'Rad: Wettkampfintensität', '2 × 20 min im geplanten Wettkampftempo, 5 min locker dazwischen.'],
    taper: ['race_pace', 'Rad: kurz und knackig', 'Locker mit 3 × 5 min im Wettkampftempo.'],
  }

  const [sk, st, sd] = swimText[phase]
  m.set('S', d('swim', sk, st, sd, swim, phase !== 'taper' && phase !== 'base'))
  const [bk, bt, bd] = bikeQ[phase]
  m.set('BQ', d('bike', bk, bt, bd, bq, phase !== 'base'))
  const brick = phase === 'build' || phase === 'peak'
  m.set(
    'BL',
    d(
      'bike',
      brick ? 'brick' : 'long',
      brick ? 'Lange Ausfahrt + Koppellauf' : 'Lange Ausfahrt',
      brick ? 'Ruhig (Zone 2), direkt danach 15–20 min Laufen im Wettkampftempo.' : 'Ruhig und gleichmäßig (Zone 2). Verpflegung üben.',
      bl,
      true,
    ),
  )
  const rqd = runQuality('Q1', TRI[type].runLike, phase, pw, 8, null)
  // Mit Ablauf gilt dessen Dauer (inklusive Ein- und Auslaufen), sonst der Anteil am Wochenbudget.
  const rqSteps = rqd.kind === 'strides' ? undefined : rqd.steps
  m.set('RQ', { ...d('run', rqd.kind, `Laufen: ${rqd.title}`, rqd.description, rqSteps ? (rqd.duration_min ?? run * rq) : run * rq, rqd.key_session), steps: rqSteps })
  m.set('RL', d('run', 'long', 'Langer Lauf', 'Ruhig und gleichmäßig (Zone 2).', run * rl, true))
  m.set('RE', d('run', 'easy', 'Lockerer Lauf', 'Locker (Zone 2).', run * re, false))
  return m
}

// ---------- Optionales Schwimmen ----------

/** Lockeres Schwimmen als Ausgleich zum Laufen, ohne Belastung für die Beine. In Tapering und Spitze kürzer. */
export function optionalSwim(phase: Phase): Draft {
  const short = phase === 'taper' || phase === 'peak'
  return {
    sport: 'swim',
    kind: 'easy',
    title: `Schwimmen ${MARK_OPTIONAL}`,
    description: `Optional. Locker schwimmen, ${short ? '20–30' : '30–45'} min, z. B. Technik und lockere Bahnen. Kein Tempo, die Beine sollen sich erholen. Wenn du es auslässt, ändert sich am Plan nichts.`,
    duration_min: short ? 30 : 40,
    distance_km: null,
    key_session: false,
  }
}

// ---------- Urlaub ----------

/** Kurzer, optionaler Lauf im Urlaub: Wenn du Lust hast, sonst nicht. */
function breakRun(b: PlanBreak, p: Paces | null): Draft {
  return {
    sport: 'run',
    kind: 'easy',
    title: `Lockerer Lauf ${MARK_OPTIONAL}`,
    description: `${b.note || 'Urlaub'}. Laufen nur, wenn du Lust hast: 30 min ganz locker, kein Tempo. Die Woche zählt als Entlastungswoche.`,
    duration_min: 30,
    distance_km: r1((30 * 60) / easyMid(p)),
    key_session: false,
  }
}

// ---------- Rennwoche ----------

function raceWeek(event: RaceEvent, p: Paces | null): [number, Draft][] {
  const tri = isTri(event.type)
  const dpw = event.days_per_week
  const out: [number, Draft][] = []
  const easy = (min: number, sport: Sport = 'run'): Draft => ({
    sport,
    kind: 'easy',
    title: sport === 'swim' ? 'Schwimmen: locker' : sport === 'bike' ? 'Rad: locker' : 'Lockerer Lauf',
    description: 'Locker, nichts mehr erzwingen. Beine frisch halten.',
    duration_min: min,
    distance_km: null,
    key_session: false,
  })
  const sharpener: Draft = fitToSteps({
    sport: 'run',
    kind: 'race_pace',
    title: 'Vorbelastung',
    description: `15 min einlaufen, 3 × 1 km @ ${at('race', p)} mit 2 min Pause, auslaufen.`,
    duration_min: 40,
    distance_km: null,
    key_session: true,
    steps: [{ ...WU, time_s: 15 * 60 }, repeat(3, work({ m: 1000, pace: pz('race', p), note: 'Wettkampftempo' }), jog({ time_s: 120 })), CD],
  }, p)
  if (tri) {
    out.push([-5, easy(30, 'swim')])
    out.push([-4, { ...easy(60, 'bike'), title: 'Rad: Vorbelastung', description: 'Locker mit 3 × 3 min im Wettkampftempo.', kind: 'race_pace', key_session: true }])
    out.push([-3, easy(30)])
    if (dpw >= 5) out.push([-1, { ...easy(20, 'bike'), title: 'Material-Check', description: '20 min Rad und 10 min Laufen ganz locker, alles fürs Rennen testen.' }])
  } else {
    if (dpw >= 4) out.push([-5, easy(35)])
    out.push([dpw >= 4 ? -3 : -4, sharpener])
    if (dpw <= 3) out.push([-2, easy(30)])
    if (dpw >= 5) out.push([-1, { ...easy(20), title: 'Lockerer Lauf mit Steigerungen', description: '20 min ganz locker, 4 kurze Steigerungen.' }])
  }
  const km = raceDistanceKm(event.type)
  out.push([
    0,
    {
      sport: 'race',
      kind: 'race',
      title: event.name,
      description: event.goal_time_s ? `Wettkampf. Ziel: ${fmtDuration(event.goal_time_s)}. Viel Erfolg!` : 'Wettkampf. Viel Erfolg!',
      duration_min: event.goal_time_s ? Math.round(event.goal_time_s / 60) : null,
      distance_km: km ? r1(km) : null,
      key_session: true,
    },
  ])
  return out
}

export function fmtDuration(s: number): string {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')} h` : `${m}:${String(sec).padStart(2, '0')} min`
}

// ---------- Hauptfunktion ----------

/** Höchstens so viele Stunden Laufen pro Woche in der Spitze (Startwerte, nach den ersten Plänen nachjustieren). */
export const PEAK_HOURS: Record<RunEventType, number> = { '5k': 5, '10k': 6, half: 7, marathon: 8.5 }

/** Spitzenumfang in km: höchstens `PEAK_HOURS` beim mittleren lockeren Tempo. */
export function peakKm(type: RunEventType, p: Paces | null): number {
  return p ? Math.min(RUN[type].peakKm, (PEAK_HOURS[type] * 3600) / ((p.easy[0] + p.easy[1]) / 2)) : RUN[type].peakKm
}

/** Einleitung des Quellen-Hinweises in der Beschreibung. */
export const PACE_SOURCE = 'Tempo nach'

const hasPace = (steps: Step[] | undefined): boolean => !!steps?.some((s) => (s.type === 'repeat' ? hasPace(s.steps) : s.pace != null))

/**
 * Erstellt alle Einheiten ab morgen bis zum Renntag.
 * `today` als YYYY-MM-DD, `newId` liefert eindeutige IDs.
 * `planStart`: erster Tag eines schon laufenden Plans. Dann gelten die Phasen (Grundlage, Aufbau, Spitze,
 * Tapering) und Wochennummern ab diesem Tag, und neu geplant wird nur der Rest. Sonst würde jedes
 * Neuplanen die Grundlage wieder bei heute beginnen und den ganzen Plan nach hinten schieben.
 * Umfang und Tempos starten trotzdem bei deinem heutigen Stand.
 * `breaks`: Urlaub oder Wochen mit wenig Zeit. Eine Woche, die zu mindestens 4 Tagen darin liegt, ist eine
 * Entlastungswoche. An den Tagen selbst gibt es höchstens 2 kurze, optionale Läufe pro Woche, sonst nichts.
 */
export function generatePlan(event: RaceEvent, fitness: Fitness, today: string, newId: () => string, planStart?: string, breaks: PlanBreak[] = []): PlanWorkout[] {
  const start = addDays(today, 1)
  if (event.date < start) return []
  const raceMonday = mondayOf(event.date)
  const firstMonday = planStart && planStart < start ? mondayOf(planStart) : mondayOf(start)
  const weeks = daysBetween(firstMonday, raceMonday) / 7 + 1
  // Wochen des Plans, die schon vorbei sind (bzw. vor morgen beginnen): nicht neu erzeugen.
  const skip = Math.min(weeks - 1, daysBetween(firstMonday, mondayOf(start)) / 7)
  const tri = isTri(event.type)
  const spec = tri ? TRI[event.type as TriEventType] : RUN[event.type as RunEventType]
  const allPhases = phasesFor(weeks, spec.taper)
  const phases = allPhases.slice(skip)
  const anchor = tri ? null : fitness.threshold
  const pacesFrom = paceSchedule(event.type, event.goal_time_s, anchor?.pace, phases.filter((p) => p !== 'taper').length)
  const pacesAt = (w: number) => pacesFrom(w - skip)
  const dpw = Math.min(7, Math.max(3, event.days_per_week))

  // Wochen, die zu mindestens 4 Tagen im Urlaub liegen, sind Entlastungswochen.
  const forced = allPhases.map((_, w) => [0, 1, 2, 3, 4, 5, 6].filter((d) => inBreak(breaks, addDays(firstMonday, w * 7 + d))).length >= 4).slice(skip)
  let volumes: number[]
  if (tri) {
    const s = spec as TriSpec
    const current = fitness.weeklyHours.swim + fitness.weeklyHours.bike + fitness.weeklyHours.run
    volumes = volumesFor(phases, Math.min(s.peakH * 0.75, Math.max(s.minH, current)), s.peakH, forced)
  } else {
    const s = spec as RunSpec
    // Kein Sprung zum Start: höchstens 15 % über deinem Schnitt der letzten 6 Wochen, auch wenn die
    // Renndistanz eigentlich mehr verlangt. Ohne Laufdaten gilt der Mindestumfang.
    const current = fitness.weeklyRunKm
    const from = current > 0 ? Math.max(current, Math.min(s.minKm, current * 1.15)) : s.minKm
    // Spitzenumfang nach Zeit begrenzen: Wer langsamer läuft, braucht für dieselben km mehr Stunden.
    const peak = peakKm(event.type as RunEventType, pacesFrom(0))
    volumes = volumesFor(phases, Math.min(peak * 0.75, from), peak, forced)
  }
  // Langer Lauf höchstens 10 % länger als dein bisher längster der letzten 30 Tage bzw. des Plans
  // (Frandsen et al. 2025, BJSM: Verletzungsrisiko steigt bei Einzelläufen deutlich darüber).
  let longest = fitness.longestRunKm

  const out: PlanWorkout[] = []
  // Die Rennwoche beginnt 6 Tage vor dem Rennen; normale Wochen enden davor.
  const raceWeekStart = addDays(event.date, -6)
  // Woher die Tempos stammen, steht in der Beschreibung (und in „Warum diese Einheit?“).
  const source = anchor ? ` ${PACE_SOURCE} ${anchorText(anchor)}.` : ''
  // Urlaub: höchstens 2 kurze, optionale Läufe pro Woche, alles andere fällt weg (das Rennen bleibt).
  const breakRuns = new Map<string, number>()
  const push = (date: string, week: number, phase: Phase, d: Draft, isRaceWeek = false) => {
    if (date < start || date > event.date) return
    if (!isRaceWeek && date >= raceWeekStart) return
    const off = d.sport !== 'race' ? inBreak(breaks, date) : undefined
    if (off) {
      const n = breakRuns.get(mondayOf(date)) ?? 0
      if (d.sport !== 'run' || n >= 2) return
      breakRuns.set(mondayOf(date), n + 1)
      d = breakRun(off, pacesAt(week - 1))
    }
    if (source && d.sport === 'run' && hasPace(d.steps)) d = { ...d, description: d.description + source }
    out.push({ ...d, id: newId(), event_id: event.id, date, phase, week_index: week, status: 'planned', activity_id: null, moved_from: null })
  }

  let pw = 0
  for (let w = 0; w < weeks; w++) {
    const phase = allPhases[w]
    pw = w > 0 && allPhases[w - 1] === phase ? pw + 1 : 0
    if (w < skip) continue
    const monday = addDays(firstMonday, w * 7)

    if (w === weeks - 1) {
      for (const [offset, d] of raceWeek(event, pacesAt(w))) push(addDays(event.date, offset), w + 1, phase, d, true)
      continue
    }

    if (tri) {
      let layout = rotate(TRI_TEMPLATES[dpw], 5, event.long_day)
      if (!layout.some(([day, role]) => day === SWIM_DAY && role === 'S')) layout = keepFridayEasy(layout, ['RQ', 'BQ'], ['BL', 'RL'])
      const drafts = triWeek(event.type as TriEventType, phase, pw, volumes[w - skip], layout.map(([, r]) => r))
      for (const [day, role] of layout) push(addDays(monday, day), w + 1, phase, drafts.get(role)!)
      if (!layout.some(([day, role]) => day === SWIM_DAY && role === 'S')) push(addDays(monday, SWIM_DAY), w + 1, phase, optionalSwim(phase))
    } else {
      const layout = keepFridayEasy(rotate(RUN_TEMPLATES[dpw], 6, event.long_day), ['Q1', 'Q2'], ['L'])
      const drafts = runWeek(event.type as RunEventType, phase, pw, volumes[w - skip], layout.map(([, r]) => r), pacesAt(w), longest > 0 ? longest * 1.1 : Infinity, fitness.aetHr)
      if (layout.some(([, r]) => r === 'L')) longest = Math.max(longest, drafts.get('L')!.distance_km ?? 0)
      for (const [day, role] of layout) push(addDays(monday, day), w + 1, phase, drafts.get(role)!)
      push(addDays(monday, SWIM_DAY), w + 1, phase, optionalSwim(phase))
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}
