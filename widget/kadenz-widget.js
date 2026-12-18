// Kadenz-Widget für den iPhone-Homescreen (App „Scriptable“, kostenlos im App Store).
// Zeigt das nächste Workout (heute, oder das nächste, wenn heute erledigt ist), die Trainingsbelastung,
// Schlafstunden und HRV der letzten Nacht. Einrichtung: README, Schritt 6.
//
// Größen: klein, mittel, groß und Sperrbildschirm (rechteckig). Tippen öffnet die App.

// ---------- Einstellungen: diese zwei Werte eintragen ----------
const FUNCTION_URL = 'https://DEIN-PROJEKT.supabase.co/functions/v1/widget'
const WIDGET_KEY = 'DEIN-WIDGET-KEY'
// Adresse der App (öffnet sich beim Tippen auf das Widget)
const APP_URL = 'https://pietswelt.github.io/TrainingsAPP/'
// ---------------------------------------------------------------

const C = {
  bg1: Color.dynamic(new Color('#f4f2fb'), new Color('#15112e')),
  bg2: Color.dynamic(new Color('#e7e2fa'), new Color('#0c0a1f')),
  text: Color.dynamic(new Color('#16142a'), new Color('#f1efff')),
  muted: Color.dynamic(new Color('#16142a', 0.6), new Color('#f1efff', 0.62)),
  tile: Color.dynamic(new Color('#ffffff', 0.7), new Color('#ffffff', 0.06)),
  accent: Color.dynamic(new Color('#5b45d6'), new Color('#22d3ee')),
  erh: Color.dynamic(new Color('#007faa'), new Color('#00a3c9')),
  lock: Color.dynamic(new Color('#00a071'), new Color('#24ae56')),
  hart: Color.dynamic(new Color('#ad0063'), new Color('#ff3fb0')),
  schlaf: Color.dynamic(new Color('#5e2dad'), new Color('#9a6bff')),
  good: Color.dynamic(new Color('#1b7f45'), new Color('#3ccf74')),
  warning: Color.dynamic(new Color('#a35f00'), new Color('#f5a524')),
  serious: Color.dynamic(new Color('#c2410c'), new Color('#ff8a4c')),
  critical: Color.dynamic(new Color('#c0262d'), new Color('#ff5a64')),
}

const HARD = ['intervals', 'tempo', 'race_pace', 'fartlek', 'race', 'brick']
const SPORT_ICON = { run: 'figure.run', bike: 'figure.outdoor.cycle', swim: 'figure.pool.swim', race: 'flag.checkered' }
const HRV_STATUS = {
  BALANCED: ['ausgeglichen', 'good'],
  UNBALANCED: ['unausgeglichen', 'warning'],
  LOW: ['niedrig', 'serious'],
  POOR: ['sehr niedrig', 'critical'],
}

// ---------- Daten holen (mit Zwischenspeicher, falls kein Netz) ----------

const fm = FileManager.local()
const cachePath = fm.joinPath(fm.documentsDirectory(), 'kadenz-widget.json')

async function load() {
  try {
    const req = new Request(FUNCTION_URL)
    req.headers = { 'x-widget-key': WIDGET_KEY }
    req.timeoutInterval = 15
    const data = await req.loadJSON()
    if (req.response.statusCode !== 200) throw new Error(data.error || `Fehler ${req.response.statusCode}`)
    fm.writeString(cachePath, JSON.stringify(data))
    return { data, stale: false }
  } catch (e) {
    if (fm.fileExists(cachePath)) return { data: JSON.parse(fm.readString(cachePath)), stale: true, error: String(e.message || e) }
    return { data: null, stale: true, error: String(e.message || e) }
  }
}

// ---------- Hilfen ----------

const num = (x, d = 1) => x.toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d })
function hm(hours) {
  const h = Math.floor(hours)
  const m = Math.round((hours - h) * 60)
  return `${h}:${String(m).padStart(2, '0')} h`
}
function workoutMeta(w) {
  const parts = []
  if (w.duration_min) parts.push(`${w.duration_min} min`)
  if (w.distance_km) parts.push(`${num(w.distance_km, w.distance_km % 1 ? 1 : 0)} km`)
  return parts.join(' · ')
}
const kindColor = (w) => (HARD.includes(w.kind) || w.key_session ? C.hart : C.lock)
function timeLabel(iso) {
  const d = new Date(iso)
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
}

