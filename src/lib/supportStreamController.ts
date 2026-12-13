import type {
  LiveStreamMetrics,
  StreamAdaptationState,
  StreamHealthGrade,
  VideoQualityPreset,
} from "@/components/cs2/types";

export interface VideoQualityPresetSpec {
  readonly id: VideoQualityPreset;
  readonly label: string;
  readonly contentHint: "detail" | "motion";
  readonly degradationPreference: "maintain-resolution" | "balanced" | "maintain-framerate";
  readonly targetFps: number;
  readonly minFps: number;
  readonly maxBitrateKbps: number;
  readonly minBitrateKbps: number;
}

export const VIDEO_QUALITY_PRESETS: Record<VideoQualityPreset, VideoQualityPresetSpec> = Object.freeze({
  sharp: Object.freeze({
    id: "sharp",
    label: "Sharp Text",
    contentHint: "detail",
    degradationPreference: "maintain-resolution",
    targetFps: 15,
    minFps: 5,
    maxBitrateKbps: 2500,
    minBitrateKbps: 400,
  }),
  balanced: Object.freeze({
    id: "balanced",
    label: "Balanced",
    contentHint: "detail",
    degradationPreference: "balanced",
    targetFps: 24,
    minFps: 8,
    maxBitrateKbps: 3000,
    minBitrateKbps: 500,
  }),
  smooth: Object.freeze({
    id: "smooth",
    label: "Smooth Motion",
    contentHint: "motion",
    degradationPreference: "maintain-framerate",
    targetFps: 30,
    minFps: 12,
    maxBitrateKbps: 4000,
    minBitrateKbps: 700,
  }),
});

export const VIDEO_PRESET_ORDER: readonly VideoQualityPreset[] = Object.freeze([
  "sharp",
  "balanced",
  "smooth",
]);

export function isValidVideoQualityPreset(value: unknown): value is VideoQualityPreset {
  return value === "sharp" || value === "balanced" || value === "smooth";
}

export interface StreamStatsSnapshot {
  timestampMs: number;
  bytes: number;
  packetsLost: number;
  packetsTotal: number;
}

function collectStatEntries(statsIterable: any): any[] {
  const entries: any[] = [];
  if (!statsIterable) return entries;
  if (typeof statsIterable.forEach === "function" && typeof statsIterable.get === "function") {
    statsIterable.forEach((value: any) => entries.push(value));
  } else if (Array.isArray(statsIterable)) {
    for (let i = 0; i < statsIterable.length; i += 1) {
      const item = statsIterable[i];
      entries.push(Array.isArray(item) && item.length === 2 ? item[1] : item);
    }
  } else if (typeof statsIterable[Symbol.iterator] === "function") {
    const raw = Array.from(statsIterable as Iterable<any>);
    for (let i = 0; i < raw.length; i += 1) {
      const item = raw[i];
      entries.push(Array.isArray(item) && item.length === 2 ? item[1] : item);
    }
  }
  return entries.filter((s) => s && typeof s === "object");
}

function normalizeLimitationReason(raw: unknown): "none" | "bandwidth" | "cpu" | "other" {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "bandwidth") return "bandwidth";
  if (s === "cpu") return "cpu";
  if (s === "other") return "other";
  return "none";
}

export function classifyStreamHealthGrade({
  packetLossPct,
  rttMs,
  qualityLimitationReason,
  adapted = false,
}: {
  packetLossPct: number | null;
  rttMs: number | null;
  qualityLimitationReason: "none" | "bandwidth" | "cpu" | "other";
  adapted?: boolean;
}): { grade: StreamHealthGrade; gradeLabel: string } {
  if (
    (packetLossPct !== null && packetLossPct >= 5) ||
    (rttMs !== null && rttMs >= 350) ||
    qualityLimitationReason === "bandwidth" ||
    qualityLimitationReason === "cpu"
  ) {
    return { grade: "poor", gradeLabel: "Slow connection — sharp text mode" };
  }

  if (
    (packetLossPct !== null && packetLossPct >= 1.5) ||
    (rttMs !== null && rttMs >= 180) ||
    adapted
  ) {
    return { grade: "fair", gradeLabel: "Fair — adjusting quality" };
  }

  return { grade: "excellent", gradeLabel: "Good" };
}

