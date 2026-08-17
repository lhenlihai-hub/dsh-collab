import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PLUGIN_PACKAGE,
  UNINSTALL_CONFIRMATION,
  resolveProfileName,
  uninstallCurrentPlugin,
} from '../lib/index.js'

test('resolves official dsh web and profile CLI forms', () => {
  assert.equal(PLUGIN_PACKAGE, 'dsh-collab')
  assert.equal(UNINSTALL_CONFIRMATION, 'remove dsh-collab')
  assert.equal(resolveProfileName(['node', '/bin/dsh', 'web']), 'web')
  assert.equal(resolveProfileName(['node', '/bin/dsh', '--profile', 'pro']), 'pro')
  assert.equal(resolveProfileName(['node', '/bin/dsh', '--profile=staging']), 'staging')
  assert.equal(resolveProfileName(['node', '/bin/dsh']), null)
})

test('uninstalls only this package through the official CLI', () => {
  const calls = []
  const profile = uninstallCurrentPlugin(
    { execPath: '/usr/bin/node', argv: ['node', '/usr/local/bin/dsh', '--profile', 'web'] },
    (command, args, options) => {
      calls.push({ command, args, options })
      return { status: 0 }
    },
  )
  assert.equal(profile, 'web')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, '/usr/bin/node')
  assert.deepEqual(calls[0].args, [
    '/usr/local/bin/dsh',
    'plugin',
    '--profile',
    'web',
    'remove',
    'dsh-collab',
  ])
  assert.equal(calls[0].options.encoding, 'utf8')
  assert.equal(calls[0].options.timeout, 120_000)
})