function text(stack, s, size, color, weight = 'regular', lines = 1) {
  const t = stack.addText(s)
  t.font = weight === 'bold' ? Font.boldSystemFont(size) : weight === 'semibold' ? Font.semiboldSystemFont(size) : Font.systemFont(size)
  t.textColor = color
  t.lineLimit = lines
  t.minimumScaleFactor = 0.7
  return t
}
function icon(stack, name, size, color) {
  const sym = SFSymbol.named(name)
  if (!sym) return
  sym.applyFont(Font.semiboldSystemFont(size))
  const img = stack.addImage(sym.image)
  img.imageSize = new Size(size, size)
  img.tintColor = color
}

// ---------- Bausteine ----------

function workoutBlock(parent, d, big) {
  const box = parent.addStack()
  box.layoutVertically()
  const head = box.addStack()
  head.centerAlignContent()
  if (d.todayDone && d.workout && d.workout.when !== 'Heute') {
    icon(head, 'checkmark.circle.fill', 11, C.good)
    head.addSpacer(3)
    text(head, 'Heute erledigt · NÄCHSTES', 10, C.good, 'semibold')
  } else {
    text(head, d.workout ? 'NÄCHSTES WORKOUT' : 'TRAINING', 10, C.muted, 'semibold')
  }
  box.addSpacer(4)

  const w = d.workout
  if (!w) {
    text(box, d.todayDone ? 'Heute erledigt' : 'Kein Plan', big ? 20 : 17, C.text, 'bold')
    box.addSpacer(2)
    text(box, 'Keine weitere Einheit in den nächsten 30 Tagen', 11, C.muted, 'regular', 2)
    return
  }
  const when = box.addStack()
  when.centerAlignContent()
  icon(when, SPORT_ICON[w.sport] || 'figure.run', 13, kindColor(w))
  when.addSpacer(4)
  text(when, w.when, 13, kindColor(w), 'bold')
  box.addSpacer(2)
  text(box, w.title, big ? 19 : 16, C.text, 'bold', 2)
  const meta = workoutMeta(w)
  if (meta) {
    box.addSpacer(2)
    text(box, meta, 12, C.muted)
  }
  if (big && w.event) {
    box.addSpacer(2)
    text(box, w.event, 11, C.muted)
  }
}

function statRow(parent, sym, color, label, value, sub, subColor) {
  const row = parent.addStack()
  row.centerAlignContent()
  icon(row, sym, 12, color)
  row.addSpacer(5)
  const col = row.addStack()
  col.layoutVertically()
  text(col, label, 9, C.muted, 'semibold')
  const v = col.addStack()
  v.bottomAlignContent()
  text(v, value, 14, C.text, 'bold')
  if (sub) {
    v.addSpacer(4)
    text(v, sub, 10, subColor || C.muted, 'semibold')
  }
  // Füllt die Breite, damit die Kachel über die ganze Fläche geht.
  row.addSpacer()
  return row
}

function stats(parent, d, vertical) {
  const s = parent.addStack()
  if (vertical) s.layoutVertically()
  else s.centerAlignContent()
  const gap = () => (vertical ? s.addSpacer(6) : s.addSpacer())

  const l = d.load
  statRow(s, 'flame.fill', C.hart, 'BELASTUNG 7 T', String(l.week), l.label, C[l.status])
  gap()
  if (d.sleep) statRow(s, 'moon.zzz.fill', C.schlaf, 'SCHLAF', hm(d.sleep.hours), d.sleep.score ? String(d.sleep.score) : null)
  else statRow(s, 'moon.zzz.fill', C.schlaf, 'SCHLAF', '–')
  gap()
  if (d.hrv) {
    const st = HRV_STATUS[d.hrv.status] || [null, null]
    statRow(s, 'waveform.path.ecg', C.erh, 'HRV', `${d.hrv.value} ms`, st[0], st[1] ? C[st[1]] : null)
  } else statRow(s, 'waveform.path.ecg', C.erh, 'HRV', '–')
}

