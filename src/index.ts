/**
 * dsh-collab — host half.
 *
 * Starts an optional local WebSocket relay so LAN users can connect without a
 * public server. It also exposes a loopback config route for the browser half
 * to prefill the local server URL.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { CollabServer } from './collab-server.ts'
import {
  UNINSTALL_CONFIRMATION,
  uninstallCurrentPlugin,
} from './uninstall.ts'

export const inject = ['webServer', 'appExit']

declare module '@deepseek-ai/cordis' {
  interface Context {
    appExit?: (code: number) => void
  }
}

interface WebServerLike {
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

type Envelope = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } }

const OK = (value: unknown): Envelope => ({ ok: true, value })
const FAIL = (code: string, message: string): Envelope => ({ ok: false, error: { code, message } })

function json(res: ServerResponse, envelope: Envelope, status = 200): void {
  if (res.headersSent !== true) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(envelope))
  }
}

function isLoopback(req: IncomingMessage): boolean {
  const addr = req.socket.remoteAddress ?? ''
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

export function apply(ctx: Context): void {
  let server: CollabServer | undefined
  try {
    server = new CollabServer()
  } catch (error) {
    console.error('[dsh-collab] failed to start local relay:', error instanceof Error ? error.message : String(error))
  }

  const webServer = (ctx as unknown as { webServer: WebServerLike }).webServer
  ctx.effect(() => {
    const disposers: Array<() => void> = []
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/collab/config',
        handler: (req, res) => {
          if (isLoopback(req) !== true) {
            json(res, FAIL('forbidden', 'loopback-only'), 403)
            return
          }
          if (req.method !== 'GET') {
            json(res, FAIL('method-not-allowed', 'GET only'), 405)
            return
          }
          if (server === undefined) {
            json(res, FAIL('SERVER_NOT_STARTED', 'local relay is not running'), 500)
            return
          }
          json(res, OK(server.snapshot()))
        },
      }))

    disposers.push(webServer.register({
      kind: 'exact',
      path: '/collab/uninstall',
      handler: (req, res) => {
        if (isLoopback(req) !== true) {
          json(res, FAIL('forbidden', 'loopback-only'), 403)
          return
        }
        if (req.method !== 'POST') {
          json(res, FAIL('method-not-allowed', 'POST only'), 405)
          return
        }
        try {
          const confirmation = (req.headers['x-collab-confirmation'] as string) ?? ''
          if (confirmation !== UNINSTALL_CONFIRMATION) {
            json(res, FAIL('bad-request', 'uninstall confirmation is invalid'), 400)
            return
          }
          const profile = uninstallCurrentPlugin({
            execPath: process.execPath,
            argv: process.argv,
          })
          const appExit = ctx.appExit
          if (typeof appExit === 'function') {
            setTimeout(() => { appExit(0) }, 750)
          }
          json(res, OK({ removed: true, profile, restartRequired: true }))
        } catch (error) {
          json(res, FAIL('UNINSTALL_FAILED', error instanceof Error ? error.message : String(error)))
        }
      },
    }))

    return () => {
      for (const dispose of disposers) dispose()
      server?.dispose()
    }
  }, 'dsh-collab: local relay + config route')
}

export { CollabServer } from './collab-server.ts'
export type { CollabSnapshot, CollabUser, CommitRecord, WorkEvent } from './collab-server.ts'
export {
  PLUGIN_PACKAGE,
  UNINSTALL_CONFIRMATION,
  resolveProfileName,
  uninstallCurrentPlugin,
} from './uninstall.ts'
export default apply
