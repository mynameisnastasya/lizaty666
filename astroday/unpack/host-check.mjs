// Evaluate only our compiled insertion. Do not boot any Railway process or connect to its database.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { decorate } from './integration.mjs'
const dir = resolve(process.argv[2])
const source = await Bun.file(dir + '/web.mjs').text()
const patched = await Bun.file(dir + '/candidate-web.mjs').text()
const html = await Bun.file(dir + '/cabinet.html').text()
const offset = source.indexOf('function installAstrodayPolish(runtime)')
assert.equal(source.slice(0, offset), patched.slice(0, offset))
const inserted = patched.slice(offset, patched.indexOf('const unpackPromo=globalThis.__bindUnpack'))
await Bun.write(dir + '/module-test.mjs', inserted)
await import(dir + '/module-test.mjs')
const factory = globalThis.__bindUnpack
const env = { ASTRODAY_UNPACK_ENABLED: '1', ASTRODAY_UNPACK_KEY: 'x'.repeat(32) }
const app = factory({ env, session: () => null, db: () => ({ unsafe: async () => [] }) })
assert.equal(factory({ env: {} }).html(html), html)
const now = Date.now
try {
  Date.now = () => Date.parse('2026-12-17T00:00:00+07:00')
  assert.equal(app.html(html) === decorate(html), true)
  assert.equal(decorate(decorate(html)) === decorate(html), true)
  assert.ok(app.html(html).includes('id="unpack-entry"'))
  assert.ok(!app.html(html).includes('за столом совсем другой вечер'))
  const state = await app.api(
    new Request('http://demo/_api/unpack/state', {
      method: 'POST',
      headers: { 'x-unpack': '1', 'content-type': 'application/json', 'content-length': '2' },
      body: '{}',
    }),
  )
  assert.equal(state.status, 200)
  assert.equal((await state.json()).profile, false)
  assert.equal(patched.includes('unpackPromo.html(astrodayPolishCabinet(original))'), true)
  assert.equal(patched.includes('return unpackPromo.api(request)'), true)
} finally {
  Date.now = now
}
console.log('PASS compiled lunar-web injection, off switch, anonymous state and hidden content')
