/**
 * dsh-collab — minimal room server.
 *
 * This is a very small WebSocket relay/room server:
 * - clients connect with a room number + password;
 * - the first editor creates the room;
 * - Yjs updates are forwarded inside the room;
 * - basic commit snapshots and work records are kept in memory.
 *
 * It can run embedded in the dsh host (LAN mode) or as a standalone public
 * relay (see server/relay-server.ts) to escape the LAN.
 */

import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { networkInterfaces } from 'node:os'
import { WebSocket, WebSocketServer } from 'ws'
import * as Y from 'yjs'

export interface CollabUser {
  readonly id: string
  readonly name: string
  readonly color: string
  readonly role: 'editor' | 'viewer'
}

export interface CommitRecord {
  readonly id: string
  readonly message: string
  readonly author: string
  readonly timestamp: number
  readonly snapshot: string
}

export interface WorkEvent {
  readonly id: string
  readonly type: 'room-created' | 'join' | 'leave' | 'commit'
  readonly message: string
  readonly author?: string
  readonly timestamp: number
}

interface ConnectedUser {
  readonly id: string
  name: string
  color: string
  readonly role: 'editor' | 'viewer'
  readonly ws: WebSocket
}

interface RoomState {
  readonly id: string
  password: string
  readonly doc: Y.Doc
  readonly code: Y.Text
  readonly users: Map<string, ConnectedUser>
  readonly commits: CommitRecord[]
  readonly events: WorkEvent[]
}

export interface CollabSnapshot {
  readonly port: number
  readonly lanUrls: readonly string[]
  readonly rooms: readonly { readonly id: string; readonly online: number }[]
}

const DEFAULT_PORT = Number(process.env.DSH_COLLAB_PORT ?? 47823)
const DEFAULT_PATH = '/relay'

const COLORS = [
  '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899',
] as const

const ADJECTIVES = ['敏捷', '机智', '冷静', '好奇', '热心', '低调', '闪亮', '神秘', '快乐', '专注'] as const
const ANIMALS = ['熊猫', '狐狸', '海豚', '猫头鹰', '兔子', '鲸鱼', '松鼠', '老虎', '企鹅', '柯基'] as const

function randomName(): string {
  const adjective = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)] ?? '神秘'
  const animal = ANIMALS[Math.floor(Math.random() * ANIMALS.length)] ?? '熊猫'
  const serial = Math.floor(1000 + Math.random() * 9000)
  return `${adjective}的${animal}-${serial}`
}

function randomColor(): string {
  return COLORS[Math.floor(Math.random() * COLORS.length)] ?? '#3b82f6'
}

