// Only a local guest cabinet. No Railway credentials, host scripts cannot issue live writes.
import { Database } from 'bun:sqlite'
import { randomBytes, createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { campaign, season } from './campaign.mjs'
import { decorate } from './integration.mjs'
const dir = resolve(process.argv[2])
const python = resolve(process.argv[3])
const src = await Bun.file(dir + '/candidate/engine.py').arrayBuffer()
if (
  createHash('sha256').update(new Uint8Array(src)).digest('hex') !==
  '231d809e9c09d6e25582887bb0e60ce843396d4a1f2eb203e3f5b7a19cf319d3'
)
  throw Error('Unexpected natal engine')
const db = new Database(':memory:')
db.exec(await Bun.file(import.meta.dir + '/schema.sql').text())
const places = new Database(dir + '/cities.sqlite', { readonly: true })
const countries = new Intl.DisplayNames(['ru'], { type: 'region' })
const config = { ...season, enabled: true }
const handle = campaign(config, {
  now: () => Date.parse('2026-12-17T10:00:00+07:00'),
  key: randomBytes(32),
  local: true,
  session: () => null,
  search(q) {
    const term = '|' + q.replaceAll('ё', 'е')
    return places
      .query(
        "select id,name,country,region,timezone,aliases from cities where instr(aliases,?) order by instr(aliases||'|',?)>0 desc,pop desc limit 12",
      )
      .all(term, term + '|')
      .map((c) => ({
        id: c.id,
        label: [c.name, countries.of(c.country), c.region && 'регион ' + c.region, c.timezone]
          .filter(Boolean)
          .join(' · '),
      }))
  },
  place: (id) => places.query('select id,latitude,longitude,timezone from cities where id=?').get(id),
  async natal(birth) {
    const p = Bun.spawn(
      [
        python,
        '-B',
        '-c',
        'from engine import birth_chart;import sys,json;print(json.dumps(birth_chart(json.load(sys.stdin))))',
      ],
      {
        cwd: dir + '/candidate',
        stdin: new Blob([JSON.stringify(birth)]),
        stdout: 'pipe',
        stderr: 'ignore',
        env: { LANG: 'en_US.UTF-8' },
      },
    )
    return new Response(p.stdout).json()
  },
  opened: (s, o) =>
    db
      .query('select day from astroday_unpack_open where season=? and participant=?')
      .all(s, o)
      .map((x) => x.day),
  record: (s, o, d) =>
    db.query('insert or ignore into astroday_unpack_open(season,participant,day) values(?,?,?)').run(s, o, d),
})
const html = decorate(await Bun.file(dir + '/cabinet.html').text())
const port = Number(process.argv[4] || 4187)
const server = Bun.serve({
  port,
  hostname: '127.0.0.1',
  maxRequestBodySize: 4096,
  async fetch(req) {
    const path = new URL(req.url).pathname
    if (req.headers.get('host') !== '127.0.0.1:' + port) return new Response('', { status: 403 })
    if (path === '/_preview') return new Response('unpack-preview-v1')
    if (path.startsWith('/_api/unpack/')) return handle(req)
    if (path === '/' || path === '/app')
      return new Response(html, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy':
            "default-src 'self' data:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        },
      })
    if (path === '/_lunar/fonts.css') return new Response(Bun.file(dir + '/fonts.css'))
    if (/^\/_lunar\/font\/s\/[a-z]+\/v\d+\/[\w-]+\.ttf$/.test(path))
      return new Response(Bun.file(dir + '/' + path.split('/').pop()))
    if (path.startsWith('/_api/'))
      return Response.json({ json: { signedIn: false } }, { status: path.includes('auth/') ? 401 : 200 })
    return new Response('В превью доступны календарь и первый дом.', { status: 404 })
  },
})
console.log('Local only', server.url.href)
