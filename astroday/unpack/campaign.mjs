import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { birthInstant, summarize, localDay, fail } from './chart.mjs'
import { firstLetter } from './letter.mjs'

export const season = {
  enabled: false,
  seasonId: 'unpack-2026',
  zone: 'Asia/Novokuznetsk',
  launchDate: '2026-12-17',
  dayCount: 12,
  entryEndsAt: '2027-01-01T00:00:00+07:00',
  archivedMode: false,
}
export function calendar(config, now) {
  if (!config.enabled || config.archivedMode || now >= Date.parse(config.entryEndsAt)) return null
  const today = localDay(now, config.zone)
  return Array.from({ length: config.dayCount }, (_, i) => {
    const day = new Date(Date.parse(config.launchDate + 'T00:00Z') + 86400000 * i).toISOString().slice(0, 10)
    return { day, available: i === 0 && today >= day, prepared: i === 0 }
  })
}

export function campaign(config, io) {
  if (config.enabled && !(io.key?.length >= 32)) throw Error('Missing seasonal signing key')
  const mac = (value) => createHmac('sha256', io.key).update(value).digest('base64url')
  return async function handle(req) {
    const now = io.now(),
      days = calendar(config, now)
    const action = new URL(req.url).pathname.slice('/_api/unpack/'.length)
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
      Vary: 'Cookie',
      'X-Content-Type-Options': 'nosniff',
    })
    const reply = (value, status = 200) => Response.json(value, { headers, status })
    if (!days) return reply({ error: 'closed' }, 404)
    if (
      req.method !== 'POST' ||
      req.headers.get('content-type') !== 'application/json' ||
      req.headers.get('x-unpack') !== '1' ||
      req.headers.get('sec-fetch-site') === 'cross-site'
    )
      return reply({ error: 'request' }, 403)
    try {
      const len = Number(req.headers.get('content-length'))
      if (!(len > 0 && len < 4096)) return reply({ error: 'request' }, 413)
      const input = await req.json()
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('request')
      const user = await io.session(req)
      let guest = req.headers.get('cookie')?.match(/(?:^|; *)ad_unpack=([\w-]{43})(?:;|$)/)?.[1]
      if (!user && !guest) {
        guest = randomBytes(32).toString('base64url')
        headers.set(
          'Set-Cookie',
          'ad_unpack=' +
            guest +
            '; HttpOnly; SameSite=Lax; Path=/_api/unpack; Max-Age=2592000' +
            (io.local ? '' : '; Secure'),
        )
      }
      const owner = mac(config.seasonId + ':' + (user ? 'tg:' + user : 'guest:' + guest))
      const scope = mac('session:' + owner)
      if (action === 'state') {
        const opened = await io.opened(config.seasonId, owner)
        return reply({
          days,
          scope,
          zone: config.zone,
          opened,
          profile: !!user && (await io.verified(user)),
          preview: !!io.local,
        })
      }
      if (input.scope !== scope) return reply({ error: 'session' }, 409)
      if (action === 'places') {
        const q = typeof input.q === 'string' ? input.q.trim().toLowerCase() : ''
        if (!/^[\p{L}\p{M} '-]{2,55}$/u.test(q)) fail('place')
        const places = await io.search(q)
        return reply({ places: places.map(({ id, label }) => ({ id: String(id), label })) })
      }
      if (action === 'calculate' || action === 'profile') {
        let chart
        if (action === 'profile') {
          if (!user || !(await io.verified(user))) fail('profile')
          chart = await io.profile(req)
          if (!chart?.accurate) fail('profile')
        } else {
          if (typeof input.id !== 'string' || !/^\d{1,10}$/.test(input.id)) fail('place')
          const city = await io.place(input.id)
          if (
            !city ||
            String(city.id) !== input.id ||
            !Number.isFinite(city.latitude) ||
            !Number.isFinite(city.longitude)
          )
            fail('place')
          const at = birthInstant(input.date, input.time, city.timezone, now)
          chart = await io.natal({
            at,
            accurateBirthTime: true,
            latitude: city.latitude,
            longitude: city.longitude,
          })
        }
        const houses = summarize(chart)
        const payload = Buffer.from(JSON.stringify([now + 3600000, houses[0]])).toString('base64url')
        return reply({ houses, ticket: payload + '.' + mac(owner + ':' + payload) })
      }
      if (action === 'open') {
        if (input.day !== 1 || !days[0].available) return reply({ error: 'locked' }, 403)
        let first = null
        if (input.mode === 'personal') {
          const [payload, sig] = String(input.ticket).split('.')
          const expected = mac(owner + ':' + payload)
          if (!/^[\w-]{43}$/.test(sig || '') || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected)))
            fail('expired')
          const [expiry, house] = JSON.parse(Buffer.from(payload, 'base64url').toString())
          if (expiry <= now) fail('expired')
          first = house
        } else if (input.mode !== 'general') fail('request')
        const letter = firstLetter(first)
        await io.record(config.seasonId, owner, 1)
        return reply({ letter })
      }
      return reply({ error: 'request' }, 404)
    } catch (err) {
      const known = ['date', 'fold', 'gap', 'place', 'profile', 'expired', 'polar', 'partial', 'request']
      return known.includes(err.message)
        ? reply({ error: err.message }, 422)
        : reply({ error: 'unavailable' }, 503)
    }
  }
}
