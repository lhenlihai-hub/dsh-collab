import test from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import * as Y from 'yjs'
import { CollabServer } from '../lib/index.js'

function onceMessage(ws, type, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`timeout waiting for ${type}`))
    }, timeoutMs)
    const onMessage = (data) => {
      const msg = JSON.parse(data.toString())
      if (msg.type === type) {
        cleanup()
        resolve(msg)
      }
    }
    const cleanup = () => {
      clearTimeout(timer)
      ws.off('message', onMessage)
    }
    ws.on('message', onMessage)
  })
}

async function connect(server, port, payload) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/relay`)
    const timer = setTimeout(() => {
      ws.close()
      reject(new Error('timeout waiting for welcome/error'))
    }, 4000)
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString())
      if (msg.type === 'welcome') {
        clearTimeout(timer)
        resolve({ ws, msg })
        return
      }
      if (msg.type === 'error') {
        clearTimeout(timer)
        const error = new Error(msg.message)
        error.code = msg.code
        reject(error)
      }
    })
    ws.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'join', ...payload }))
    })
  })
}

test('room collaboration: create, join, sync, commit, work log and dispose', async (t) => {
  const server = new CollabServer(0, '/relay')
  await server.ready
  const port = server.port
  t.after(() => server.dispose())

  const alice = await connect(server, port, {
    room: 'test-room',
    password: 'secret',
    name: 'Alice',
    color: '#123456',
    create: true,
  })
  assert.equal(alice.msg.role, 'editor')
  assert.equal(alice.msg.users.length, 1)
  assert.ok(alice.msg.events.some((event) => event.type === 'room-created'))

  const bob = await connect(server, port, {
    room: 'test-room',
    password: 'secret',
    name: 'Bob',
    color: '#abcdef',
  })
  assert.equal(bob.msg.role, 'editor')
  assert.equal(bob.msg.users.length, 2)

  const viewer = await connect(server, port, {
    room: 'test-room',
    password: '',
    name: 'Viewer',
    color: '#fedcba',
  })
  assert.equal(viewer.msg.role, 'viewer')
  assert.equal(viewer.msg.users.length, 3)

  await assert.rejects(
    () => connect(server, port, { room: 'test-room', password: 'wrong', name: 'Mallory' }),
    (error) => error.code === 'BAD_PASSWORD',
  )

  // Alice edits the shared Yjs document and the viewer receives the update.
  const doc = new Y.Doc()
  Y.applyUpdate(doc, new Uint8Array(Buffer.from(alice.msg.update, 'base64')))
  const text = doc.getText('code')
  text.insert(text.length, '\nprint("hello from alice")\n')
  const update = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
  alice.ws.send(JSON.stringify({ type: 'update', update }))

  const updateMessage = await onceMessage(viewer.ws, 'update')
  const viewerDoc = new Y.Doc()
  Y.applyUpdate(viewerDoc, new Uint8Array(Buffer.from(updateMessage.update, 'base64')))
  assert.ok(viewerDoc.getText('code').toString().includes('hello from alice'))

  // Alice commits and Bob receives both the commit and a work-log event.
  const commitMessagePromise = onceMessage(bob.ws, 'commit')
  const eventMessagePromise = onceMessage(bob.ws, 'event')
  alice.ws.send(JSON.stringify({ type: 'commit', message: 'add hello world' }))
  const [commitMessage, eventMessage] = await Promise.all([commitMessagePromise, eventMessagePromise])
  assert.equal(commitMessage.commit.message, 'add hello world')
  assert.equal(commitMessage.commit.author, 'Alice')
  assert.ok(commitMessage.commit.snapshot.includes('hello from alice'))
  assert.equal(eventMessage.event.type, 'commit')

  const snapshot = server.snapshot()
  assert.equal(snapshot.rooms.length, 1)
  assert.equal(snapshot.rooms[0].id, 'test-room')
  assert.equal(snapshot.rooms[0].online, 3)

  alice.ws.close()
  bob.ws.close()
  viewer.ws.close()
})
