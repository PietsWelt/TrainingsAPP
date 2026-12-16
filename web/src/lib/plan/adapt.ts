// Anpassungen am laufenden Plan: Überspringen (mit Verschieben wichtiger Einheiten),
// automatisches Abhaken anhand der Garmin-Aktivitäten, Fortschritt.

import { sportGroup } from '../format'
import type { Activity } from '../types'
import { addDays, daysBetween, mondayOf, WEEKDAY_LONG, weekday } from './dates'
import type { Readiness } from '../readiness'
import { hrRange, hrText, stepTotals } from './generate'
import { isOptional, type Feedback, type Kind, type PlanWorkout, type Step, type WorkStep } from './types'

export interface Change {
  changed: PlanWorkout[]
  message: string
}

/**
 * Überspringt eine Einheit. Wichtige Einheiten (Intervalle, langer Lauf …) werden,
 * wenn möglich, auf einen freien Tag derselben Woche verschoben – mit mindestens einem
 * Tag Abstand zu anderen harten Einheiten. Verpasster Umfang wird nicht nachgeholt;
 * fallen in einer Woche zwei Einheiten aus, wird die Folgewoche um 10 % leichter.
 */
export function skipWorkout(all: PlanWorkout[], id: string, today: string): Change {
  const w = all.find((x) => x.id === id)
  if (!w) return { changed: [], message: '' }
  // Rennen anderer Pläne (eingebaute Nebenrennen) mitzählen, damit nichts direkt davor oder danach landet.
  const plan = all.filter((x) => x.event_id === w.event_id || x.sport === 'race')
  const raceDate = all.find((x) => x.event_id === w.event_id && x.sport === 'race')?.date
  const changed: PlanWorkout[] = []
  let message: string

  const target = w.key_session && w.phase !== 'taper' && w.sport !== 'race' ? findSlot(plan, w, today, raceDate) : null
  if (target) {
    const replaced = plan.find((x) => x.date === target && x.id !== w.id && x.status === 'planned' && !isOptional(x))
    if (replaced) changed.push({ ...replaced, status: 'skipped' })
    changed.push({ ...w, date: target, moved_from: w.moved_from ?? w.date, status: 'planned' })
    message = `${w.title} auf ${WEEKDAY_LONG[weekday(target)]} verschoben${replaced ? ` (statt „${replaced.title}“)` : ''}.`
  } else {
    changed.push({ ...w, status: 'skipped' })
    message = w.key_session
      ? 'Übersprungen. Diese Woche passt sie nicht mehr sinnvoll rein, also nicht nachholen.'
      : 'Übersprungen. Kein Problem, nicht nachholen.'
  }

  // Zwei Ausfälle in einer Woche: nächste Woche etwas leichter.
  const monday = mondayOf(w.date)
  const nextMonday = addDays(monday, 7)
  const skippedThisWeek = plan.filter(
    (x) => x.date >= monday && x.date < nextMonday && (x.status === 'skipped' || changed.some((c) => c.id === x.id && c.status === 'skipped')),
  )
  if (skippedThisWeek.length === 2 && !target) {
    const next = plan.filter((x) => x.date >= nextMonday && x.date < addDays(nextMonday, 7) && x.status === 'planned' && x.sport !== 'race')
    for (const x of next) changed.push(scaleWorkout(x, 0.9))
    if (next.length) message += ' Zwei Ausfälle diese Woche: Die nächste Woche ist 10 % leichter.'
  }
  return { changed, message }
}

/**
 * Ändert den Umfang einer Einheit. Der harte Kern (Intervalle, Tempoblöcke) bleibt gleich,
 * bei Läufen ohne Wiederholungen wird der lockere erste Abschnitt angepasst.
 */
export function scaleWorkout(w: PlanWorkout, f: number): PlanWorkout {
  const distance_km = w.distance_km != null ? Math.round(w.distance_km * f * 10) / 10 : null
  let steps = w.steps
  if (steps?.length && !steps.some((s) => s.type === 'repeat')) {
    const [first, ...rest] = steps
    if (first.type !== 'repeat' && first.m) steps = [{ ...first, m: Math.max(1000, Math.round((first.m * f) / 100) * 100) }, ...rest]
  }
  return { ...w, distance_km, duration_min: w.duration_min != null ? Math.round((w.duration_min * f) / 5) * 5 : null, steps }
}

