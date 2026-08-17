/**
 * dsh-collab — browser half entry.
 *
 * Mounts a small collaborative editor panel into the dsh web UI. Users enter a
 * room number + password to join; no registration is needed.
 */

import type { Context } from '@deepseek-ai/cordis'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { App } from './app.tsx'
import { injectStyles, removeStyles } from './styles.ts'

export const inject: string[] = []

const HOST_ID = 'dsh-collab-root'

export function apply(ctx: Context): void {
  ctx.effect(() => {
    injectStyles()
    const host = document.createElement('div')
    host.id = HOST_ID
    document.body.appendChild(host)
    let root: Root | undefined
    try {
      root = createRoot(host)
      root.render(createElement(App))
    } catch (error) {
      console.error('[dsh-collab] mount failed:', error)
    }
    return () => {
      try {
        root?.unmount()
      } catch {
        // Already torn down by the shell.
      }
      host.remove()
      removeStyles()
    }
  }, 'dsh-collab: mount panel')
}
