import { campaign, season, calendar } from './campaign.mjs'
import styles from './unpack.css' with { type: 'text' }
import client from './client.js' with { type: 'text' }

export function decorate(html) {
  if (!html.includes('id="guest"') || !html.includes('id="view-day"') || html.includes('id="unpack-entry"'))
    return html
  return html.replace(
    '</body>',
    () =>
      '<script id="unpack-entry" type="module">' +
      'const css=' +
      JSON.stringify(styles) +
      ';\n' +
      client +
      '</script></body>',
  )
}

// Host functions are supplied by the checked lunar-web release, never by the browser.
export function bind({ db, session, natalRoute, env }) {
  const config = {
    ...season,
    enabled: env.ASTRODAY_UNPACK_ENABLED === '1' && env.ASTRODAY_UNPACK_KEY?.length >= 32,
  }
  const api = campaign(config, {
    now: Date.now,
    key: env.ASTRODAY_UNPACK_KEY,
    session,
    verified: async (id) =>
      (
        await db().unsafe(
          'SELECT 1 FROM liz_birth_profiles WHERE telegram_id=$1 AND birth_time_verified IS TRUE AND birth_at_iso IS NOT NULL AND birth_lat IS NOT NULL AND birth_lon IS NOT NULL LIMIT 1',
          [id],
        )
      ).length > 0,
    async profile(req) {
      const r = await natalRoute(
        new Request(new URL('/_api/natal-chart', req.url), {
          headers: { cookie: req.headers.get('cookie') || '' },
        }),
      )
      if (!r.ok) throw Error()
      return (await r.json()).json
    },
    async search(q) {
      const rows = await db().unsafe(
        `SELECT city_id::text AS id,name_ru,country_ru,region_code,time_zone FROM liz_geo_cities
        WHERE lower(name_ru) LIKE $1 OR lower(name_ascii) LIKE $1 OR EXISTS
        (SELECT 1 FROM jsonb_array_elements_text(aliases) a(alias) WHERE lower(a.alias) LIKE $1)
        ORDER BY lower(name_ru)=$2 DESC, population DESC LIMIT 12`,
        [q + '%', q],
      )
      return rows.map((c) => ({
        id: c.id,
        label: [c.name_ru, c.country_ru, c.region_code && 'регион ' + c.region_code, c.time_zone]
          .filter(Boolean)
          .join(' · '),
      }))
    },
    async place(id) {
      const [c] = await db().unsafe(
        'SELECT city_id::text AS id,latitude::float8 AS latitude,longitude::float8 AS longitude,time_zone AS timezone FROM liz_geo_cities WHERE city_id=$1',
        [id],
      )
      return c
    },
    async natal(birth) {
      const url = new URL(
        '/v2/natal',
        env.ASTRODAY_SKY_ENGINE_ORIGIN || 'http://astroday-engine-v2c.railway.internal:8080',
      )
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'application/json',
          authorization: 'Bearer ' + env.ASTRODAY_PERIOD_ENGINE_TOKEN,
        },
        body: JSON.stringify({ birth, houseSystem: 'placidus' }),
      })
      if (!res.ok) throw Error()
      return res.json()
    },
    opened: async (s, o) =>
      (
        await db().unsafe('SELECT day FROM astroday_unpack_open WHERE season=$1 AND participant=$2', [s, o])
      ).map((x) => x.day),
    record: (s, o, d) =>
      db().unsafe(
        'INSERT INTO astroday_unpack_open(season,participant,day) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [s, o, d],
      ),
  })
  return { api, html: (html) => (calendar(config, Date.now()) ? decorate(html) : html) }
}
globalThis.__bindUnpack = bind