export function findSlot(plan: PlanWorkout[], w: PlanWorkout, today: string, raceDate?: string): string | null {
  const monday = mondayOf(w.date)
  const isHard = (date: string) => plan.some((x) => x.id !== w.id && x.date === date && x.key_session && x.status !== 'skipped')
  const candidates: { date: string; free: boolean; dist: number }[] = []
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i)
    if (date <= today || date === w.date) continue
    if (raceDate && date >= addDays(raceDate, -1)) continue
    if (isHard(date) || isHard(addDays(date, -1)) || isHard(addDays(date, 1))) continue
    // Optionales (Freitags-Schwimmen) belegt keinen Tag, außer du hast es schon gemacht.
    const others = plan.filter((x) => x.id !== w.id && x.date === date && x.status !== 'skipped' && (!isOptional(x) || x.status === 'done'))
    if (others.some((x) => x.status === 'done')) continue
    const free = others.length === 0
    if (!free && others.some((x) => x.key_session)) continue
    // Später bevorzugen, freie Tage vor Tagen mit lockerer Einheit.
    candidates.push({ date, free, dist: date > w.date ? i : i + 7 })
  }
  candidates.sort((a, b) => Number(b.free) - Number(a.free) || a.dist - b.dist)
  return candidates[0]?.date ?? null
}

/** Ab diesem Anteil der geplanten Zeit oder Strecke gilt eine Einheit als voll erledigt. */
export const FULL_SHARE = 0.6

/**
 * Wie viel der geplanten Einheit die Aktivität abdeckt (1 = genau so lang wie geplant).
 * Zählt der bessere Wert aus Zeit und Strecke, damit langsames oder schnelles Laufen nicht bestraft wird.
 * `null`, wenn die Einheit keine Länge vorgibt.
 */
export function coverage(w: Pick<PlanWorkout, 'duration_min' | 'distance_km'>, a: Pick<Activity, 'duration_s' | 'distance_m'>): number | null {
  const shares: number[] = []
  if (w.duration_min && a.duration_s != null) shares.push(a.duration_s / 60 / w.duration_min)
  if (w.distance_km && a.distance_m != null) shares.push(a.distance_m / 1000 / w.distance_km)
  return shares.length ? Math.max(...shares) : null
}

/** Erledigt, aber deutlich kürzer als geplant (z.B. 3 km statt 12 km). */
export function isPartial(w: PlanWorkout, a: Activity | undefined): boolean {
  if (!a || w.status !== 'done' || w.sport === 'race' || sportGroup(a.sport) !== w.sport) return false
  const c = coverage(w, a)
  return c != null && c < FULL_SHARE
}

function fits(w: PlanWorkout, a: Activity): boolean {
  const g = sportGroup(a.sport)
  return w.sport === 'race' ? g === 'run' || a.sport.includes('multi') || a.sport.includes('triathlon') : g === w.sport
}

/**
 * Hakt geplante Einheiten anhand der Garmin-Aktivitäten ab.
 * 1. Gleicher Tag, gleiche Sportart: zählt immer, auch wenn sie kürzer war (dann „teilweise“, siehe `isPartial`).
 *    Bei mehreren passenden Aktivitäten gewinnt die längste.
 * 2. Aktivität an einem Tag ohne Einheit dieser Sportart: übernimmt eine offene Einheit vom Vortag oder
 *    Folgetag derselben Woche (oder eine von dort verschobene), aber nur, wenn sie lang genug war.
 *    Die Einheit wandert dann auf den Tag, an dem du wirklich trainiert hast.
 */
