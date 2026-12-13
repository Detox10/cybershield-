import type { DurableObjectState } from './worker-env';

export const DEFAULT_ROOM_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_WS_MESSAGE_BYTES = 16384; // 16 KB strict cap
export const MAX_FAILED_JOIN_ATTEMPTS = 3;
export const ROOM_WS_WINDOW_MS = 10 * 1000;
export const ROOM_WS_MAX_MSGS_PER_WINDOW = 60;

const ALLOWED_MESSAGE_TYPES = new Set([
  'join',
  'offer',
  'answer',
  'ice',
  'resume',
  'bye',
  'auth_fail',
]);

interface StoredRoomState {
  roomId: string;
  hostCap: string;
  createdAt: number;
  expiresAt: number;
  burned: boolean;
  failedJoinAttempts: number;
  hostJoined: boolean;
  hostMemberToken: string | null;
  hostResumeToken: string | null;
  helperMemberToken: string | null;
  helperResumeToken: string | null;
  msgWindowStart: number;
  msgCount: number;
}

interface SocketAttachment {
  role: 'host' | 'helper' | 'pending';
  memberToken?: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function randomTokenBase64Url(byteLen = 32): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function constantTimeEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = textEncoder.encode(a);
  const bufB = textEncoder.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diff === 0;
}

export async function hashRoomIdForLog(roomId: string): Promise<string> {
  if (!roomId) return 'none';
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(roomId));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return hex.slice(0, 12);
}

export function logRelayEvent(fields: {
  level?: 'info' | 'warn' | 'error';
  event: string;
  roomIdHash?: string;
  role?: string | null;
  status?: number | null;
  code?: number | string | null;
  bytes?: number | null;
}): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level: fields.level || 'info',
    event: fields.event,
    roomIdHash: fields.roomIdHash ?? 'none',
    role: fields.role ?? null,
    status: fields.status ?? null,
    code: fields.code ?? null,
    bytes: fields.bytes ?? null,
  });
  console.log(line);
}

function sanitizeDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Remote Helper';
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 64);
  return cleaned || 'Remote Helper';
}

export class SupportRoom {
  private state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  private async _loadRoom(): Promise<StoredRoomState | null> {
    return (await this.state.storage.get<StoredRoomState>('roomState')) || null;
  }

  private async _saveRoom(room: StoredRoomState): Promise<void> {
    await this.state.storage.put('roomState', room);
  }

  private _getSocketsByRole(role: 'host' | 'helper'): WebSocket[] {
    const all = this.state.getWebSockets();
    return all.filter((ws) => {
      const att = (ws.deserializeAttachment?.() || {}) as Partial<SocketAttachment>;
      return att.role === role;
    });
  }

