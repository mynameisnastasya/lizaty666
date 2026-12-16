import { test, expect } from 'bun:test'
import { signs, bodies, summarize, houseOf, birthInstant } from './chart.mjs'
import { season, calendar, campaign } from './campaign.mjs'
import { firstLetter, planets, readings } from './letter.mjs'
import { bind } from './integration.mjs'
import { Database } from 'bun:sqlite'
const cusps = Array.from({ length: 12 }, (_, i) => (355 + i * 30) % 360)
const sample = {
  houseKnown: true,
  cusps,
  accurate: true,
  positions: bodies.map((body, i) => ({ body, longitude: cusps[i] })),
}
const cfg = { ...season, enabled: true }
const start = Date.parse('2026-12-16T17:00:00Z')
test('midnight is local to campaign, unpublished chapters stay locked', () => {
  expect(calendar(season, start)).toBeNull()
  expect(calendar(cfg, start - 1)[0].available).toBe(false)
  expect(calendar(cfg, start)[0].available).toBe(true)
  expect(calendar(cfg, start + 11 * 86400000).filter((d) => d.available)).toHaveLength(1)
  expect(calendar(cfg, Date.parse(cfg.entryEndsAt))).toBeNull()
  expect(bind({ env: {} }).html('<body></body>')).toBe('<body></body>')
})
test('historical clock: Moscow before time reform, midnight, gap, fold and invalid inputs', () => {
  expect(birthInstant('2000-07-15', '11:00', 'Europe/Moscow')).toBe('2000-07-15T07:00:00.000Z')
  expect(birthInstant('1991-09-17', '07:00', 'Europe/Moscow')).toBe('1991-09-17T04:00:00.000Z')
  expect(birthInstant('2000-01-01', '00:00', 'Asia/Kathmandu')).toBe('1999-12-31T18:15:00.000Z')
  for (const [day, time, err] of [
    ['2026-03-29', '02:30', 'gap'],
    ['2026-10-25', '02:30', 'fold'],
    ['2022-02-29', '01:05', 'date'],
    ['2000-01-01', '', 'date'],
    ['2000-01-01', '24:01', 'date'],
  ]) {
    expect(() => birthInstant(day, time, 'Europe/Berlin', start)).toThrow(err)
  }
})
test('half-open arcs wrap at zero, exact cusp starts new house', () => {
  for (let i = 0; i < 12; i++) expect(houseOf(cusps[i], cusps)).toBe(i + 1)
  for (const n of [355, 359.999, 360, 0, 24.99]) expect(houseOf(n, cusps)).toBe(1)
  expect(houseOf(25, cusps)).toBe(2)
  expect(summarize(sample)[0]).toEqual({ house: 1, sign: 'pisces', planets: ['Sun'] })
  expect(summarize(sample).at(-1).planets).toEqual([])
  expect(firstLetter({ sign: 'scorpio', planets: [] }).planets).toEqual([])
  expect(firstLetter(null).planets).toBeNull()
})
test('reject partial, invalid, conflicting and polar charts', () => {
  for (const patch of [
    { positions: [] },
    { positions: [...sample.positions, sample.positions[0]] },
    { positions: sample.positions.map((p) => ({ ...p, house: 3 })) },
    { cusps: [...cusps].reverse() },
    { houseKnown: false },
  ]) {
    expect(() => summarize({ ...sample, ...patch })).toThrow('partial')
  }
  expect(() => summarize({ houseUnavailableReason: 'polar_latitude' })).toThrow('polar')
})
test('every sign, planet and combination is unique, no invented planet', () => {
  expect(Object.keys(readings)).toEqual(signs)
  expect(Object.keys(planets)).toEqual(bodies)
  const texts = Object.values({ ...readings, ...planets })
  expect(new Set(texts).size).toBe(22)
  for (const [i, t] of texts.entries()) {
    expect(t.split(/\s+/).length).toBeGreaterThanOrEqual(i < 12 ? 250 : 90)
    expect(t).not.toMatch(/TODO|undefined|заглушк/)
  }
  for (const sign of signs) {
    for (const body of bodies) {
      const l = firstLetter({ sign, planets: [body] })
      expect(l.planets).toEqual([{ body, text: planets[body] }])
      expect(l.reading).toBe(readings[sign])
    }
  }
  expect(firstLetter({ sign: 'libra', planets: ['Mars', 'Moon'] }).together).toBeTruthy()
  expect(firstLetter(null).practice).toHaveLength(3)
})
const ddl = await Bun.file(import.meta.dir + '/schema.sql').text()
function setup() {
  const db = new Database(':memory:')
  db.exec(ddl)
  let now = start,
    user = 'test-a',
    birth
  const handle = campaign(cfg, {
    key: 'k'.repeat(32),
    now: () => now,
    session: () => user,
    verified: () => true,
    profile: () => sample,
    opened: (s, o) =>
      db
        .query('select day from astroday_unpack_open where season=? and participant=?')
        .all(s, o)
        .map((x) => x.day),
    record: (s, o, d) =>
      db
        .query(
          'insert into astroday_unpack_open(season,participant,day) values(?,?,?) on conflict do nothing',
        )
        .run(s, o, d),
    place: (id) =>
      id === '1' ? { id: '1', latitude: 55.75204, longitude: 37.61781, timezone: 'Europe/Moscow' } : null,
    natal: (b) => {
      birth = b
      return sample
    },
  })
  async function send(action, data = {}) {
    const body = JSON.stringify(data)
    const r = await handle(
      new Request('http://local/_api/unpack/' + action, {
        method: 'POST',
        body,
        headers: {
          'content-length': Buffer.byteLength(body).toString(),
          'content-type': 'application/json',
          'x-unpack': '1',
        },
      }),
    )
    expect(r.headers.get('cache-control')).toContain('no-store')
    return r.json()
  }
  return { send, move: (t) => (now = t), login: (id) => (user = id), birth: () => birth }
}
test('free profile, separate calculation ignores client coordinates and rejects bogus IDs', async () => {
  const { send, birth } = setup()
  const { scope } = await send('state')
  expect((await send('profile', { scope })).houses).toHaveLength(12)
  const data = { scope, date: '1991-09-17', time: '07:00', id: '1', latitude: 0, longitude: 0 }
  expect((await send('calculate', { ...data, id: '2' })).error).toBe('place')
  expect((await send('calculate', { ...data, time: '' })).error).toBe('date')
  expect(birth()).toBeUndefined()
  const result = await send('calculate', data)
  expect(birth().latitude).toBe(55.75204)
  expect(JSON.stringify(result)).not.toMatch(/1991|latitude|longitude|timeZone/)
  expect(result.houses).toHaveLength(12)
})
test('no early letters, no double count, no cross-account ticket and no expired replay', async () => {
  const { send, move, login } = setup()
  const { scope } = await send('state')
  const { ticket } = await send('profile', { scope })
  const data = { scope, ticket, mode: 'personal', day: 1 }
  move(start - 1)
  expect((await send('open', data)).error).toBe('locked')
  move(start)
  expect((await send('open', { ...data, day: 2 })).error).toBe('locked')
  expect((await send('open', { ...data, ticket: ticket.slice(1) })).error).toBe('expired')
  expect((await send('state')).opened).toEqual([])
  const both = await Promise.all([send('open', data), send('open', data)])
  expect(both[0].letter.sign).toBe('pisces')
  expect((await send('state')).opened).toEqual([1])
  login('test-b')
  expect((await send('open', data)).error).toBe('session')
  const other = await send('state')
  expect(other.opened).toEqual([])
  expect((await send('open', { ...data, scope: other.scope })).error).toBe('expired')
  login('test-a')
  move(start + 3600000)
  expect((await send('open', data)).error).toBe('expired')
  move(Date.parse(cfg.entryEndsAt))
  expect((await send('open', data)).error).toBe('closed')
})

test('each first-house letter has a distinct message, action plan and takeaway', () => {
  const versions = [...signs.map((sign) => firstLetter({ sign, planets: [] })), firstLetter(null)]
  for (const k of ['title', 'hook', 'reading', 'rule']) {
    expect(new Set(versions.map((l) => l[k])).size).toBe(13)
  }
  for (const v of versions) {
    expect(v.version).toBe(2)
    expect(v.choices).toHaveLength(3)
    expect(v.practice.map(([t]) => t)).toEqual(['10 минут', '35 минут', '15 минут'])
    expect(JSON.stringify(v)).not.toMatch(/undefined|TODO|заглушк/)
  }
  expect(new Set(versions.flatMap((v) => v.choices.map(([, step]) => step))).size).toBe(39)
  expect(firstLetter({ sign: 'libra', planets: ['Mars'] }).together).toContain('Марс в первом доме')
  expect(firstLetter({ sign: 'libra', planets: ['Moon'] }).together).toBeNull()
  expect(firstLetter(null).together).toBeNull()
  for (const a of bodies)
    for (const b of bodies)
      if (a !== b) {
        expect(firstLetter({ sign: 'aries', planets: [a, b] }).together).not.toMatch(/undefined/)
      }
})