export function autoComplete(plan: PlanWorkout[], activities: Activity[], today: string): PlanWorkout[] {
  const used = new Set(plan.map((w) => w.activity_id).filter((x): x is number => x != null))
  const changed: PlanWorkout[] = []
  const done = new Set<string>()
  const len = (a: Activity) => a.duration_s ?? 0

  for (const w of plan) {
    if (w.status !== 'planned' || w.date > today) continue
    const match = activities
      .filter((a) => a.local_date === w.date && !used.has(a.id) && fits(w, a))
      .sort((a, b) => len(b) - len(a))[0]
    if (match) {
      used.add(match.id)
      done.add(w.id)
      changed.push({ ...w, status: 'done', activity_id: match.id })
    }
  }

  // Einen Tag verrutscht: z.B. Dienstagslauf erst am Mittwoch gemacht.
  const free = activities.filter((a) => !used.has(a.id) && a.local_date <= today && sportGroup(a.sport) !== 'other')
  for (const a of [...free].sort((x, y) => x.local_date.localeCompare(y.local_date))) {
    const d = a.local_date
    const g = sportGroup(a.sport)
    if (plan.some((w) => w.date === d && w.sport === g && w.status !== 'skipped')) continue
    const near = (x: string | null) => x != null && Math.abs(daysBetween(d, x)) === 1
    const candidates = plan.filter(
      (w) =>
        w.status === 'planned' &&
        !done.has(w.id) &&
        w.sport === g &&
        mondayOf(w.date) === mondayOf(d) &&
        (near(w.date) || (near(w.moved_from) && w.date > d)) &&
        (coverage(w, a) ?? 0) >= FULL_SHARE,
    )
    // Lieber die verpasste Einheit von gestern als die von morgen.
    const w = candidates.sort((x, y) => (x.moved_from ?? x.date).localeCompare(y.moved_from ?? y.date))[0]
    if (!w) continue
    used.add(a.id)
    done.add(w.id)
    changed.push({ ...w, date: d, moved_from: w.moved_from ?? w.date, status: 'done', activity_id: a.id })
  }
  return changed
}

export interface Progress {
  total: number
  done: number
  /** Erledigt, aber deutlich kürzer als geplant; zählt im Balken halb. */
  partial: number
  skipped: number
  dueSoFar: number
  doneSoFar: number
  daysToRace: number | null
}

export function progressOf(plan: PlanWorkout[], today: string, activities: Activity[] = []): Progress {
  const sessions = plan.filter((w) => w.sport !== 'race')
  const partial = (w: PlanWorkout) => isPartial(w, activities.find((a) => a.id === w.activity_id))
  // Mit eingebauten Nebenrennen zählt das letzte Rennen des Plans.
  const race = plan.filter((w) => w.sport === 'race').at(-1)
  const due = sessions.filter((w) => w.date <= today)
  return {
    total: sessions.length,
    done: sessions.filter((w) => w.status === 'done' && !partial(w)).length,
    partial: sessions.filter(partial).length,
    skipped: sessions.filter((w) => w.status === 'skipped').length,
    dueSoFar: due.length,
    doneSoFar: due.filter((w) => w.status === 'done' && !partial(w)).length,
    daysToRace: race ? Math.round((Date.parse(race.date) - Date.parse(today)) / 86400_000) : null,
  }
}

// ---------- Anpassung an die Tagesform ----------

export interface ReadinessOption {
  id: 'easy' | 'move' | 'rest'
  label: string
  changed: PlanWorkout[]
  message: string
}

export interface ReadinessProposal {
  workout: PlanWorkout
  reason: string
  options: ReadinessOption[]
}

export const snapshot = (w: PlanWorkout): NonNullable<PlanWorkout['original']> => ({
  kind: w.kind,
  title: w.title,
  description: w.description,
  duration_min: w.duration_min,
  distance_km: w.distance_km,
  key_session: w.key_session,
  status: w.status,
  steps: w.steps ?? null,
})

/**
 * Schlägt bei niedriger Readiness vor, die harte Einheit des Tages zu entschärfen:
 * locker statt hart, auf einen späteren Tag der Woche verschieben oder (bei sehr niedrigem Wert) Ruhetag.
 */
export function readinessProposal(all: PlanWorkout[], today: string, r: Readiness | null): ReadinessProposal | null {
  if (!r || (r.status !== 'serious' && r.status !== 'critical')) return null
  return proposalFor(all, today, `niedriger Readiness (${r.score})`, `Deine Readiness ist heute niedrig (${r.score}). Wie willst du die Einheit angehen?`, r.status === 'critical')
}

/**
 * Nach Beintraining sind die Beine 24–48 h müde und laufen unökonomischer. Steht dann eine
 * harte Laufeinheit an, gibt es dieselben Optionen wie bei niedriger Readiness.
 */
