// Offline build only. Never deploy from this script.
import { createHash } from 'node:crypto'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { resolve } from 'node:path'
const folder = resolve(process.argv[2])
let source = await Bun.file(folder + '/web.mjs').text()
const hash = (s) => createHash('sha256').update(s).digest('hex')
if (hash(source) !== 'df934fd4bffb20ab35c6d14293ec6ddea3cc092c7eba2b1e16dc1d52dfc5f529')
  throw Error('Review the new host before patching')
const build = await Bun.build({
  entrypoints: [import.meta.dir + '/integration.mjs'],
  target: 'bun',
  format: 'iife',
  minify: true,
})
if (!build.success) throw new AggregateError(build.logs)
const moduleCode = await build.outputs[0].text()
function edit(anchor, replace) {
  if (source.split(anchor).length !== 2) throw Error('Host mismatch: ' + anchor)
  source = source.replace(anchor, () => replace)
}
const hook = 'function installAstrodayPolish(runtime) {'
edit(
  hook,
  moduleCode +
    '\nconst unpackPromo=globalThis.__bindUnpack({db:astrodayDb,session:astrodaySessionId,natalRoute:astrodayNatalRoute,env:Bun.env});\n' +
    hook,
)
const route = "if (request.method === 'GET' && new URL(request.url).pathname === '/_api/natal-chart')"
edit(
  route,
  "if (new URL(request.url).pathname.startsWith('/_api/unpack/')) return unpackPromo.api(request);\n        " +
    route,
)
const polish = 'html = astrodayPolishCabinet(original);'
edit(polish, 'html = unpackPromo.html(astrodayPolishCabinet(original));')
const b64 = brotliCompressSync(Buffer.from(source)).toString('base64')
if (brotliDecompressSync(Buffer.from(b64, 'base64')).toString() !== source) throw Error('Encoding')
const out = folder + '/candidate-web.mjs'
await Bun.write(out, source)
await Bun.write(folder + '/candidate-web.b64', b64)
console.log('Offline build', hash(b64).slice(0, 16), b64.length)
