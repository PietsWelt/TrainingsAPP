// Optionales Schwimmen jeden Freitag auch in Pläne einfügen, die vor dieser Regel erstellt wurden.

import { addDays, mondayOf } from './dates'
import { optionalSwim, SWIM_DAY } from './generate'
import type { PlanWorkout, RaceEvent } from './types'

/**
 * Ergänzt ab morgen an jedem Freitag ohne Schwimmeinheit das optionale Schwimmen, in jeder Woche, in der
 * ein Rennen noch Einheiten hat. Nicht in der Rennwoche (ab 6 Tagen vor dem Rennen) und nicht, wenn an dem
 * Freitag schon geschwommen wird. Eine ausgelassene Schwimmeinheit bleibt stehen, der Tag wird also nicht neu belegt.
 */
export function addFridaySwims(plan: PlanWorkout[], events: RaceEvent[], today: string, newId: () => string): PlanWorkout[] {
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
      if (date <= today || date >= raceWeekStart || swimDays.has(date)) continue
      swimDays.add(date)
      out.push({ ...optionalSwim(ref.phase), id: newId(), event_id: e.id, date, phase: ref.phase, week_index: ref.week_index, status: 'planned', activity_id: null, moved_from: null })
    }
  }
  return out
}