export function legsProposal(all: PlanWorkout[], today: string, legs: { daysAgo: number; hard: boolean } | null): ReadinessProposal | null {
  if (!legs || (legs.daysAgo === 2 && !legs.hard)) return null
  const w = all.find((x) => x.date === today && x.status === 'planned' && x.key_session && x.sport !== 'race' && !x.original)
  if (!w) return null
  const when = legs.daysAgo === 1 ? 'Gestern' : 'Vorgestern'
  return proposalFor(all, today, 'Beintraining', `${when} Beine trainiert: Das kann harte Einheiten noch 1–2 Tage schwerer machen, ${w.title} bringt dann weniger. Wie willst du die Einheit angehen?`, false)
}

function proposalFor(all: PlanWorkout[], today: string, cause: string, reason: string, critical: boolean): ReadinessProposal | null {
  const w = all.find((x) => x.date === today && x.status === 'planned' && x.key_session && x.sport !== 'race' && !x.original)
  if (!w) return null

  const plan = all.filter((x) => x.event_id === w.event_id || x.sport === 'race')
  const raceDate = all.find((x) => x.event_id === w.event_id && x.sport === 'race')?.date
  const options: ReadinessOption[] = []

  const mins = Math.max(20, Math.round(((w.duration_min ?? 45) * 0.6) / 5) * 5)
  const easy: PlanWorkout = {
    ...w,
    kind: 'easy',
    title: w.sport === 'run' ? 'Lockerer Lauf (angepasst)' : `${w.title.split(':')[0]}: locker (angepasst)`,
    description: `Angepasst wegen ${cause}. Ganz locker im Gesprächstempo, Zone 1–2. Ursprünglich: ${w.title}.`,
    duration_min: mins,
    distance_km: w.distance_km != null ? Math.round(w.distance_km * 0.6 * 10) / 10 : null,
    key_session: false,
    steps: null,
    original: snapshot(w),
  }
  options.push({ id: 'easy', label: 'Locker statt hart', changed: [easy], message: `${w.title} heute durch ${mins} min locker ersetzt.` })

  if (w.phase !== 'taper') {
    const slot = findSlot(plan, w, today, raceDate)
    if (slot) {
      const replaced = plan.find((x) => x.date === slot && x.id !== w.id && x.status === 'planned' && !isOptional(x))
      const changed: PlanWorkout[] = [{ ...w, date: slot, moved_from: w.moved_from ?? w.date }]
      if (replaced) changed.push({ ...replaced, status: 'skipped' })
      options.push({
        id: 'move',
        label: `Auf ${WEEKDAY_LONG[weekday(slot)]} verschieben`,
        changed,
        message: `${w.title} auf ${WEEKDAY_LONG[weekday(slot)]} verschoben. Heute frei oder ganz locker.`,
      })
    }
  }

  if (critical) {
    options.push({
      id: 'rest',
      label: 'Ruhetag',
      changed: [{ ...w, status: 'skipped', original: snapshot(w) }],
      message: 'Heute Ruhetag. Erholung bringt dich gerade weiter als Training.',
    })
  }

  return { workout: w, reason, options: critical ? [...options].sort((a) => (a.id === 'rest' ? -1 : 0)) : options }
}

/** Stellt eine wegen Readiness angepasste Einheit wieder her. */
export function restoreOriginal(w: PlanWorkout): PlanWorkout {
  if (!w.original) return w
  return { ...w, ...w.original, original: null }
}

// ---------- Rückmeldung nach der Einheit ----------

export const FEEDBACK_LABEL = { easy: 'Zu leicht', ok: 'Passend', hard: 'Zu hart' } as const

/**
 * Speichert die Einschätzung zu einer Einheit. Zweimal hintereinander „zu hart“ macht die nächsten
 * 7 Tage 10 % leichter, zweimal „zu leicht“ die lockeren und langen Einheiten 5 % länger.
 * Einzelne Ausreißer ändern nichts. Tapering und Rennen bleiben unangetastet.
 */
