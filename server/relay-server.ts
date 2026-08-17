/**
 * Standalone public relay server for dsh-collab.
 *
 * Deploy this on a small VPS / PaaS to let collaborators connect from anywhere.
 * Clients only need the relay URL, a room number and the room password.
 *
 * Run:
 *   DSH_COLLAB_PORT=47823 node server/relay-server.ts
 * or after build:
 *   node server/relay-server.mjs
 */

import { CollabServer } from '../src/collab-server.ts'

const port = Number(process.env.DSH_COLLAB_PORT ?? 47823)
const server = new CollabServer(port, '/relay')
console.log(`[dsh-collab] relay listening on ws://0.0.0.0:${port}/relay`)

function shutdown() {
  server.dispose()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
