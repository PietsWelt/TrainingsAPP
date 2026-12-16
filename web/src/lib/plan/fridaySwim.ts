// Optionales Schwimmen jeden Freitag auch in Pläne einfügen, die vor dieser Regel erstellt wurden.

import { findSlot } from './adapt'
import { addDays, mondayOf, weekday } from './dates'
import { optionalSwim, SWIM_DAY } from './generate'
import { swapWorkouts } from './swap'
import { inBreak, isOptional, type PlanBreak, type PlanWorkout, type RaceEvent } from './types'

/**
 * Ergänzt ab morgen an jedem Freitag ohne Schwimmeinheit das optionale Schwimmen, in jeder Woche, in der
 * ein Rennen noch Einheiten hat. Nicht in der Rennwoche (ab 6 Tagen vor dem Rennen) und nicht, wenn an dem
 * Freitag schon geschwommen wird. Eine ausgelassene Schwimmeinheit bleibt stehen, der Tag wird also nicht neu belegt.
 */
export function addFridaySwims(plan: PlanWorkout[], events: RaceEvent[], today: string, newId: () => string, breaks: PlanBreak[] = []): PlanWorkout[] {
  const out: PlanWorkout[] = []
  const swimDays = new Set(plan.filter((w) => w.sport === 'swim').map((w) => w.date))
  for (const e of events) {
    if (e.date <= today) continue
    const raceWeekStart = addDays(e.date, -6)
    const weeks = new Map<string, PlanWorkout>()
    for (const w of plan) {
      if (w.event_id !== e.id || w.sport === 'race') continue
      const m = mondayOf(w.date)
      if (!weeks.has(m)) weeks.set(m, w)
    }
    for (const [monday, ref] of weeks) {
      const date = addDays(monday, SWIM_DAY)
      if (date <= today || date >= raceWeekStart || swimDays.has(date) || inBreak(breaks, date)) continue
      swimDays.add(date)
      out.push({ ...optionalSwim(ref.phase), id: newId(), event_id: e.id, date, phase: ref.phase, week_index: ref.week_index, status: 'planned', activity_id: null, moved_from: null })
    }
  }
  return out
}

/**
 * Nach dem Schwimmen gehen lockere Läufe, harte nicht: Eine harte Einheit (nicht der lange Lauf) an einem
 * Freitag mit optionalem Schwimmen wandert auf einen passenden Tag derselben Woche, wie beim Verschieben
 * (`findSlot`), ein lockerer Lauf von dort kommt auf den Freitag. Von dir verschobene oder angepasste
 * Einheiten bleiben, wo sie sind. Findet sich kein Tag, bleibt sie am Freitag.
 */
export function moveHardFromFriday(plan: PlanWorkout[], today: string): PlanWorkout[] {
  let current = plan
  const changed = new Map<string, PlanWorkout>()
  const swimFridays = new Set(plan.filter((w) => isOptional(w) && w.status === 'planned' && weekday(w.date) === SWIM_DAY).map((w) => w.date))
  const hard = plan.filter(
    (w) => swimFridays.has(w.date) && w.date > today && w.status === 'planned' && w.sport === 'run' && w.key_session && w.kind !== 'long' && !w.moved_from && !w.original,
  )
  for (const w0 of hard) {
    const w = current.find((x) => x.id === w0.id)!
    const own = current.filter((x) => x.event_id === w.event_id || x.sport === 'race')
    const raceDate = current.find((x) => x.event_id === w.event_id && x.sport === 'race')?.date
    const slot = findSlot(own, w, today, raceDate)
    if (!slot) continue
    const moved = swapWorkouts(own, w, slot).changed
    for (const c of moved) changed.set(c.id, c)
    current = current.map((x) => changed.get(x.id) ?? x)
  }
  return [...changed.values()]
}