export function giveFeedback(all: PlanWorkout[], id: string, feedback: Feedback | null, today: string): Change {
  const w = all.find((x) => x.id === id)
  if (!w) return { changed: [], message: '' }
  const rated: PlanWorkout = { ...w, feedback }
  const changed: PlanWorkout[] = [rated]
  if (!feedback || feedback === 'ok' || feedback === w.feedback) return { changed, message: 'Danke, notiert.' }

  // Bewertete Einheiten dieses Plans bis einschließlich dieser, neueste zuerst.
  const history = all
    .filter((x) => x.event_id === w.event_id && x.id !== w.id && x.feedback && x.date <= w.date)
    .concat(rated)
    .sort((a, b) => b.date.localeCompare(a.date) || Number(b.id === w.id) - Number(a.id === w.id))
  let streak = 0
  for (const x of history) {
    if (x.feedback !== feedback) break
    streak++
  }
  if (streak < 2 || streak % 2 !== 0) return { changed, message: 'Danke, notiert. Kommt das öfter vor, passe ich den Plan an.' }

  const until = addDays(today, 7)
  const next = all.filter(
    (x) => x.event_id === w.event_id && x.date > today && x.date <= until && x.status === 'planned' && x.sport !== 'race' && x.phase !== 'taper',
  )
  if (feedback === 'hard') {
    for (const x of next) changed.push(scaleWorkout(x, 0.9))
    return {
      changed,
      message: next.length ? 'Zweimal hintereinander zu hart: Die nächsten 7 Tage sind 10 % leichter.' : 'Notiert. Die nächsten Tage sind schon locker genug.',
    }
  }
  const longer = next.filter((x) => x.kind === 'easy' || x.kind === 'long' || x.kind === 'recovery')
  for (const x of longer) changed.push(scaleWorkout(x, 1.05))
  return {
    changed,
    message: longer.length ? 'Zweimal hintereinander zu leicht: Lockere und lange Einheiten der nächsten 7 Tage sind 5 % länger.' : 'Notiert.',
  }
}

// ---------- Ablauf für ältere Pläne nachtragen ----------

/** Passt den lockeren ersten Abschnitt so an, dass die Summe der Strecke der Einheit entspricht. */
function fitSteps(steps: Step[], distanceKm: number | null): Step[] {
  if (!distanceKm || steps.some((s) => s.type === 'repeat')) return steps
  const [first, ...rest] = steps
  if (first.type === 'repeat' || !first.m || rest.some((s) => s.type === 'repeat' || (!s.m && s.time_s))) return steps
  const others = rest.reduce((a, s) => a + (s.type !== 'repeat' && s.m ? s.m : 0), 0)
  return [{ ...first, m: Math.max(1000, Math.round(distanceKm * 10) * 100 - others) }, ...rest]
}

/**
 * Pläne von vor Etappe 4 haben keinen Ablauf für die Uhr. Der Ablauf wird aus einem frisch
 * erzeugten Plan übernommen (gleicher Tag und Titel); Umfang und Anpassungen bleiben, wie sie sind.
 */
/** Harte Arten haben im Plan immer einen Ablauf für die Uhr. */
const QUALITY: PlanWorkout['kind'][] = ['tempo', 'intervals', 'fartlek', 'race_pace']

/**
 * Fehlt einer künftigen geplanten Laufeinheit der Ablauf für die Uhr? Nur dann lohnt es, den Plan zum Nachtragen neu zu erzeugen.
 * Regenerationsläufe zählen nicht: Ältere Pläne haben dort nie einen Ablauf, die Prüfung schlüge sonst immer an.
 * Ebenso Läufe nur nach Zeit (Rennwoche, Triathlon) und lockere Läufe, solange es kein Tempo- oder Puls-Ziel gibt.
 */
export function needsSteps(plan: PlanWorkout[], today: string): boolean {
  const future = plan.filter((w) => w.status === 'planned' && w.date >= today && w.sport === 'run' && !w.original && w.kind !== 'recovery')
  const easy = (w: PlanWorkout) => (w.kind === 'easy' || w.kind === 'long') && w.distance_km != null
  const easyHasSteps = future.some((w) => easy(w) && w.steps?.length)
  return future.some(
    (w) => w.steps == null && (QUALITY.includes(w.kind) || (w.kind === 'strides' && w.distance_km != null) || (easyHasSteps && easy(w))),
  )
}