function footer(parent, res) {
  const f = parent.addStack()
  f.addSpacer()
  const msg = res.stale ? `Offline · Stand ${timeLabel(res.data.updated)}` : `Stand ${timeLabel(res.data.updated)}`
  text(f, msg, 8, res.stale ? C.warning : C.muted)
}

// ---------- Widget bauen ----------

function background(w) {
  const g = new LinearGradient()
  g.colors = [C.bg1, C.bg2]
  g.locations = [0, 1]
  g.startPoint = new Point(0, 0)
  g.endPoint = new Point(1, 1)
  w.backgroundGradient = g
}

function errorWidget(msg) {
  const w = new ListWidget()
  background(w)
  text(w, 'Kadenz', 14, C.text, 'bold')
  w.addSpacer(4)
  text(w, msg, 11, C.critical, 'regular', 4)
  return w
}

function lockWidget(res) {
  const w = new ListWidget()
  const d = res.data
  const wo = d.workout
  const t = w.addText(wo ? `${wo.when}: ${wo.title}` : 'Kein Workout geplant')
  t.font = Font.semiboldSystemFont(13)
  t.lineLimit = 1
  const parts = []
  if (wo) parts.push(workoutMeta(wo))
  const m = w.addText(parts.filter(Boolean).join(' · ') || ' ')
  m.font = Font.systemFont(11)
  m.lineLimit = 1
  const vals = [`Last ${d.load.week}`]
  if (d.sleep) vals.push(`Schlaf ${num(d.sleep.hours)} h`)
  if (d.hrv) vals.push(`HRV ${d.hrv.value}`)
  const b = w.addText(vals.join(' · '))
  b.font = Font.systemFont(11)
  b.lineLimit = 1
  return w
}

async function build() {
  const res = await load()
  if (!res.data) return errorWidget(`Keine Daten: ${res.error}\nURL und Schlüssel oben im Skript prüfen.`)
  const family = config.widgetFamily || 'medium'
  if (family.startsWith('accessory')) return lockWidget(res)

  const d = res.data
  const w = new ListWidget()
  background(w)
  w.url = APP_URL
  w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000)

  if (family === 'small') {
    w.setPadding(12, 12, 10, 12)
    workoutBlock(w, d, false)
    w.addSpacer()
    const row = w.addStack()
    row.centerAlignContent()
    const mini = (sym, color, val) => {
      icon(row, sym, 10, color)
      row.addSpacer(2)
      text(row, val, 11, C.text, 'semibold')
    }
    mini('flame.fill', C.hart, String(d.load.week))
    row.addSpacer()
    mini('moon.zzz.fill', C.schlaf, d.sleep ? num(d.sleep.hours) : '–')
    row.addSpacer()
    mini('waveform.path.ecg', C.erh, d.hrv ? String(d.hrv.value) : '–')
    return w
  }

  if (family === 'large') {
    w.setPadding(16, 16, 12, 16)
    workoutBlock(w, d, true)
    w.addSpacer(14)
    const tile = w.addStack()
    tile.backgroundColor = C.tile
    tile.cornerRadius = 14
    tile.setPadding(12, 12, 12, 12)
    tile.layoutVertically()
    stats(tile, d, true)
    tile.addSpacer(8)
    text(tile, `Fitness ${d.load.fitness} · Ermüdung ${d.load.fatigue} · Form ${d.load.form > 0 ? '+' : ''}${d.load.form}`, 10, C.muted)
    w.addSpacer()
    footer(w, res)
    return w
  }

  // mittel
  w.setPadding(14, 14, 10, 14)
  const main = w.addStack()
  const left = main.addStack()
  left.layoutVertically()
  workoutBlock(left, d, false)
  left.addSpacer()
  main.addSpacer()
  const right = main.addStack()
  right.backgroundColor = C.tile
  right.cornerRadius = 12
  right.setPadding(8, 10, 8, 10)
  right.size = new Size(128, 0)
  stats(right, d, true)
  w.addSpacer(2)
  footer(w, res)
  return w
}

const widget = await build()
if (config.runsInWidget) Script.setWidget(widget)
else await widget.presentMedium()
Script.complete()