export function extractLiveStreamMetrics(
  statsIterable: any,
  role: "recipient" | "helper",
  prevSnapshot?: StreamStatsSnapshot | null,
  fallbackNowMs?: number
): { metrics: LiveStreamMetrics; nextSnapshot: StreamStatsSnapshot } {
  const entries = collectStatEntries(statsIterable);
  const byId = new Map<string, any>();
  let selectedTransportPairId: string | null = null;

  for (const stat of entries) {
    if (stat.id) byId.set(stat.id, stat);
    if (stat.type === "transport" && stat.selectedCandidatePairId) {
      selectedTransportPairId = stat.selectedCandidatePairId;
    }
  }

  let activePair = selectedTransportPairId ? byId.get(selectedTransportPairId) : null;
  if (!activePair || activePair.state !== "succeeded") {
    activePair = null;
    for (const stat of entries) {
      if (stat.type === "candidate-pair" && stat.state === "succeeded" && (stat.nominated || stat.selected)) {
        activePair = stat;
        break;
      }
    }
  }
  if (!activePair) {
    for (const stat of entries) {
      if (stat.type === "candidate-pair" && stat.state === "succeeded") {
        activePair = stat;
        break;
      }
    }
  }

  const isVideo = (s: any) => s.kind === "video" || s.mediaType === "video";
  const rtpTargetType = role === "recipient" ? "outbound-rtp" : "inbound-rtp";
  const rtpStats = entries.filter((s) => s.type === rtpTargetType && isVideo(s));
  const remoteInboundStats =
    role === "recipient" ? entries.filter((s) => s.type === "remote-inbound-rtp" && isVideo(s)) : [];

  let totalBytes = 0;
  let timestampMs = 0;
  let fps: number | null = null;
  let frameWidth: number | null = null;
  let frameHeight: number | null = null;
  let qualityLimitationReason: "none" | "bandwidth" | "cpu" | "other" = "none";
  let packetsLost = 0;
  let packetsTotal = 0;
  let fallbackFractionLostPct: number | null = null;

  for (const rtp of rtpStats) {
    const b = role === "recipient" ? Number(rtp.bytesSent) : Number(rtp.bytesReceived);
    if (Number.isFinite(b) && b >= 0) totalBytes += b;

    const ts = Number(rtp.timestamp);
    if (Number.isFinite(ts) && ts > timestampMs) timestampMs = ts;

    const rawFps = Number(rtp.framesPerSecond);
    if (Number.isFinite(rawFps) && rawFps >= 0) {
      fps = Math.round(rawFps);
    }

    const w = Number(rtp.frameWidth);
    const h = Number(rtp.frameHeight);
    if (Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0) {
      frameWidth = w;
      frameHeight = h;
    }

    if (role === "recipient" && rtp.qualityLimitationReason) {
      const reason = normalizeLimitationReason(rtp.qualityLimitationReason);
      if (reason !== "none") {
        qualityLimitationReason = reason;
      }
    }

    if (role === "helper") {
      const lost = Number(rtp.packetsLost);
      const recv = Number(rtp.packetsReceived);
      if (Number.isFinite(lost) && lost >= 0) packetsLost += lost;
      if (Number.isFinite(recv) && recv >= 0) {
        packetsTotal += recv + (Number.isFinite(lost) && lost >= 0 ? lost : 0);
      }
    }
  }

  let remoteRttMs: number | null = null;
  if (role === "recipient") {
    for (const ri of remoteInboundStats) {
      const ts = Number(ri.timestamp);
      if (Number.isFinite(ts) && ts > timestampMs) timestampMs = ts;

      const rRtt = Number(ri.roundTripTime);
      if (Number.isFinite(rRtt) && rRtt >= 0) {
        remoteRttMs = Math.round(rRtt * 1000);
      }

      const lost = Number(ri.packetsLost);
      const recv = Number(ri.packetsReceived);
      if (Number.isFinite(lost) && lost >= 0) packetsLost += lost;
      if (Number.isFinite(recv) && recv >= 0) {
        packetsTotal += recv + (Number.isFinite(lost) && lost >= 0 ? lost : 0);
      } else if (Number.isFinite(Number(ri.fractionLost))) {
        const fl = Number(ri.fractionLost);
        if (fl >= 0 && fl <= 1) {
          fallbackFractionLostPct = Math.round(Math.max(0, Math.min(100, fl * 100)) * 10) / 10;
        }
      }
    }
  }

  if (timestampMs <= 0) {
    timestampMs = typeof fallbackNowMs === "number" && Number.isFinite(fallbackNowMs) ? fallbackNowMs : Date.now();
  }

  let rttMs: number | null = null;
  if (activePair && typeof activePair.currentRoundTripTime === "number" && Number.isFinite(activePair.currentRoundTripTime)) {
    rttMs = Math.max(0, Math.round(activePair.currentRoundTripTime * 1000));
  } else if (remoteRttMs !== null) {
    rttMs = remoteRttMs;
  }

  let bitrateKbps: number | null = null;
  if (prevSnapshot && Number.isFinite(prevSnapshot.timestampMs)) {
    const deltaSec = (timestampMs - prevSnapshot.timestampMs) / 1000;
    const deltaBytes = totalBytes - prevSnapshot.bytes;
    if (deltaSec >= 0.25 && deltaBytes >= 0) {
      bitrateKbps = Math.round(((deltaBytes * 8) / deltaSec) / 1000);
    }
  }

  let packetLossPct: number | null = null;
  if (prevSnapshot && packetsTotal > 0) {
    const deltaTotal = packetsTotal - prevSnapshot.packetsTotal;
    const deltaLost = packetsLost - prevSnapshot.packetsLost;
    if (deltaTotal > 0 && deltaLost >= 0) {
      const pct = (deltaLost / deltaTotal) * 100;
      packetLossPct = Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
    }
  } else if (fallbackFractionLostPct !== null) {
    packetLossPct = fallbackFractionLostPct;
  }

  const resolution = frameWidth && frameHeight ? `${frameWidth}×${frameHeight}` : null;
  const { grade, gradeLabel } = classifyStreamHealthGrade({
    packetLossPct,
    rttMs,
    qualityLimitationReason,
  });

  return {
    metrics: {
      fps,
      bitrateKbps,
      rttMs,
      packetLossPct,
      frameWidth,
      frameHeight,
      resolution,
      qualityLimitationReason,
      grade,
      gradeLabel,
    },
    nextSnapshot: {
      timestampMs,
      bytes: totalBytes,
      packetsLost,
      packetsTotal,
    },
  };
}

