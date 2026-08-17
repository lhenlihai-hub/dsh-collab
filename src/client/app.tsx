/**
 * dsh-collab — collaborative room panel.
 *
 * This is the low-barrier UI: enter a server URL (default local relay), a room
 * number and a password. The first person who knows the room creates it; later
 * people join with the same room/password. It includes real-time Yjs editing,
 * basic commit snapshots and a work log.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import * as Y from 'yjs'

interface CollabUser {
  readonly id: string
  readonly name: string
  readonly color: string
  readonly role: 'editor' | 'viewer'
}

interface CommitRecord {
  readonly id: string
  readonly message: string
  readonly author: string
  readonly timestamp: number
  readonly snapshot: string
}

interface WorkEvent {
  readonly id: string
  readonly type: string
  readonly message: string
  readonly author?: string
  readonly timestamp: number
}

interface ConfigResponse {
  readonly ok: boolean
  readonly value?: {
    readonly port: number
    readonly lanUrls: readonly string[]
    readonly rooms: readonly { readonly id: string; readonly online: number }[]
  }
  readonly error?: { readonly code?: string; readonly message?: string }
}

const ADJECTIVES = ['敏捷', '机智', '冷静', '好奇', '热心', '低调', '闪亮', '神秘', '快乐', '专注']
const ANIMALS = ['熊猫', '狐狸', '海豚', '猫头鹰', '兔子', '鲸鱼', '松鼠', '老虎', '企鹅', '柯基']
const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899']

const AUTO_SERVER = 'auto'
const PUBLIC_RELAY_URL = 'wss://relay.dsh-collab.dev/relay'
const UNINSTALL_CONFIRMATION = 'remove dsh-collab'

function randomName(): string {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)] ?? '神秘'
  const b = ANIMALS[Math.floor(Math.random() * ANIMALS.length)] ?? '熊猫'
  return `${a}的${b}-${Math.floor(1000 + Math.random() * 9000)}`
}

function randomColor(): string {
  return COLORS[Math.floor(Math.random() * COLORS.length)] ?? '#3b82f6'
}

function base64ToUint8(value: string): Uint8Array {
  const bin = atob(value)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
  return bytes
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

function diffPositions(before: string, after: string): { start: number; beforeEnd: number; afterEnd: number } {
  let start = 0
  const common = Math.min(before.length, after.length)
  while (start < common && before[start] === after[start]) start += 1
  let beforeEnd = before.length
  let afterEnd = after.length
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd -= 1
    afterEnd -= 1
  }
  return { start, beforeEnd, afterEnd }
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}

export function App() {
  const [serverUrl, setServerUrl] = useState(AUTO_SERVER)
  const [localRelayUrl, setLocalRelayUrl] = useState('ws://localhost:47823/relay')
  const [room, setRoom] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState(() => localStorage.getItem('dsh-collab:name') ?? randomName())
  const [color, setColor] = useState(() => localStorage.getItem('dsh-collab:color') ?? randomColor())
  const [phase, setPhase] = useState<'setup' | 'connecting' | 'joined'>('setup')
  const [role, setRole] = useState<'editor' | 'viewer'>('viewer')
  const [users, setUsers] = useState<CollabUser[]>([])
  const [commits, setCommits] = useState<CommitRecord[]>([])
  const [events, setEvents] = useState<WorkEvent[]>([])
  const [code, setCode] = useState('')
  const [commitMessage, setCommitMessage] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [viewSnapshot, setViewSnapshot] = useState<string | null>(null)
  const [uninstalling, setUninstalling] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const wsRef = useRef<WebSocket | null>(null)
  const docRef = useRef<Y.Doc | null>(null)
  const ytextRef = useRef<Y.Text | null>(null)
  const joinedRef = useRef(false)
  const manualLeaveRef = useRef(false)

  useEffect(() => {
    localStorage.setItem('dsh-collab:name', name)
  }, [name])

  useEffect(() => {
    localStorage.setItem('dsh-collab:color', color)
  }, [color])

  useEffect(() => {
    let cancelled = false
    fetch('/collab/config')
      .then((res) => res.json() as Promise<ConfigResponse>)
      .then((body) => {
        if (cancelled === true) return
        if (body.ok === true && body.value !== undefined) {
          const url = body.value.lanUrls[0] ?? `ws://localhost:${body.value.port}/relay`
          setLocalRelayUrl(url)
        }
      })
      .catch(() => {
        // Keep the default local URL when the host half is unavailable.
      })
    return () => {
      cancelled = true
    }
  }, [])

  const sendUpdate = useCallback(() => {
    const ws = wsRef.current
    const doc = docRef.current
    if (ws === null) return
    if (doc === null) return
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'update', update: uint8ToBase64(Y.encodeStateAsUpdate(doc)) }))
    }
  }, [])

  const setupDoc = useCallback((updateBase64?: string) => {
    const doc = new Y.Doc()
    const ytext = doc.getText('code')
    ytext.observe(() => {
      setCode(ytext.toString())
    })
    if (typeof updateBase64 === 'string' && updateBase64.length > 0) {
      Y.applyUpdate(doc, base64ToUint8(updateBase64))
    }
    docRef.current = doc
    ytextRef.current = ytext
    setCode(ytext.toString())
  }, [])

  const resolveUrls = useCallback((value: string): string[] => {
    const trimmed = value.trim()
    if (trimmed.length === 0 || trimmed === AUTO_SERVER) {
      const urls: string[] = []
      if (PUBLIC_RELAY_URL.length > 0) urls.push(PUBLIC_RELAY_URL)
      if (localRelayUrl.trim().length > 0) urls.push(localRelayUrl.trim())
      return urls
    }
    return [trimmed]
  }, [localRelayUrl])

  const connectUrl = useCallback((url: string, create: boolean): Promise<'joined' | 'fatal' | 'unavailable'> => {
    return new Promise((resolve) => {
      const ws = new WebSocket(url)
      wsRef.current = ws
      let settled = false
      const finish = (result: 'joined' | 'fatal' | 'unavailable') => {
        if (settled) return
        settled = true
        resolve(result)
      }

      ws.onopen = () => {
        ws.send(JSON.stringify({
          type: 'join',
          room: room.trim(),
          password: password.trim(),
          name: name.trim() || randomName(),
          color,
          create,
        }))
      }

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>
        try {
          msg = JSON.parse(event.data as string) as Record<string, unknown>
        } catch {
          return
        }

        if (msg.type === 'welcome') {
          joinedRef.current = true
          setPhase('joined')
          setRole(msg.role as 'editor' | 'viewer')
          setUsers((msg.users as CollabUser[]) ?? [])
          setCommits((msg.commits as CommitRecord[]) ?? [])
          setEvents((msg.events as WorkEvent[]) ?? [])
          setupDoc(typeof msg.update === 'string' ? msg.update : undefined)
          if (msg.role === 'editor') sendUpdate()
          finish('joined')
          return
        }

        if (msg.type === 'update') {
          const doc = docRef.current
          if (doc !== null && typeof msg.update === 'string') {
            Y.applyUpdate(doc, base64ToUint8(msg.update))
          }
          return
        }

        if (msg.type === 'presence') {
          setUsers((msg.users as CollabUser[]) ?? [])
          return
        }

        if (msg.type === 'commit') {
          const commit = msg.commit as CommitRecord
          if (commit !== undefined) setCommits((prev) => [...prev, commit])
          return
        }

        if (msg.type === 'event') {
          const event = msg.event as WorkEvent
          if (event !== undefined) setEvents((prev) => [...prev, event])
          return
        }

        if (msg.type === 'error') {
          setError((msg.message as string) ?? '出错了')
          if (msg.fatal === true) {
            ws.close()
            setPhase('setup')
            finish('fatal')
          }
        }
      }

      ws.onclose = () => {
        if (settled === false) finish('unavailable')
        if (manualLeaveRef.current === true) {
          joinedRef.current = false
          return
        }
        if (joinedRef.current === true) {
          setError('连接已断开')
          setPhase('setup')
          joinedRef.current = false
        }
      }

      ws.onerror = () => {
        if (settled === false) finish('unavailable')
      }
    })
  }, [room, password, name, color, sendUpdate, setupDoc])

  const join = useCallback(async (create: boolean) => {
    if (room.trim().length === 0) {
      setError('请输入房间号')
      return
    }
    const urls = resolveUrls(serverUrl)
    if (urls.length === 0) {
      setError('没有可用服务器地址')
      return
    }
    manualLeaveRef.current = false
    setError(null)
    setPhase('connecting')

    let result: 'joined' | 'fatal' | 'unavailable' = 'unavailable'
    for (const url of urls) {
      result = await connectUrl(url, create)
      if (result !== 'unavailable') break
    }
    if (result === 'unavailable') {
      setError('无法连接服务器，已尝试公共中继和本机地址')
      setPhase('setup')
    }
  }, [serverUrl, room, resolveUrls, connectUrl])

  const leave = useCallback(() => {
    manualLeaveRef.current = true
    joinedRef.current = false
    wsRef.current?.close()
    wsRef.current = null
    docRef.current = null
    ytextRef.current = null
    setPhase('setup')
    setCode('')
    setUsers([])
    setCommits([])
    setEvents([])
    setError(null)
  }, [])

  const handleCodeChange = useCallback((next: string) => {
    setCode(next)
    const doc = docRef.current
    const ytext = ytextRef.current
    if (doc === null || ytext === null || role !== 'editor' || joinedRef.current !== true) return
    const before = ytext.toString()
    if (before === next) return
    const d = diffPositions(before, next)
    doc.transact(() => {
      if (d.beforeEnd - d.start > 0) ytext.delete(d.start, d.beforeEnd - d.start)
      if (d.afterEnd - d.start > 0) ytext.insert(d.start, next.slice(d.start, d.afterEnd))
    })
    sendUpdate()
  }, [role, sendUpdate])

  const handleCommit = useCallback(() => {
    const ws = wsRef.current
    if (ws === null || role !== 'editor' || joinedRef.current !== true) return
    ws.send(JSON.stringify({ type: 'commit', message: commitMessage }))
    setCommitMessage('')
  }, [commitMessage, role])

  const handleUninstall = useCallback(async () => {
    if (window.confirm('确定要卸载 dsh-collab 吗？卸载后需要重启 dsh。') === false) return
    setUninstalling(true)
    setNotice(null)
    try {
      const res = await fetch('/collab/uninstall', {
        method: 'POST',
        headers: { 'x-collab-confirmation': UNINSTALL_CONFIRMATION },
      })
      const body = (await res.json()) as { ok: boolean; value?: { profile?: string }; error?: { message?: string } }
      if (body.ok !== true) throw new Error(body.error?.message ?? '卸载失败')
      setNotice(`已卸载，请重启 dsh（profile: ${body.value?.profile ?? 'web'}）`)
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e))
    } finally {
      setUninstalling(false)
    }
  }, [])

  const canEdit = phase === 'joined' && role === 'editor'

  return (
    <div className="dsh-collab">
      <button
        type="button"
        className="dsh-collab__toggle"
        onClick={() => {
          const panel = document.querySelector<HTMLElement>('.dsh-collab__panel')
          if (panel !== null) panel.hidden = panel.hidden === false
        }}
        title="多人协作"
      >
        👥
      </button>

      <aside className="dsh-collab__panel" hidden>
        <div className="dsh-collab__head">
          <strong>多人协作</strong>
          <button
            type="button"
            className="dsh-collab__close"
            onClick={() => {
              const panel = document.querySelector<HTMLElement>('.dsh-collab__panel')
              if (panel !== null) panel.hidden = true
            }}
            aria-label="关闭"
          >
            ×
          </button>
        </div>

        {error !== null && <p className="dsh-collab__error">{error}</p>}

        {(phase === 'setup' || phase === 'connecting') && (
          <div className="dsh-collab__setup">
            <label>服务器地址</label>
            <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="auto = 公共中继 + 本机回退" />

            <label>房间号</label>
            <input value={room} onChange={(e) => setRoom(e.target.value)} placeholder="例如 1024" />

            <label>信任密码</label>
            <input value={password} type="password" onChange={(e) => setPassword(e.target.value)} placeholder="不填则只读" />

            <label>你的名称</label>
            <input value={name} onChange={(e) => setName(e.target.value)} />

            <div className="dsh-collab__actions">
              <button type="button" onClick={() => join(false)} disabled={phase === 'connecting'}>
                {phase === 'connecting' ? '连接中…' : '加入房间'}
              </button>
              <button type="button" className="secondary" onClick={() => join(true)} disabled={phase === 'connecting'}>
                创建房间
              </button>
            </div>
            <p className="dsh-collab__muted">创建房间后，把房间号和密码发给同伴；不填密码只能只读。</p>
          </div>
        )}

        {phase === 'joined' && (
          <div className="dsh-collab__room">
            <div className="dsh-collab__roomhead">
              <strong>房间 {room}</strong>
              <span className={role === 'editor' ? 'dsh-collab__role-tag editor' : 'dsh-collab__role-tag'}>{role === 'editor' ? '可编辑' : '只读'}</span>
              <button type="button" className="secondary" onClick={leave}>离开</button>
            </div>

            <label>在线成员（{users.length}）</label>
            <ul className="dsh-collab__users">
              {users.map((user) => (
                <li key={user.id}>
                  <span className="dsh-collab__dot" style={{ background: user.color }} />
                  <span>{user.name}</span>
                  <span className="dsh-collab__role">{user.role === 'editor' ? '可编辑' : '只读'}</span>
                </li>
              ))}
            </ul>

            <label>共享代码</label>
            <textarea
              className="dsh-collab__editor"
              value={viewSnapshot ?? code}
              onChange={(e) => {
                if (viewSnapshot !== null) return
                handleCodeChange(e.target.value)
              }}
              readOnly={canEdit === false || viewSnapshot !== null}
              spellCheck={false}
            />

            {viewSnapshot !== null && (
              <div className="dsh-collab__snapshotbar">
                正在查看历史快照
                <button type="button" onClick={() => setViewSnapshot(null)}>返回编辑</button>
              </div>
            )}

            {canEdit && (
              <div className="dsh-collab__commitbar">
                <input
                  value={commitMessage}
                  onChange={(e) => setCommitMessage(e.target.value)}
                  placeholder="提交说明，例如：完成登录模块"
                />
                <button type="button" onClick={handleCommit}>提交</button>
              </div>
            )}

            <details className="dsh-collab__history">
              <summary>提交历史（{commits.length}）</summary>
              <ul className="dsh-collab__commits">
                {commits.map((commit) => (
                  <li key={commit.id}>
                    <button type="button" onClick={() => setViewSnapshot(commit.snapshot)}>
                      <strong>{commit.message}</strong>
                      <span>{commit.author} · {formatTime(commit.timestamp)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>

            <details className="dsh-collab__history">
              <summary>工作记录（{events.length}）</summary>
              <ul className="dsh-collab__events">
                {events.map((event) => (
                  <li key={event.id}>
                    <span>{event.message}</span>
                    <span className="dsh-collab__muted">{formatTime(event.timestamp)}</span>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}

        {notice !== null && <p className="dsh-collab__notice">{notice}</p>}

        <div className="dsh-collab__uninstall">
          <button type="button" onClick={() => void handleUninstall()} disabled={uninstalling}>
            {uninstalling ? '卸载中…' : '一键卸载插件'}
          </button>
        </div>
      </aside>
    </div>
  )
}
