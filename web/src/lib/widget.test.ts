import { describe, expect, it } from 'vitest'
import { fitnessSeries } from './fitness'
import type { Activity } from './types'
import {
  berlinDate,
  buildWidget,
  formToday,
  nextWorkout,
  sameSecret,
  whenLabel,
  type WActivity,
  type WWorkout,
} from '../../../supabase/functions/widget/index.ts'

const w = (over: Partial<WWorkout>): WWorkout => ({
  id: over.id ?? Math.random().toString(36),
  event_id: 'e1',
  date: '2026-12-18',
  sport: 'run',
  kind: 'easy',
  title: 'Lockerer Lauf',
  duration_min: 45,
  distance_km: 8,
  key_session: false,
  status: 'planned',
  activity_id: null,
  ...over,
})
const act = (over: Partial<WActivity>): WActivity => ({ id: 1, local_date: '2026-12-18', sport: 'running', training_load: 80, duration_s: 2700, ...over })

describe('Widget: Datum', () => {
  it('nimmt das Berliner Datum, auch kurz nach Mitternacht', () => {
    expect(berlinDate(new Date('2026-12-18T23:30:00Z'))).toBe('2026-12-19')
    expect(berlinDate(new Date('2026-07-01T21:59:00Z'))).toBe('2026-07-01')
  })
  it('schreibt Heute, Morgen oder den Wochentag', () => {
    expect(whenLabel('2026-12-18', '2026-12-18')).toBe('Heute')
    expect(whenLabel('2026-12-19', '2026-12-18')).toBe('Morgen')
    expect(whenLabel('2026-12-21', '2026-12-18')).toBe('Mo, 21.12.')
  })
})

describe('Widget: nächstes Workout', () => {
  const today = '2026-12-18'
  it('zeigt die Einheit von heute, solange sie offen ist', () => {
    const r = nextWorkout([w({ id: 'a' }), w({ id: 'b', date: '2026-12-20' })], [], [], today)
    expect(r.workout?.id).toBe('a')
    expect(r.todayDone).toBe(false)
  })
  it('springt zur nächsten Einheit, wenn heute erledigt ist', () => {
    const r = nextWorkout([w({ id: 'a', status: 'done', activity_id: 5 }), w({ id: 'b', date: '2026-12-20' })], [], [act({ id: 5 })], today)
    expect(r.workout?.id).toBe('b')
    expect(r.todayDone).toBe(true)
  })
  it('zählt einen passenden Lauf von heute als erledigt, auch ohne Zuordnung in der App', () => {
    const r = nextWorkout([w({ id: 'a' }), w({ id: 'b', date: '2026-12-19' })], [], [act({ id: 7 })], today)
    expect(r.workout?.id).toBe('b')
    expect(r.todayDone).toBe(true)
  })
  it('eine Radfahrt erledigt keinen Lauf', () => {
    const r = nextWorkout([w({ id: 'a' })], [], [act({ sport: 'cycling' })], today)
    expect(r.workout?.id).toBe('a')
  })
  it('lässt optionale und übersprungene Einheiten aus', () => {
    const r = nextWorkout(
      [w({ id: 'a', status: 'skipped' }), w({ id: 'b', date: '2026-12-19', title: 'Schwimmen (optional)', sport: 'swim' }), w({ id: 'c', date: '2026-12-20' })],
      [],
      [],
      today,
    )
    expect(r.workout?.id).toBe('c')
    expect(r.todayDone).toBe(false)
  })
  it('nimmt am selben Tag zuerst das Hauptrennen', () => {
    const r = nextWorkout([w({ id: 'a', event_id: 'e1' }), w({ id: 'b', event_id: 'e2' })], [{ id: 'e2', name: 'Marathon', priority: true }], [], today)
    expect(r.workout?.id).toBe('b')
  })
  it('gibt nichts zurück, wenn kein Plan läuft', () => {
    expect(nextWorkout([], [], [], today)).toEqual({ workout: null, todayDone: false })
  })
})

describe('Widget: Belastung', () => {
  it('rechnet Fitness, Ermüdung und Form wie die App', () => {
    const acts: WActivity[] = Array.from({ length: 60 }, (_, i) => act({ id: i, local_date: `2026-${i < 30 ? '10' : '11'}-${String((i % 30) + 1).padStart(2, '0')}`, training_load: 40 + (i % 5) * 20 }))
    const app = fitnessSeries(acts as unknown as Activity[], [], '2026-12-18', '2026-12-18', '2026-12-18')[0]
    const mine = formToday(acts, '2026-12-18')
    expect(mine.fitness).toBe(app.fitness)
    expect(mine.fatigue).toBe(app.fatigue)
    expect(mine.form).toBe(app.form)
  })
})

describe('Widget: alles zusammen', () => {
  it('liefert Schlaf und HRV der letzten Nacht und die Wochenlast', () => {
    const d = buildWidget(
      {
        activities: [act({ id: 1, local_date: '2026-12-15', training_load: 100 }), act({ id: 2, local_date: '2026-12-01', training_load: 50 })],
        plan: [w({ id: 'a', date: '2026-12-19', title: 'Intervalle 6×800 m', kind: 'intervals', key_session: true })],
        events: [{ id: 'e1', name: 'Berlin Marathon' }],
        days: [
          { date: '2026-12-18', sleep_s: 7 * 3600 + 24 * 60, sleep_score: 82, hrv_last_night: 58, hrv_status: 'BALANCED', hrv_baseline_low: 50, hrv_baseline_high: 65 },
          { date: '2026-12-17', sleep_s: 6 * 3600, sleep_score: 70, hrv_last_night: 51, hrv_status: 'BALANCED', hrv_baseline_low: 50, hrv_baseline_high: 65 },
        ],
      },
      new Date('2026-12-18T07:00:00Z'),
    )
    expect(d.workout).toMatchObject({ when: 'Morgen', title: 'Intervalle 6×800 m', event: 'Berlin Marathon', key_session: true })
    expect(d.todayDone).toBe(false)
    expect(d.load.week).toBe(100)
    expect(d.sleep).toEqual({ date: '2026-12-18', hours: 7.4, score: 82 })
    expect(d.hrv).toMatchObject({ value: 58, status: 'BALANCED' })
  })
  it('nimmt die Nacht davor, wenn die letzte Nacht noch fehlt', () => {
    const d = buildWidget(
      {
        activities: [],
        plan: [],
        events: [],
        days: [
          { date: '2026-12-18', sleep_s: null, sleep_score: null, hrv_last_night: null, hrv_status: null, hrv_baseline_low: null, hrv_baseline_high: null },
          { date: '2026-12-17', sleep_s: 6 * 3600, sleep_score: 70, hrv_last_night: 51, hrv_status: 'LOW', hrv_baseline_low: 55, hrv_baseline_high: 65 },
        ],
      },
      new Date('2026-12-18T07:00:00Z'),
    )
    expect(d.sleep?.date).toBe('2026-12-17')
    expect(d.hrv?.value).toBe(51)
    expect(d.workout).toBeNull()
  })
})

describe('Widget: Schlüssel', () => {
  it('vergleicht genau', () => {
    expect(sameSecret('abc', 'abc')).toBe(true)
    expect(sameSecret('abc', 'abd')).toBe(false)
    expect(sameSecret('abc', 'abcd')).toBe(false)
  })
})