export function fillSteps(plan: PlanWorkout[], fresh: PlanWorkout[], today: string): PlanWorkout[] {
  const byKey = new Map(fresh.filter((w) => w.steps?.length).map((w) => [`${w.date}|${w.title}`, w.steps!]))
  const changed: PlanWorkout[] = []
  for (const w of plan) {
    if (w.status !== 'planned' || w.date < today || w.sport !== 'run' || w.steps != null || w.original) continue
    const steps = byKey.get(`${w.moved_from ?? w.date}|${w.title}`)
    if (steps) changed.push({ ...w, steps: fitSteps(steps, w.distance_km) })
  }
  return changed
}

const CALM_KINDS: Kind[] = ['easy', 'long', 'recovery', 'strides']

/**
 * Puls-Ziele künftiger ruhiger Einheiten an die aktuelle aerobe Schwelle anpassen: neu setzen, sobald sie
 * sich um mindestens 3 Schläge geändert hat, und bei älteren Plänen ergänzen. Der Sync schickt geänderte
 * Einheiten neu an die Uhr. Zügige Abschnitte behalten ihr Tempo-Ziel.
 */
export function refreshHrTargets(workouts: PlanWorkout[], aetHr: number | null | undefined, today: string): PlanWorkout[] {
  if (!aetHr) return []
  const changed: PlanWorkout[] = []
  for (const w of workouts) {
    if (w.sport !== 'run' || w.status !== 'planned' || w.date < today || !w.steps?.length || w.original || !CALM_KINDS.includes(w.kind)) continue
    const want = hrRange(aetHr, w.kind === 'recovery')
    let touched = false
    const fix = (s: WorkStep): WorkStep => {
      // Ruhige Abschnitte erkennt man am Puls-Ziel oder am Tempobereich (pace … pace_slow).
      if (s.type !== 'run' || (s.hr_high == null && s.pace_slow == null)) return s
      if (s.hr_high != null && Math.abs(s.hr_high - want.hr_high) < 3) return s
      touched = true
      return { ...s, ...want }
    }
    const steps = w.steps.map((s): Step => (s.type === 'repeat' ? { ...s, steps: s.steps.map(fix) } : fix(s)))
    if (!touched) continue
    const text = `Puls ${want.hr_low}–${want.hr_high}`
    const description = w.description && /Puls \d+–\d+/.test(w.description) ? w.description.replace(/Puls \d+–\d+/, text) : (w.description ?? '') + hrText(aetHr, w.kind === 'recovery')
    changed.push({ ...w, steps, description: description.trim() })
  }
  return changed
}

/**
 * Dauer und Strecke künftiger Einheiten mit Ablauf an den Ablauf angleichen. Ältere Pläne rechneten Ein- und
 * Auslaufen und Trabpausen nicht mit, die Zeitangabe lag dadurch oft 10–20 min neben der echten Dauer.
 * Nur Qualitätseinheiten und Läufe mit Steigerungen, nur ab 5 min Abweichung; angepasste Einheiten bleiben.
 */
export function refreshDurations(workouts: PlanWorkout[], today: string): PlanWorkout[] {
  const changed: PlanWorkout[] = []
  for (const w of workouts) {
    if (w.sport !== 'run' || w.status !== 'planned' || w.date < today || !w.steps?.length || w.original) continue
    if (!QUALITY.includes(w.kind) && w.kind !== 'strides') continue
    const t = stepTotals(w.steps, easyPaceOf(w))
    const min = Math.max(20, Math.round(t.s / 60 / 5) * 5)
    if (w.duration_min != null && Math.abs(min - w.duration_min) < 5) continue
    changed.push({ ...w, duration_min: min, distance_km: Math.round(t.m / 100) / 10 })
  }
  return changed
}

/** Lockeres Tempo einer Einheit: aus einem ruhigen Abschnitt (Bereich), sonst aus der bisherigen Planung (Faktor 0,92). */
function easyPaceOf(w: PlanWorkout): number {
  const flat = (w.steps ?? []).flatMap((s) => (s.type === 'repeat' ? s.steps : [s]))
  const calm = flat.find((s) => s.pace != null && s.pace_slow != null)
  if (calm) return (calm.pace! + calm.pace_slow!) / 2
  if (w.duration_min && w.distance_km) return (w.duration_min * 60) / w.distance_km / 0.92
  return 360
}
