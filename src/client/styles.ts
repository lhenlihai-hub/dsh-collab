const STYLE_ID = 'dsh-collab/styles'

const CSS = `
.dsh-collab { position: fixed; right: 0; top: 50%; transform: translateY(-50%); z-index: 10000; display: flex; flex-direction: column; align-items: flex-end; }
.dsh-collab__toggle { appearance: none; border: 0; background: transparent; color: inherit; width: 38px; height: 54px; border-radius: 10px 0 0 10px; cursor: pointer; font-size: 18px; display: grid; place-items: center; opacity: .75; }
.dsh-collab__toggle:hover { background: color-mix(in srgb, currentColor 10%, transparent); opacity: 1; }
.dsh-collab__panel { position: fixed; right: 8px; top: 50%; transform: translateY(-50%); width: min(360px, calc(100vw - 16px)); max-height: min(640px, calc(100vh - 16px)); overflow: auto; box-sizing: border-box; padding: 14px; border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 14px; background: var(--background, var(--color-background, #fff)); color: var(--foreground, var(--color-foreground, #171717)); box-shadow: 0 16px 44px rgba(0,0,0,.22); font: 13px/1.5 system-ui, sans-serif; }
@media (prefers-color-scheme: dark) { .dsh-collab__panel { background: var(--background, var(--color-background, #191919)); color: var(--foreground, var(--color-foreground, #f2f2f2)); } }
.dsh-collab__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.dsh-collab__close { appearance: none; border: 0; background: transparent; color: inherit; cursor: pointer; font-size: 18px; line-height: 1; opacity: .65; }
.dsh-collab__setup label, .dsh-collab__room label { display: block; font-size: 12px; font-weight: 600; margin: 10px 0 4px; }
.dsh-collab__setup input, .dsh-collab__room input, .dsh-collab__editor { width: 100%; box-sizing: border-box; border: 1px solid rgba(128,128,128,.35); border-radius: 8px; background: #fff; color: inherit; padding: 7px 9px; font: inherit; }
@media (prefers-color-scheme: dark) { .dsh-collab__setup input, .dsh-collab__room input, .dsh-collab__editor { background: #18181b; } }
.dsh-collab__editor { min-height: 220px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.6; tab-size: 2; }
.dsh-collab__actions { display: flex; gap: 8px; margin-top: 12px; }
.dsh-collab__actions button, .dsh-collab__commitbar button, .dsh-collab__snapshotbar button, .dsh-collab__roomhead button { appearance: none; border: 0; border-radius: 8px; background: #2563eb; color: #fff; font: inherit; font-weight: 600; padding: 7px 12px; cursor: pointer; }
.dsh-collab__actions button.secondary, .dsh-collab__roomhead button.secondary { background: rgba(128,128,128,.16); color: inherit; }
.dsh-collab__actions button:disabled { opacity: .5; cursor: not-allowed; }
.dsh-collab__muted { margin: 8px 0 0; font-size: 11px; opacity: .6; }
.dsh-collab__error { margin: 8px 0; padding: 8px; border-radius: 8px; background: rgba(220,38,38,.12); color: #dc2626; font-size: 12px; }
.dsh-collab__roomhead { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.dsh-collab__roomhead strong { flex: 1; }
.dsh-collab__role-tag { font-size: 11px; padding: 2px 6px; border-radius: 999px; background: rgba(128,128,128,.14); }
.dsh-collab__role-tag.editor { background: rgba(34,197,94,.16); color: #15803d; }
.dsh-collab__users, .dsh-collab__commits, .dsh-collab__events { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 4px; }
.dsh-collab__users li, .dsh-collab__commits li, .dsh-collab__events li { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 8px; background: color-mix(in srgb, currentColor 6%, transparent); font-size: 12px; }
.dsh-collab__dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.dsh-collab__role { margin-left: auto; font-size: 11px; opacity: .6; }
.dsh-collab__commitbar { display: flex; gap: 6px; margin-top: 8px; }
.dsh-collab__commitbar input { flex: 1; }
.dsh-collab__history { margin-top: 10px; }
.dsh-collab__history summary { cursor: pointer; opacity: .75; font-weight: 600; }
.dsh-collab__commits button { border: 0; background: transparent; color: inherit; text-align: left; display: grid; gap: 2px; cursor: pointer; width: 100%; font: inherit; }
.dsh-collab__commits button span { opacity: .55; font-size: 11px; }
.dsh-collab__events li { display: flex; justify-content: space-between; gap: 8px; }
.dsh-collab__snapshotbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; padding: 6px 8px; border-radius: 8px; background: rgba(245,158,11,.14); font-size: 12px; }
.dsh-collab__notice { margin: 8px 0; padding: 8px; border-radius: 8px; background: rgba(37,99,235,.12); color: #2563eb; font-size: 12px; }
.dsh-collab__uninstall { margin-top: 14px; padding-top: 10px; border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
.dsh-collab__uninstall button { appearance: none; border: 0; border-radius: 8px; background: rgba(220,38,38,.14); color: #dc2626; font: inherit; font-weight: 600; padding: 7px 10px; cursor: pointer; }
.dsh-collab__uninstall button:disabled { opacity: .5; cursor: not-allowed; }
`

export function injectStyles(): () => void {
  const existing = document.querySelector<HTMLStyleElement>(`style[data-plugin-css="${STYLE_ID}"]`)
  if (existing !== null) return () => undefined
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-collab'
  tag.dataset.pluginCss = STYLE_ID
  tag.textContent = CSS
  document.head.appendChild(tag)
  return () => { tag.remove() }
}

export function removeStyles(): void {
  document.querySelectorAll<HTMLStyleElement>(`style[data-plugin-css="${STYLE_ID}"]`).forEach((tag) => tag.remove())
}

