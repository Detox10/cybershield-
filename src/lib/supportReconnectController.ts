import type { SupportReconnectState } from "@/components/cs2/types";

export const RECONNECT_GRACE_DELAY_MS = 3000;
export const RECONNECT_MAX_ATTEMPTS = 3;
export const RECONNECT_BACKOFF_MS: readonly number[] = Object.freeze([1000, 2500, 5000]);
export const RECONNECT_MAX_WINDOW_MS = 25000;

export const RECONNECT_EXHAUSTED_NOTICE =
  "Connection lost after 3 reconnect attempts. Sharing has been stopped safely.";

export interface ReconnectControllerOptions {
  graceDelayMs?: number;
  maxAttempts?: number;
  backoffMs?: readonly number[];
  maxTotalWindowMs?: number;
}

export type ReconnectAction =
  | "NONE"
  | "SCHEDULE_GRACE"
  | "CANCEL_GRACE"
  | "TRIGGER_ICE_RESTART"
  | "RECOVERED"
  | "TEARDOWN_SESSION";

function normalizeConfig(options: ReconnectControllerOptions = {}) {
  const graceDelayMs =
    typeof options.graceDelayMs === "number" && options.graceDelayMs >= 0
      ? options.graceDelayMs
      : RECONNECT_GRACE_DELAY_MS;
  const maxAttempts =
    typeof options.maxAttempts === "number" && Number.isInteger(options.maxAttempts) && options.maxAttempts >= 1
      ? options.maxAttempts
      : RECONNECT_MAX_ATTEMPTS;
  const backoffMs =
    Array.isArray(options.backoffMs) && options.backoffMs.length > 0
      ? options.backoffMs.map((n) => Math.max(0, Number(n) || 0))
      : RECONNECT_BACKOFF_MS;
  const maxTotalWindowMs =
    typeof options.maxTotalWindowMs === "number" && options.maxTotalWindowMs > 0
      ? options.maxTotalWindowMs
      : RECONNECT_MAX_WINDOW_MS;
  return { graceDelayMs, maxAttempts, backoffMs, maxTotalWindowMs };
}

export function createInitialReconnectState(
  options: ReconnectControllerOptions = {}
): SupportReconnectState {
  const { maxAttempts } = normalizeConfig(options);
  return {
    status: "idle",
    attempt: 0,
    maxAttempts,
    graceDeadlineMs: null,
    startedAtMs: null,
    lastAttemptAtMs: null,
    nextDelayMs: null,
    lastReason: null,
  };
}

export function evaluateIceStateTransition(
  state: SupportReconnectState,
  {
    iceConnectionState,
    connectionState,
    nowMs = Date.now(),
    options = {},
  }: {
    iceConnectionState?: string | null;
    connectionState?: string | null;
    nowMs?: number;
    options?: ReconnectControllerOptions;
  }
): { state: SupportReconnectState; action: ReconnectAction } {
  const cfg = normalizeConfig({ maxAttempts: state.maxAttempts, ...options });
  const ice = typeof iceConnectionState === "string" ? iceConnectionState.toLowerCase() : "";
  const conn = typeof connectionState === "string" ? connectionState.toLowerCase() : "";

  if (state.status === "exhausted") {
    return { state, action: "NONE" };
  }

  const isFailed = ice === "failed" || conn === "failed";
  const isDisconnected = !isFailed && (ice === "disconnected" || conn === "disconnected");
  const isConnected =
    !isFailed &&
    !isDisconnected &&
    (ice === "connected" || ice === "completed" || conn === "connected");

  if (isConnected) {
    if (state.status === "reconnecting") {
      return {
        state: {
          ...createInitialReconnectState(cfg),
          status: "recovered",
          lastReason: null,
        },
        action: "RECOVERED",
      };
    }
    if (state.status === "grace_wait") {
      return {
        state: {
          ...createInitialReconnectState(cfg),
          status: "recovered",
          lastReason: null,
        },
        action: "CANCEL_GRACE",
      };
    }
    return { state, action: "NONE" };
  }

  if (isFailed) {
    const startedAtMs = state.startedAtMs ?? nowMs;
    const nextAttempt = (state.status === "reconnecting" ? state.attempt : 0) + 1;
    const elapsed = nowMs - startedAtMs;
    if (nextAttempt <= cfg.maxAttempts && elapsed < cfg.maxTotalWindowMs) {
      const delayMs = cfg.backoffMs[Math.min(nextAttempt - 1, cfg.backoffMs.length - 1)] ?? 5000;
      return {
        state: {
          status: "reconnecting",
          attempt: nextAttempt,
          maxAttempts: cfg.maxAttempts,
          graceDeadlineMs: null,
          startedAtMs,
          lastAttemptAtMs: nowMs,
          nextDelayMs: delayMs,
          lastReason: "ICE connection failed",
        },
        action: "TRIGGER_ICE_RESTART",
      };
    }
    return {
      state: {
        status: "exhausted",
        attempt: state.attempt,
        maxAttempts: cfg.maxAttempts,
        graceDeadlineMs: null,
        startedAtMs,
        lastAttemptAtMs: state.lastAttemptAtMs,
        nextDelayMs: null,
        lastReason: RECONNECT_EXHAUSTED_NOTICE,
      },
      action: "TEARDOWN_SESSION",
    };
  }

  if (isDisconnected) {
    if (state.status === "idle" || state.status === "recovered") {
      return {
        state: {
          status: "grace_wait",
          attempt: 0,
          maxAttempts: cfg.maxAttempts,
          graceDeadlineMs: nowMs + cfg.graceDelayMs,
          startedAtMs: nowMs,
          lastAttemptAtMs: null,
          nextDelayMs: cfg.graceDelayMs,
          lastReason: "Connection briefly interrupted",
        },
        action: "SCHEDULE_GRACE",
      };
    }
    return { state, action: "NONE" };
  }

  return { state, action: "NONE" };
}