function randomId(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString('hex')}`
}

function sanitizeName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().slice(0, 32)
  return text.length === 0 ? null : text
}

function sanitizeColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return /^#[0-9a-fA-F]{6}$/u.test(value) ? value : null
}

function sanitizeRoom(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().slice(0, 64)
  return text.length === 0 ? null : text
}

function lanAddresses(): string[] {
  const result: string[] = []
  for (const infos of Object.values(networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv4' && info.internal !== true) result.push(info.address)
    }
  }
  return result
}

function encodeUpdate(update: Uint8Array): string {
  return Buffer.from(update).toString('base64')
}

function decodeUpdate(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || value.length === 0) return null
  try {
    return new Uint8Array(Buffer.from(value, 'base64'))
  } catch {
    return null
  }
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload))
}

function publicUsers(room: RoomState): CollabUser[] {
  return [...room.users.values()].map(({ id, name, color, role }) => ({ id, name, color, role }))
}

function addEvent(room: RoomState, type: WorkEvent['type'], message: string, author?: string): WorkEvent {
  const event: WorkEvent = {
    id: randomId('evt'),
    type,
    message,
    author,
    timestamp: Date.now(),
  }
  room.events.push(event)
  return event
}

export class CollabServer {
  port: number
  readonly path: string
  readonly wss: WebSocketServer
  readonly ready: Promise<void>
  readonly rooms = new Map<string, RoomState>()
  private nextClientId = 1

  constructor(port = DEFAULT_PORT, path = DEFAULT_PATH) {
    this.port = port
    this.path = path
    this.wss = new WebSocketServer({ port, host: '0.0.0.0', path })
    this.ready = new Promise<void>((resolve, reject) => {
      this.wss.once('listening', () => {
        const address = this.wss.address()
        if (typeof address === 'object' && address !== null) {
          this.port = (address as AddressInfo).port
        }
        resolve()
      })
      this.wss.once('error', (error: Error) => {
        reject(error)
      })
    })
    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req))
    this.wss.on('error', (error: Error) => {
      console.error('[dsh-collab] WebSocket server error:', error.message)
    })
  }

  snapshot(): CollabSnapshot {
    return Object.freeze({
      port: this.port,
      lanUrls: lanAddresses().map((ip) => `ws://${ip}:${this.port}${this.path}`),
      rooms: [...this.rooms.entries()].map(([id, room]) => ({ id, online: room.users.size })),
    })
  }

  dispose(): void {
    for (const room of this.rooms.values()) {
      for (const user of room.users.values()) {
        try {
          user.ws.close()
        } catch {
          // already closed
        }
      }
    }
    this.rooms.clear()
    this.wss.close()
  }

  private handleConnection(ws: WebSocket, _req: unknown): void {
    let room: RoomState | undefined
    let user: ConnectedUser | undefined

    ws.on('message', (data) => {
      let message: Record<string, unknown>
      try {
        const parsed: unknown = JSON.parse(data.toString())
        if (typeof parsed !== 'object' || parsed === null) return
        message = parsed as Record<string, unknown>
      } catch {
        return
      }

      if (message.type === 'join') {
        if (room !== undefined) return
        const roomId = sanitizeRoom(message.room)
        const password = typeof message.password === 'string' ? message.password : ''
        const wantCreate = message.create === true

        if (roomId === null) {
          sendJson(ws, { type: 'error', fatal: true, code: 'ROOM_REQUIRED', message: '请输入房间号' })
          ws.close()
          return
        }

        const existing = this.rooms.get(roomId)
        if (existing === undefined) {
          if (wantCreate !== true && password.length === 0) {
            sendJson(ws, { type: 'error', fatal: true, code: 'ROOM_NOT_FOUND', message: '房间不存在，请检查房间号，或创建新房间' })
            ws.close()
            return
          }
          room = this.createRoom(roomId, password.length > 0 ? password : randomPassword())
        } else {
          room = existing
          if (password.length > 0 && password !== room.password) {
            sendJson(ws, { type: 'error', fatal: true, code: 'BAD_PASSWORD', message: '信任密码不正确' })
            ws.close()
            return
          }
        }

        const role = password.length > 0 ? 'editor' as const : 'viewer' as const
        const id = `c${this.nextClientId++}`
        user = {
          id,
          name: sanitizeName(message.name) ?? randomName(),
          color: sanitizeColor(message.color) ?? randomColor(),
          role,
          ws,
        }
        room.users.set(id, user)

        sendJson(ws, {
          type: 'welcome',
          clientId: id,
          role,
          users: publicUsers(room),
          update: encodeUpdate(Y.encodeStateAsUpdate(room.doc)),
          commits: room.commits,
          events: room.events,
        })

        const event = addEvent(room, 'join', `${user.name} 加入了房间`, user.name)
        this.broadcast(room, { type: 'event', event })
        this.broadcastPresence(room)
        return
      }

      if (room === undefined || user === undefined) return

      if (message.type === 'update') {
        if (user.role !== 'editor') return
        const update = decodeUpdate(message.update)
        if (update === null) return
        Y.applyUpdate(room.doc, update)
        const encoded = encodeUpdate(update)
        for (const peer of room.users.values()) {
          if (peer.id !== user.id) sendJson(peer.ws, { type: 'update', update: encoded })
        }
        return
      }

      if (message.type === 'commit') {
        if (user.role !== 'editor') return
        const text = typeof message.message === 'string' ? message.message.trim().slice(0, 200) : ''
        const commit: CommitRecord = {
          id: randomId('commit'),
          message: text.length > 0 ? text : '无提交信息',
          author: user.name,
          timestamp: Date.now(),
          snapshot: room.code.toString(),
        }
        room.commits.push(commit)
        const event = addEvent(room, 'commit', `${user.name} 提交了 ${commit.message}`, user.name)
        this.broadcast(room, { type: 'commit', commit })
        this.broadcast(room, { type: 'event', event })
        return
      }

      if (message.type === 'awareness') {
        const nextName = sanitizeName(message.name)
        const nextColor = sanitizeColor(message.color)
        if (nextName !== null) user.name = nextName
        if (nextColor !== null) user.color = nextColor
        this.broadcastPresence(room)
      }
    })

    ws.on('close', () => {
      if (room !== undefined && user !== undefined) {
        room.users.delete(user.id)
        const event = addEvent(room, 'leave', `${user.name} 离开了房间`, user.name)
        this.broadcast(room, { type: 'event', event })
        this.broadcastPresence(room)
      }
    })

    ws.on('error', () => {
      try {
        ws.close()
      } catch {
        // already closed
      }
    })
  }

  private createRoom(id: string, password: string): RoomState {
    const doc = new Y.Doc()
    const code = doc.getText('code')
    if (code.length === 0) {
      code.insert(0, '# 多人协作项目\n# 在右侧编辑代码，所有已连接的人会实时同步。\n')
    }
    const room: RoomState = {
      id,
      password,
      doc,
      code,
      users: new Map(),
      commits: [],
      events: [],
    }
    this.rooms.set(id, room)
    addEvent(room, 'room-created', `房间 ${id} 已创建`)
    return room
  }

  private broadcast(room: RoomState, payload: Record<string, unknown>): void {
    for (const user of room.users.values()) {
      sendJson(user.ws, payload)
    }
  }

  private broadcastPresence(room: RoomState): void {
    this.broadcast(room, { type: 'presence', users: publicUsers(room) })
  }
}

function randomPassword(): string {
  return Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 6)
}
