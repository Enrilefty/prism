import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../scripts/check-translations.mjs', import.meta.url))

test('duplicate key in baseline still exits 2 in report-only mode', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prism-baseline-dup-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'source.json')
  const target = join(dir, 'target.json')
  const baseline = join(dir, 'baseline.json')

  writeFileSync(source, JSON.stringify({ field: 'alpha' }), 'utf8')
  writeFileSync(target, JSON.stringify({ field: 'alpha' }), 'utf8')
  // Preserve literal backslash-u escape so both spellings decode to "field".
  writeFileSync(baseline, '{"field":"alpha","fi\\u0065ld":"beta"}', 'utf8')

  const check = () => {
    const run = spawnSync(
      process.execPath,
      [cli, source, target, '--baseline', source, baseline, '--report-only', '--keys'],
      { encoding: 'utf8', timeout: 10000 },
    )
    assert.ifError(run.error)
    assert.equal(run.signal, null)
    return run
  }

  const invalid = check()
  assert.equal(invalid.status, 2)
  assert.equal(invalid.stdout, '')
  assert.match(JSON.parse(invalid.stderr).error, /duplicate key in the baseline translation file/i)
  assert.doesNotMatch(invalid.stderr, /alpha|beta/i)
  assert.ok(!invalid.stderr.includes(dir))
  assert.ok(!invalid.stderr.includes(JSON.stringify(dir).slice(1, -1)))

  writeFileSync(baseline, JSON.stringify({ field: 'alpha' }), 'utf8')
  const valid = check()
  assert.equal(valid.status, 0, valid.stderr)
  assert.equal(valid.stderr, '')
  const report = JSON.parse(valid.stdout)
  assert.equal(report.findings, 0)
  assert.equal(report.newBlocking, 0)
  assert.deepEqual(report.items, [])
})
