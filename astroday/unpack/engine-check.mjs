import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { summarize, signs, bodies } from './chart.mjs'
const run = spawnSync(
  resolve(process.argv[3]),
  [
    '-B',
    '-c',
    `
import engine, json, datetime
for i in range(97):
 dt=datetime.datetime(1991,9,17,tzinfo=datetime.timezone.utc)+datetime.timedelta(minutes=15*i)
 chart=engine.birth_chart(dict(at=dt.isoformat(),latitude=55.75204 if i<96 else 68.97,longitude=37.61781,accurateBirthTime=True))
 cusps=chart['houseCusps']
 print(json.dumps([chart,[engine.sign(c).lower() for c in (cusps or [])],{p:engine.natal_house(v['longitude'],cusps) for p,v in chart['natalPositions'].items()}]))
`,
  ],
  { encoding: 'utf8', cwd: resolve(process.argv[2], 'candidate') },
)
assert.equal(run.status, 0, run.stderr)
const seen = new Set()
const cases = run.stdout
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
assert.equal(cases.length, 97)
for (const [i, [chart, reference, placements]] of cases.entries()) {
  if (i === 96) {
    assert.throws(() => summarize(chart), /polar/)
    continue
  }
  const houses = summarize(chart)
  if (i === 16) {
    assert.deepEqual(
      chart.houseCusps,
      [
        182.14002929, 205.28684469, 235.36115445, 272.94916774, 310.09551609, 339.57407574, 2.14002929,
        25.28684469, 55.36115445, 92.94916774, 130.09551609, 159.57407574,
      ],
    )
    assert.equal(chart.axes.ascendant, 182.14002929)
    assert.deepEqual(houses[0], { house: 1, sign: 'libra', planets: ['Mars'] })
  }
  seen.add(houses[0].sign)
  assert.deepEqual(
    houses.map((h) => h.sign),
    reference,
  )
  for (const planet of bodies)
    assert.equal(houses.find((h) => h.planets.includes(planet)).house, placements[planet])
}
assert.deepEqual([...seen].sort(), signs.slice().sort())
console.log('PASS 96 synthetic charts, 12 rising signs, 1152 cusp signs, 960 planet placements, polar case')
