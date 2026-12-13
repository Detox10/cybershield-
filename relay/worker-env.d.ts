// Minimal standalone Cloudflare Workers & Durable Objects Hibernation API types
// so relay/ remains self-contained without requiring @cloudflare/workers-types.

export interface DurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteAll(): Promise<void>;
  setAlarm(scheduledTime: number | Date): Promise<void>;
}

export interface DurableObjectState {
  id: { toString(): string };
  storage: DurableObjectStorage;
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
  blockConcurrencyWhile<T>(cb: () => Promise<T>): Promise<T>;
}

export interface DurableObjectStub {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStub;
}

export interface WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}

declare global {
  interface WebSocket {
    accept?(): void;
    serializeAttachment?(attachment: unknown): void;
    deserializeAttachment?(): unknown;
  }

  // eslint-disable-next-line no-var
  var WebSocketPair: {
    new (): WebSocketPair;
  };
}

export interface CloudflareExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface RelayEnv {
  SUPPORT_ROOM: DurableObjectNamespace;
  COTURN_SHARED_SECRET?: string;
  COTURN_URLS?: string;
  CF_TURN_KEY_ID?: string;
  CF_TURN_API_TOKEN?: string;
}