export function advanceReconnectTimer(
  state: SupportReconnectState,
  nowMs: number = Date.now(),
  options: ReconnectControllerOptions = {}
): { state: SupportReconnectState; action: ReconnectAction } {
  const cfg = normalizeConfig({ maxAttempts: state.maxAttempts, ...options });

  if (state.status === "grace_wait") {
    if (state.graceDeadlineMs !== null && nowMs < state.graceDeadlineMs) {
      return { state, action: "NONE" };
    }
    const startedAtMs = state.startedAtMs ?? nowMs;
    const delayMs = cfg.backoffMs[0] ?? 1000;
    return {
      state: {
        status: "reconnecting",
        attempt: 1,
        maxAttempts: cfg.maxAttempts,
        graceDeadlineMs: null,
        startedAtMs,
        lastAttemptAtMs: nowMs,
        nextDelayMs: delayMs,
        lastReason: "Connection interrupted",
      },
      action: "TRIGGER_ICE_RESTART",
    };
  }

  if (state.status === "reconnecting") {
    const startedAtMs = state.startedAtMs ?? nowMs;
    const elapsed = nowMs - startedAtMs;
    const nextAttempt = state.attempt + 1;

    if (state.attempt >= cfg.maxAttempts || elapsed >= cfg.maxTotalWindowMs) {
      return {
        state: {
          status: "exhausted",
          attempt: state.attempt,
          maxAttempts: cfg.maxAttempts,
          graceDeadlineMs: null,
          startedAtMs,
          lastAttemptAtMs: state.lastAttemptAtMs,
          nextDelayMs: null,
          lastReason: RECONNECT_EXHAUSTED_NOTICE,
        },
        action: "TEARDOWN_SESSION",
      };
    }

    const delayMs = cfg.backoffMs[Math.min(nextAttempt - 1, cfg.backoffMs.length - 1)] ?? 5000;
    return {
      state: {
        status: "reconnecting",
        attempt: nextAttempt,
        maxAttempts: cfg.maxAttempts,
        graceDeadlineMs: null,
        startedAtMs,
        lastAttemptAtMs: nowMs,
        nextDelayMs: delayMs,
        lastReason: "Still reconnecting",
      },
      action: "TRIGGER_ICE_RESTART",
    };
  }

  return { state, action: "NONE" };
}

export function formatReconnectBanner(state: SupportReconnectState | null | undefined): string | null {
  if (!state) return null;
  if (state.status === "reconnecting") {
    return `Connection interrupted — reconnecting automatically (attempt ${state.attempt} of ${state.maxAttempts})… Remote control is paused until connection returns.`;
  }
  if (state.status === "grace_wait") {
    return "Connection briefly interrupted — waiting to see if it stabilizes…";
  }
  return null;
}