export function createAdaptiveStreamState(presetId: VideoQualityPreset = "sharp"): StreamAdaptationState {
  const preset = VIDEO_QUALITY_PRESETS[isValidVideoQualityPreset(presetId) ? presetId : "sharp"];
  return {
    preset: preset.id,
    currentBitrateKbps: preset.maxBitrateKbps,
    currentMaxFps: preset.targetFps,
    badStreak: 0,
    goodStreak: 0,
    lastChangeAtMs: 0,
    adapted: false,
  };
}

export function applyPresetToAdaptiveState(
  _prevState: StreamAdaptationState,
  presetId: VideoQualityPreset,
  nowMs: number = Date.now()
): { state: StreamAdaptationState; changed: boolean } {
  const safeId = isValidVideoQualityPreset(presetId) ? presetId : "sharp";
  const preset = VIDEO_QUALITY_PRESETS[safeId];
  return {
    state: {
      preset: preset.id,
      currentBitrateKbps: preset.maxBitrateKbps,
      currentMaxFps: preset.targetFps,
      badStreak: 0,
      goodStreak: 0,
      lastChangeAtMs: nowMs,
      adapted: false,
    },
    changed: true,
  };
}

export function evaluateStreamAdaptation(
  state: StreamAdaptationState,
  metrics: LiveStreamMetrics,
  options: { nowMs?: number; cooldownMs?: number } = {}
): { state: StreamAdaptationState; changed: boolean; direction: "down" | "up" | "none" } {
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
  const cooldownMs = typeof options.cooldownMs === "number" ? options.cooldownMs : 4500;
  const preset = VIDEO_QUALITY_PRESETS[isValidVideoQualityPreset(state.preset) ? state.preset : "sharp"];

  const isBad =
    (metrics.packetLossPct !== null && metrics.packetLossPct >= 5) ||
    (metrics.rttMs !== null && metrics.rttMs >= 350) ||
    metrics.qualityLimitationReason === "bandwidth" ||
    metrics.qualityLimitationReason === "cpu";

  const isGood =
    (metrics.packetLossPct === null || metrics.packetLossPct < 1.5) &&
    (metrics.rttMs === null || metrics.rttMs < 180) &&
    metrics.qualityLimitationReason === "none";

  const cooldownReady = nowMs - state.lastChangeAtMs >= cooldownMs;

  if (isBad) {
    const badStreak = state.badStreak + 1;
    if (badStreak >= 2 && cooldownReady) {
      const nextBitrate = Math.max(preset.minBitrateKbps, Math.round(state.currentBitrateKbps * 0.7));
      const nextFps = Math.max(preset.minFps, Math.round(state.currentMaxFps * 0.75));
      const changed = nextBitrate !== state.currentBitrateKbps || nextFps !== state.currentMaxFps;
      const adapted = nextBitrate < preset.maxBitrateKbps || nextFps < preset.targetFps;
      return {
        state: {
          ...state,
          currentBitrateKbps: nextBitrate,
          currentMaxFps: nextFps,
          badStreak: 0,
          goodStreak: 0,
          lastChangeAtMs: changed ? nowMs : state.lastChangeAtMs,
          adapted,
        },
        changed,
        direction: changed ? "down" : "none",
      };
    }
    return {
      state: { ...state, badStreak, goodStreak: 0 },
      changed: false,
      direction: "none",
    };
  }

  if (isGood) {
    if (!state.adapted) {
      return {
        state: { ...state, badStreak: 0, goodStreak: 0 },
        changed: false,
        direction: "none",
      };
    }
    const goodStreak = state.goodStreak + 1;
    if (goodStreak >= 4 && cooldownReady) {
      const nextBitrate = Math.min(preset.maxBitrateKbps, Math.round(state.currentBitrateKbps * 1.2));
      const nextFps = Math.min(preset.targetFps, state.currentMaxFps + 3);
      const changed = nextBitrate !== state.currentBitrateKbps || nextFps !== state.currentMaxFps;
      const adapted = nextBitrate < preset.maxBitrateKbps || nextFps < preset.targetFps;
      return {
        state: {
          ...state,
          currentBitrateKbps: nextBitrate,
          currentMaxFps: nextFps,
          badStreak: 0,
          goodStreak: 0,
          lastChangeAtMs: changed ? nowMs : state.lastChangeAtMs,
          adapted,
        },
        changed,
        direction: changed ? "up" : "none",
      };
    }
    return {
      state: { ...state, badStreak: 0, goodStreak },
      changed: false,
      direction: "none",
    };
  }

  return {
    state: { ...state, badStreak: 0, goodStreak: 0 },
    changed: false,
    direction: "none",
  };
}

