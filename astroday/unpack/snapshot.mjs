// Obtain only public guest HTML/fonts and the two pinned source artifacts.
// Requires the project owner's existing authenticated Railway CLI. No uploads.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync, brotliDecompressSync } from 'node:zlib'
const dir = resolve(process.argv[2])
if (dir.startsWith(resolve(import.meta.dir, '../..') + '/') || dir === resolve(import.meta.dir, '../..'))
  throw Error('Use a private directory outside the repository')
mkdirSync(dir + '/candidate', { recursive: true, mode: 0o700 })
chmodSync(dir, 0o700)
const hash = (s) => createHash('sha256').update(s).digest('hex')
const save = (file, data) => writeFileSync(dir + '/' + file, data, { mode: 0o600 })
function read(service) {
  try {
    return JSON.parse(
      execFileSync(
        'railway',
        [
          'variable',
          'list',
          '--project',
          process.env.PROJECT_ID,
          '--environment',
          'staging',
          '--service',
          service,
          '--json',
        ],
        { maxBuffer: 8e6, stdio: ['ignore', 'pipe', 'ignore'] },
      ),
    )
  } catch {
    throw Error('Check Railway project ID and CLI access')
  }
}
const web = read('astroday-lunar-web')
const encoded = Object.keys(web)
  .filter((k) => /^ASTRODAY_POLISH_OUTER_\d+$/.test(k))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  .map((k) => web[k])
  .join('')
if (!hash(encoded).startsWith('9d4cb9012a7f1ad8')) throw Error('Review changed web version')
const engine = gunzipSync(Buffer.from(read('astroday-engine-v2-candidate').ASTRO_V2C_ENGINE_GZ, 'base64'))
if (hash(engine) !== '231d809e9c09d6e25582887bb0e60ce843396d4a1f2eb203e3f5b7a19cf319d3')
  throw Error('Review changed engine')
save('candidate/engine.py', engine)
save('web.mjs', brotliDecompressSync(Buffer.from(encoded, 'base64')))
const origin = 'https://astroday-lunar-web-staging.up.railway.app'
async function get(path) {
  const res = await fetch(origin + path, { credentials: 'omit' })
  if (!res.ok || new URL(res.url).origin !== origin) throw Error('Guest snapshot unavailable')
  return res
}
const html = await (await get('/app')).text()
const css = await (await get('/_lunar/fonts.css?v=5')).text()
if (!html.includes('id="guest"') || !html.includes('20261212-reader-period'))
  throw Error('Review guest cabinet')
save('cabinet.html', html)
save('fonts.css', css)
for (const [, path] of (html + css).matchAll(/url\((\/_lunar\/font\/s\/[a-z]+\/v\d+\/[\w-]+\.ttf)\)/g)) {
  save(path.split('/').pop(), Buffer.from(await (await get(path)).arrayBuffer()))
}
