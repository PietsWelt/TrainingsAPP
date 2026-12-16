// Urlaub und Wochen mit wenig Zeit: selbst eintragen, der Plan macht daraus Entlastung.

import { useState } from 'react'
import { Sheet } from '../components/Sheet'
import { Card } from '../components/ui'
import { useAppState } from '../lib/appState'
import { dateLabel } from '../lib/format'
import { addDays, daysBetween, localToday, mondayOf } from '../lib/plan/dates'
import type { PlanState } from '../lib/plan/usePlan'
import { inBreak, type PlanBreak } from '../lib/plan/types'
import { toast } from '../lib/toast'

const field = 'mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-base text-ink outline-none focus:border-accent'
const label = 'block text-xs font-medium text-ink-2'

export const useBreaks = () => useAppState<PlanBreak[]>('plan.breaks', [])

/** Urlaub, der in die Woche ab `monday` fällt. */
export function breaksIn(breaks: PlanBreak[], monday: string): PlanBreak[] {
  const sunday = addDays(monday, 6)
  return breaks.filter((b) => b.from <= sunday && b.to >= monday)
}

const span = (b: PlanBreak) => `${dateLabel(b.from)} – ${dateLabel(b.to)}`

/** Liegt die Woche zu mindestens 4 Tagen im Urlaub (dann ist sie Entlastung, wie in `generatePlan`)? */
export function isBreakWeek(breaks: PlanBreak[], monday: string): boolean {
  return [0, 1, 2, 3, 4, 5, 6].filter((d) => inBreak(breaks, addDays(monday, d))).length >= 4
}

/** Hinweis in der Wochenkarte: „Skiurlaub: 4–5 Tage Snowboard · 20. Feb. – 27. Feb.“ */
export function WeekBreakLine({ monday, breaks }: { monday: string; breaks: PlanBreak[] }) {
  const here = breaksIn(breaks, monday)
  if (!here.length) return null
  return (
    <div className="mt-2 rounded-xl bg-surface-2 px-3 py-2 text-xs text-ink-2">
      {here.map((b) => (
        <p key={b.id}>
          <span className="font-semibold text-ink">{b.note || 'Urlaub'}</span> · {span(b)} · Laufen nur kurz und optional, die Woche zählt als Entlastung.
        </p>
      ))}
    </div>
  )
}

/** Karte im Plan: eingetragene Zeiten und „Eintragen“. */
export function BreaksCard({ plan }: { plan: PlanState }) {
  const breaks = useBreaks()
  const [editing, setEditing] = useState<PlanBreak | 'new' | null>(null)
  const today = localToday()
  const upcoming = breaks.filter((b) => b.to >= today).sort((a, b) => a.from.localeCompare(b.from))
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold">Urlaub & leichte Wochen</h3>
          <p className="text-xs text-ink-2">Wenig Zeit oder anderer Sport? Dann wird die Woche zur Entlastungswoche.</p>
        </div>
        <button onClick={() => setEditing('new')} className="min-h-11 shrink-0 rounded-full bg-surface-2 px-4 text-sm font-semibold text-ink-2">
          Eintragen
        </button>
      </div>
      {upcoming.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {upcoming.map((b) => (
            <li key={b.id}>
              <button onClick={() => setEditing(b)} className="press-row flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{b.note || 'Urlaub'}</span>
                  <span className="block text-xs text-ink-3">{span(b)}</span>
                </span>
                <span className="text-ink-3" aria-hidden>›</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <BreakForm
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={async (list, message) => {
            await plan.saveBreaks(list)
            toast(message)
            setEditing(null)
          }}
          breaks={breaks}
        />
      )}
    </Card>
  )
}

function BreakForm({ initial, breaks, onClose, onSave }: { initial: PlanBreak | null; breaks: PlanBreak[]; onClose: () => void; onSave: (list: PlanBreak[], message: string) => Promise<void> }) {
  const today = localToday()
  const [from, setFrom] = useState(initial?.from ?? addDays(mondayOf(today), 7))
  const [to, setTo] = useState(initial?.to ?? addDays(mondayOf(today), 13))
  const [note, setNote] = useState(initial?.note ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const days = daysBetween(from, to) + 1

  const run = (f: () => Promise<void>) => async () => {
    setBusy(true)
    setErr(null)
    try {
      await f()
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }
  const save = run(async () => {
    if (!from || !to || to < from) throw new Error('Das Ende muss nach dem Anfang liegen.')
    const b: PlanBreak = { id: initial?.id ?? crypto.randomUUID(), from, to, note: note.trim() }
    await onSave([...breaks.filter((x) => x.id !== b.id), b], 'Gespeichert. Der Plan ist ab morgen angepasst, die Phasen bleiben.')
  })
  const remove = run(async () => {
    await onSave(
      breaks.filter((x) => x.id !== initial!.id),
      'Gelöscht. Der Plan ist ab morgen wieder normal.',
    )
  })

  return (
    <Sheet
      title={initial ? 'Urlaub bearbeiten' : 'Urlaub oder leichte Woche'}
      onClose={onClose}
      footer={
        <>
          {err && (
            <p className="text-sm" role="alert" style={{ color: 'var(--critical)' }}>
              {err}
            </p>
          )}
          <div className="flex gap-2">
            {initial && (
              <button disabled={busy} onClick={remove} className="min-h-12 rounded-xl bg-surface-2 px-4 text-[15px] font-semibold text-ink disabled:opacity-60">
                Löschen
              </button>
            )}
            <button disabled={busy} onClick={save} className="min-h-12 flex-1 rounded-xl btn-primary text-[15px] font-semibold disabled:opacity-60">
              {busy ? 'Plane …' : 'Speichern'}
            </button>
          </div>
        </>
      }
    >
      <Card>
        <div className="space-y-4">
          <label className={label}>
            Von
            <input type="date" className={field} value={from} min={addDays(today, 1)} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className={label}>
            Bis (inklusive)
            <input type="date" className={field} value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            {days > 0 && <span className="mt-1 block font-normal text-ink-3">{days} {days === 1 ? 'Tag' : 'Tage'}</span>}
          </label>
          <label className={label}>
            Was machst du da?
            <input className={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Skiurlaub: 4–5 Tage Snowboard" enterKeyHint="done" />
          </label>
          <p className="text-xs text-ink-2">
            An diesen Tagen gibt es höchstens 2 kurze, optionale Läufe pro Woche, keine harten Einheiten und kein Schwimmen. Liegt eine Woche zu mindestens 4 Tagen im Urlaub, zählt sie als
            Entlastungswoche, und die nächste automatische Entlastung kommt erst 3 Wochen später.
          </p>
        </div>
      </Card>
    </Sheet>
  )
}