export async function applyVideoSenderQuality({
  sender,
  track,
  preset,
  bitrateKbps,
  maxFps,
}: {
  sender: RTCRtpSender | null | undefined;
  track?: MediaStreamTrack | null;
  preset: VideoQualityPresetSpec;
  bitrateKbps: number;
  maxFps: number;
}): Promise<{ applied: boolean; usedFallback: boolean }> {
  if (track) {
    try {
      (track as any).contentHint = preset.contentHint;
    } catch (_) {}
  }

  if (!sender || typeof sender.getParameters !== "function" || typeof sender.setParameters !== "function") {
    return { applied: false, usedFallback: false };
  }

  let baseParams: RTCRtpSendParameters;
  try {
    baseParams = sender.getParameters() || ({ encodings: [{}] } as RTCRtpSendParameters);
  } catch (_) {
    return { applied: false, usedFallback: false };
  }

  const existingEncodings =
    Array.isArray(baseParams.encodings) && baseParams.encodings.length > 0
      ? baseParams.encodings.map((enc) => ({ ...enc }))
      : [{}];

  existingEncodings[0] = {
    ...existingEncodings[0],
    maxBitrate: Math.max(100_000, Math.round(bitrateKbps * 1000)),
    maxFramerate: Math.max(1, Math.round(maxFps)),
  };

  try {
    await sender.setParameters({
      ...baseParams,
      encodings: existingEncodings,
      degradationPreference: preset.degradationPreference,
    });
    return { applied: true, usedFallback: false };
  } catch (_) {
    try {
      const withoutDeg: RTCRtpSendParameters = {
        ...baseParams,
        encodings: existingEncodings,
      };
      delete (withoutDeg as any).degradationPreference;
      await sender.setParameters(withoutDeg);
      return { applied: true, usedFallback: true };
    } catch (_) {
      return { applied: false, usedFallback: false };
    }
  }
}