  private _safeClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.serializeAttachment?.({ role: 'closed' } as unknown as SocketAttachment);
      ws.close(code, reason);
    } catch (_) {}
  }

  private _safeSend(ws: WebSocket, obj: unknown): void {
    try {
      ws.send(JSON.stringify(obj));
    } catch (_) {}
  }

  private _burnAllSockets(roomIdHash: string, notifyHost = true): void {
    for (const ws of this.state.getWebSockets()) {
      const att = (ws.deserializeAttachment?.() || {}) as Partial<SocketAttachment>;
      if (notifyHost && att.role === 'host') {
        this._safeSend(ws, { type: 'room_burned', reason: 'MAX_FAILED_JOINS' });
      }
      this._safeClose(ws, 4403, 'ROOM_BURNED');
    }
    logRelayEvent({
      level: 'warn',
      event: 'room_burned',
      roomIdHash,
      code: 4403,
    });
  }

  async alarm(): Promise<void> {
    const room = await this._loadRoom();
    if (!room) return;
    const roomIdHash = await hashRoomIdForLog(room.roomId);
    for (const ws of this.state.getWebSockets()) {
      this._safeClose(ws, 4410, 'ROOM_EXPIRED');
    }
    await this.state.storage.deleteAll();
    logRelayEvent({ event: 'room_expired_alarm', roomIdHash, code: 4410 });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/init') {
      const body = (await request.json()) as {
        roomId: string;
        hostCap: string;
        ttlMs?: number;
      };
      const now = Date.now();
      const ttlMs = Math.max(1000, Number(body.ttlMs) || DEFAULT_ROOM_TTL_MS);
      const room: StoredRoomState = {
        roomId: body.roomId,
        hostCap: body.hostCap,
        createdAt: now,
        expiresAt: now + ttlMs,
        burned: false,
        failedJoinAttempts: 0,
        hostJoined: false,
        hostMemberToken: null,
        hostResumeToken: null,
        helperMemberToken: null,
        helperResumeToken: null,
        msgWindowStart: now,
        msgCount: 0,
      };
      await this._saveRoom(room);
      await this.state.storage.setAlarm(room.expiresAt);

      const roomIdHash = await hashRoomIdForLog(room.roomId);
      logRelayEvent({ event: 'room_created', roomIdHash, status: 201 });
      return Response.json({
        ok: true,
        roomId: room.roomId,
        expiresAt: new Date(room.expiresAt).toISOString(),
        ttlSeconds: Math.floor(ttlMs / 1000),
      });
    }

    const room = await this._loadRoom();
    const roomIdHash = await hashRoomIdForLog(room?.roomId || '');

    if (request.method === 'POST' && url.pathname === '/verify-member') {
      const body = (await request.json().catch(() => ({}))) as { memberToken?: string };
      const token = typeof body.memberToken === 'string' ? body.memberToken : '';

      if (!room) {
        return Response.json({ ok: false, status: 403, error: 'TURN_MEMBERSHIP_REQUIRED' }, { status: 403 });
      }
      if (room.burned) {
        return Response.json({ ok: false, status: 410, error: 'ROOM_BURNED' }, { status: 410 });
      }
      if (Date.now() > room.expiresAt) {
        return Response.json({ ok: false, status: 410, error: 'ROOM_EXPIRED' }, { status: 410 });
      }

      const validMember =
        constantTimeEqual(token, room.hostCap) ||
        (room.hostMemberToken !== null && constantTimeEqual(token, room.hostMemberToken)) ||
        (room.helperMemberToken !== null && constantTimeEqual(token, room.helperMemberToken));

      if (!validMember) {
        logRelayEvent({ level: 'warn', event: 'turn_denied', roomIdHash, status: 403 });
        return Response.json({ ok: false, status: 403, error: 'TURN_MEMBERSHIP_REQUIRED' }, { status: 403 });
      }

      const remainingSeconds = Math.max(1, Math.floor((room.expiresAt - Date.now()) / 1000));
      return Response.json({ ok: true, remainingSeconds });
    }

    if (request.method === 'GET' && url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return Response.json({ ok: false, error: 'Expected WebSocket upgrade' }, { status: 426 });
      }
      if (!room) {
        return Response.json({ ok: false, error: 'ROOM_NOT_FOUND' }, { status: 404 });
      }
      if (room.burned) {
        return Response.json({ ok: false, error: 'ROOM_BURNED' }, { status: 410 });
      }
      if (Date.now() > room.expiresAt) {
        return Response.json({ ok: false, error: 'ROOM_EXPIRED' }, { status: 410 });
      }

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.state.acceptWebSocket(server);
      server.serializeAttachment?.({ role: 'pending' } satisfies SocketAttachment);

      logRelayEvent({ event: 'ws_connected', roomIdHash, status: 101 });
      return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket });
    }

    return Response.json({ ok: false, error: 'Not Found' }, { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const byteLength = typeof message === 'string' ? textEncoder.encode(message).byteLength : message.byteLength;
    const room = await this._loadRoom();
    const roomIdHash = await hashRoomIdForLog(room?.roomId || '');

    if (byteLength > MAX_WS_MESSAGE_BYTES) {
      logRelayEvent({ level: 'warn', event: 'ws_payload_too_large', roomIdHash, code: 4413, bytes: byteLength });
      this._safeSend(ws, { type: 'error', code: 'PAYLOAD_TOO_LARGE' });
      this._safeClose(ws, 4413, 'PAYLOAD_TOO_LARGE');
      return;
    }

    if (!room) {
      this._safeClose(ws, 4404, 'ROOM_NOT_FOUND');
      return;
    }
    if (room.burned) {
      this._safeClose(ws, 4403, 'ROOM_BURNED');
      return;
    }
    const now = Date.now();
    if (now > room.expiresAt) {
      this._safeClose(ws, 4410, 'ROOM_EXPIRED');
      return;
    }

    // Per-room WebSocket rate limit
    if (now - room.msgWindowStart > ROOM_WS_WINDOW_MS) {
      room.msgWindowStart = now;
      room.msgCount = 0;
    }
    room.msgCount += 1;
    if (room.msgCount > ROOM_WS_MAX_MSGS_PER_WINDOW) {
      await this._saveRoom(room);
      logRelayEvent({ level: 'warn', event: 'ws_room_rate_limited', roomIdHash, code: 4429, bytes: byteLength });
      this._safeSend(ws, { type: 'error', code: 'RATE_LIMITED' });
      this._safeClose(ws, 4429, 'RATE_LIMITED');
      return;
    }

    let frame: Record<string, unknown>;
    try {
      const text = typeof message === 'string' ? message : textDecoder.decode(new Uint8Array(message));
      frame = JSON.parse(text) as Record<string, unknown>;
      if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
        throw new Error('Invalid frame object');
      }
    } catch (_) {
      await this._saveRoom(room);
      this._safeSend(ws, { type: 'error', code: 'INVALID_JSON' });
      this._safeClose(ws, 4400, 'INVALID_JSON');
      return;
    }

    const msgType = typeof frame.type === 'string' ? frame.type : '';
    if (!ALLOWED_MESSAGE_TYPES.has(msgType)) {
      await this._saveRoom(room);
      this._safeSend(ws, { type: 'error', code: 'UNKNOWN_MESSAGE_TYPE' });
      this._safeClose(ws, 4400, 'UNKNOWN_MESSAGE_TYPE');
      return;
    }

    const attachment = (ws.deserializeAttachment?.() || { role: 'pending' }) as SocketAttachment;

    // First message MUST be join or resume
    if (attachment.role === 'pending') {
      if (msgType === 'join') {
        const reqRole = frame.role === 'host' ? 'host' : frame.role === 'helper' ? 'helper' : null;
        if (!reqRole) {
          await this._saveRoom(room);
          this._safeClose(ws, 4400, 'INVALID_ROLE');
          return;
        }

        if (reqRole === 'host') {
          if (!constantTimeEqual(frame.hostCap, room.hostCap)) {
            room.failedJoinAttempts += 1;
            if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
              room.burned = true;
              await this._saveRoom(room);
              this._safeSend(ws, { type: 'error', code: 'ROOM_BURNED' });
              this._burnAllSockets(roomIdHash, true);
              return;
            }
            await this._saveRoom(room);
            logRelayEvent({ level: 'warn', event: 'host_cap_rejected', roomIdHash, role: 'host', code: 4401 });
            this._safeSend(ws, { type: 'error', code: 'INVALID_HOST_CAP' });
            this._safeClose(ws, 4401, 'INVALID_HOST_CAP');
            return;
          }

          for (const existing of this._getSocketsByRole('host')) {
            if (existing !== ws) this._safeClose(existing, 4409, 'REPLACED_BY_HOST');
          }
          room.hostJoined = true;
          room.hostMemberToken = room.hostMemberToken || randomTokenBase64Url(32);
          room.hostResumeToken = room.hostResumeToken || randomTokenBase64Url(32);
          await this._saveRoom(room);

          ws.serializeAttachment?.({ role: 'host', memberToken: room.hostMemberToken } satisfies SocketAttachment);
          this._safeSend(ws, {
            type: 'joined',
            role: 'host',
            roomId: room.roomId,
            memberToken: room.hostMemberToken,
            resumeToken: room.hostResumeToken,
            expiresAt: new Date(room.expiresAt).toISOString(),
          });
          logRelayEvent({ event: 'peer_joined', roomIdHash, role: 'host' });
          return;
        }

        // Helper join
        const activeHosts = this._getSocketsByRole('host');
        if (!room.hostJoined || activeHosts.length === 0) {
          room.failedJoinAttempts += 1;
          if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
            room.burned = true;
            await this._saveRoom(room);
            this._burnAllSockets(roomIdHash, true);
            return;
          }
          await this._saveRoom(room);
          this._safeSend(ws, { type: 'error', code: 'HOST_NOT_CONNECTED' });
          this._safeClose(ws, 4404, 'HOST_NOT_CONNECTED');
          return;
        }

        const activeHelpers = this._getSocketsByRole('helper');
        if (activeHelpers.length >= 1) {
          room.failedJoinAttempts += 1;
          if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
            room.burned = true;
            await this._saveRoom(room);
            this._safeSend(ws, { type: 'error', code: 'ROOM_BURNED' });
            this._burnAllSockets(roomIdHash, true);
            return;
          }
          await this._saveRoom(room);
          logRelayEvent({ level: 'warn', event: 'room_full_rejected', roomIdHash, role: 'helper', code: 4409 });
          this._safeSend(ws, { type: 'error', code: 'ROOM_FULL' });
          this._safeClose(ws, 4409, 'ROOM_FULL');
          return;
        }

        room.helperMemberToken = randomTokenBase64Url(32);
        room.helperResumeToken = randomTokenBase64Url(32);
        await this._saveRoom(room);

        ws.serializeAttachment?.({ role: 'helper', memberToken: room.helperMemberToken } satisfies SocketAttachment);
        this._safeSend(ws, {
          type: 'joined',
          role: 'helper',
          roomId: room.roomId,
          memberToken: room.helperMemberToken,
          resumeToken: room.helperResumeToken,
          expiresAt: new Date(room.expiresAt).toISOString(),
        });

        const safeName = sanitizeDisplayName(frame.displayName);
        for (const hWs of activeHosts) {
          this._safeSend(hWs, {
            type: 'peer_joined',
            role: 'helper',
            displayName: safeName,
          });
        }
        logRelayEvent({ event: 'peer_joined', roomIdHash, role: 'helper' });
        return;
      }

      if (msgType === 'resume') {
        const reqRole = frame.role === 'host' ? 'host' : frame.role === 'helper' ? 'helper' : null;
        if (!reqRole) {
          await this._saveRoom(room);
          this._safeClose(ws, 4400, 'INVALID_ROLE');
          return;
        }
        const expectedResume = reqRole === 'host' ? room.hostResumeToken : room.helperResumeToken;
        if (!expectedResume || !constantTimeEqual(frame.resumeToken, expectedResume)) {
          room.failedJoinAttempts += 1;
          if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
            room.burned = true;
            await this._saveRoom(room);
            this._safeSend(ws, { type: 'error', code: 'ROOM_BURNED' });
            this._burnAllSockets(roomIdHash, true);
            return;
          }
          await this._saveRoom(room);
          this._safeSend(ws, { type: 'error', code: 'INVALID_RESUME_TOKEN' });
          this._safeClose(ws, 4401, 'INVALID_RESUME_TOKEN');
          return;
        }

        for (const oldWs of this._getSocketsByRole(reqRole)) {
          if (oldWs !== ws) this._safeClose(oldWs, 4409, 'RESUMED_ELSEWHERE');
        }

        const memberToken = reqRole === 'host' ? room.hostMemberToken! : room.helperMemberToken!;
        await this._saveRoom(room);
        ws.serializeAttachment?.({ role: reqRole, memberToken } satisfies SocketAttachment);
        this._safeSend(ws, {
          type: 'resumed',
          role: reqRole,
          roomId: room.roomId,
          memberToken,
          expiresAt: new Date(room.expiresAt).toISOString(),
        });
        logRelayEvent({ event: 'peer_resumed', roomIdHash, role: reqRole });
        return;
      }

      await this._saveRoom(room);
      this._safeSend(ws, { type: 'error', code: 'JOIN_REQUIRED_FIRST' });
      this._safeClose(ws, 4401, 'JOIN_REQUIRED_FIRST');
      return;
    }

    // Authenticated socket messages
    if (msgType === 'join' || msgType === 'resume') {
      await this._saveRoom(room);
      this._safeSend(ws, { type: 'error', code: 'ALREADY_JOINED' });
      return;
    }

    if (msgType === 'auth_fail') {
      if (attachment.role !== 'host') {
        await this._saveRoom(room);
        this._safeSend(ws, { type: 'error', code: 'FORBIDDEN' });
        return;
      }
      room.failedJoinAttempts += 1;
      for (const hSocket of this._getSocketsByRole('helper')) {
        this._safeSend(hSocket, { type: 'error', code: 'AUTH_FAILED' });
        this._safeClose(hSocket, 4403, 'AUTH_FAILED');
      }
      room.helperMemberToken = null;
      room.helperResumeToken = null;
      if (room.failedJoinAttempts >= MAX_FAILED_JOIN_ATTEMPTS) {
        room.burned = true;
        await this._saveRoom(room);
        this._burnAllSockets(roomIdHash, true);
        return;
      }
      await this._saveRoom(room);
      logRelayEvent({ level: 'warn', event: 'host_reported_auth_fail', roomIdHash, role: 'host' });
      return;
    }

    if (msgType === 'bye') {
      const targetRole = attachment.role === 'host' ? 'helper' : 'host';
      for (const peerWs of this._getSocketsByRole(targetRole)) {
        this._safeSend(peerWs, frame);
      }
      if (attachment.role === 'host') {
        room.burned = true;
        await this._saveRoom(room);
        for (const anyWs of this.state.getWebSockets()) {
          this._safeClose(anyWs, 1000, 'ROOM_CLOSED');
        }
      } else {
        room.helperMemberToken = null;
        room.helperResumeToken = null;
        await this._saveRoom(room);
        this._safeClose(ws, 1000, 'HELPER_BYE');
      }
      logRelayEvent({ event: 'peer_bye', roomIdHash, role: attachment.role });
      return;
    }

    // Forwarding signaling frames (offer, answer, ice) strictly to opposite peer only
    await this._saveRoom(room);
    const targetRole = attachment.role === 'host' ? 'helper' : 'host';
    for (const peerWs of this._getSocketsByRole(targetRole)) {
      this._safeSend(peerWs, frame);
    }
    logRelayEvent({ event: `relay_${msgType}`, roomIdHash, role: attachment.role, bytes: byteLength });
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const room = await this._loadRoom();
    const roomIdHash = await hashRoomIdForLog(room?.roomId || '');
    const att = (ws.deserializeAttachment?.() || {}) as Partial<SocketAttachment>;
    logRelayEvent({ event: 'ws_closed', roomIdHash, role: att.role || 'pending' });
  }
}
