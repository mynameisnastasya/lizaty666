export const bodies = [
  'Sun',
  'Moon',
  'Mercury',
  'Venus',
  'Mars',
  'Jupiter',
  'Saturn',
  'Uranus',
  'Neptune',
  'Pluto',
]
export const signs = [
  'aries',
  'taurus',
  'gemini',
  'cancer',
  'leo',
  'virgo',
  'libra',
  'scorpio',
  'sagittarius',
  'capricorn',
  'aquarius',
  'pisces',
]
export const fail = (code) => {
  throw new RangeError(code)
}
export const localDay = (instant, zone) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(instant)

// Adapted from ASTRODAY localBirthToUtc. Resolve every distinct historic offset
// close to the given wall time and require exactly one round-trip match.
export function birthInstant(day, time, zone, now = Date.now()) {
  if (
    typeof day !== 'string' ||
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    day < '1900-01-01' ||
    typeof time !== 'string' ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  )
    fail('date')
  const ms = Date.parse(day + 'T' + time + ':00Z')
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day) fail('date')
  if (!zone) fail('place')
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  function wall(t) {
    const p = Object.fromEntries(clock.formatToParts(t).map((x) => [x.type, Number(x.value)]))
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  }
  const offsets = new Set([-3, -2, -1, 0, 1, 2, 3].map((d) => ms + d * 86400000).map((t) => wall(t) - t))
  const matches = Array.from(offsets, (o) => ms - o).filter((t) => wall(t) === ms)
  if (matches.length !== 1) fail(matches.length ? 'fold' : 'gap')
  if (matches[0] > now) fail('date')
  return new Date(matches[0]).toISOString()
}
const norm = (n) => (n < 0 ? n + 360 : n === 360 ? 0 : n)
const angle = (n) => Number.isFinite(n) && n >= 0 && n <= 360
export function houseOf(lon, cusps) {
  return cusps.findIndex((start, i) => norm(lon - start) < norm(cusps[(i + 1) % 12] - start)) + 1
}
export function summarize(n) {
  if (n?.polar || n?.houseUnavailableReason === 'polar_latitude') fail('polar')
  const raw = n?.houseCusps ?? n?.cusps
  if (n?.houseKnown !== true || !Array.isArray(raw) || raw.length !== 12 || !raw.every(angle)) fail('partial')
  const cusps = raw.map(norm)
  const widths = cusps.map((c, i) => norm(cusps[(i + 1) % 12] - c))
  if (widths.some((w) => w <= 0) || Math.abs(widths.reduce((s, w) => s + w, 0) - 360) > 1e-6) fail('partial')
  const result = cusps.map((lon, i) => ({ house: i + 1, sign: signs[Math.floor(lon / 30)], planets: [] }))
  for (const body of bodies) {
    const items = n.positions?.filter((p) => p.body === body) ?? [n.natalPositions?.[body]]
    const p = items[0]
    if (items.length !== 1 || !angle(p?.longitude)) fail('partial')
    const h = houseOf(norm(p.longitude), cusps)
    if (!h || (p.house != null && h !== p.house)) fail('partial')
    result[h - 1].planets.push(body)
  }
  return result
}
