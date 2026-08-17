import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

test('built host and client bundles are syntactically valid', () => {
  execFileSync(process.execPath, ['--check', 'lib/index.js'])
  execFileSync(process.execPath, ['--check', 'lib/client.js'])
})

test('browser bundle uses the official dsh ModuleLoader wrapper', () => {
  const client = readFileSync('lib/client.js', 'utf8')
  assert.ok(client.includes('window.__ModuleLoader__.load'))
  assert.ok(client.includes('dsh-collab'))
})
