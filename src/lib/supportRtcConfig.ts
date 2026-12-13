export interface SupportDataChannelSpec {
  readonly id: number;
  readonly label: string;
  readonly negotiated: true;
  readonly ordered: boolean;
  readonly maxRetransmits?: number;
}

export type SupportIcePath = "direct-lan" | "direct-internet" | "relayed" | "connecting";

export interface SupportIcePathClassification {
  path: SupportIcePath;
  label: string;
  detail: string;
}

export const SUPPORT_DATA_CHANNELS: {
  readonly ctl: SupportDataChannelSpec;
  readonly ptr: SupportDataChannelSpec;
  readonly inp: SupportDataChannelSpec;
} = Object.freeze({
  ctl: Object.freeze({ id: 0, label: "ctl", negotiated: true, ordered: true }),
  ptr: Object.freeze({ id: 1, label: "ptr", negotiated: true, ordered: false, maxRetransmits: 0 }),
  inp: Object.freeze({ id: 2, label: "inp", negotiated: true, ordered: true }),
});

export function createTransferChannelSpec(transferIndex: number): SupportDataChannelSpec {
  const idx = Number(transferIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx > 60) {
    throw new Error("transferIndex must be an integer between 0 and 60");
  }
  return Object.freeze({
    id: 3 + idx,
    label: `xfer-${idx}`,
    negotiated: true,
    ordered: true,
  });
}

export function buildRtcConfiguration({
  iceServers = [],
  privacyRelayOnly = false,
}: {
  iceServers?: RTCIceServer[];
  privacyRelayOnly?: boolean;
} = {}): RTCConfiguration {
  const list = Array.isArray(iceServers) ? iceServers.filter((s) => s && typeof s === "object") : [];
  let filtered = list;
  if (privacyRelayOnly) {
    const turnOnly = list.filter((entry) => {
      const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
      return urls.some((u) => typeof u === "string" && /^turns?:/i.test(u.trim()));
    });
    if (turnOnly.length > 0) {
      filtered = turnOnly;
    }
  }
  return {
    iceServers: filtered,
    iceTransportPolicy: privacyRelayOnly ? "relay" : "all",
    bundlePolicy: "max-bundle",
    rtcpMuxPolicy: "require",
  };
}

function isPrivateOrLanIp(rawAddress: string): boolean {
  const raw = rawAddress.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!raw) return false;
  if (raw === "localhost" || raw.endsWith(".local")) return true;
  const m = raw.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = m.slice(1).map((n) => Number(n));
    if (a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (/^f[cd][0-9a-f]{2}:/i.test(raw) || /^fe[89ab][0-9a-f]:/i.test(raw)) {
    return true;
  }
  return false;
}

function isLanCandidateStat(candidate: any): boolean {
  if (!candidate || typeof candidate !== "object") return false;
  if (candidate.candidateType === "relay" || candidate.candidateType === "srflx") {
    return false;
  }
  const addr = String(candidate.address || candidate.ip || "").trim();
  if (addr && isPrivateOrLanIp(addr)) return true;
  return candidate.candidateType === "host";
}

export function classifyIceConnectionPath(
  statsIterable: RTCStatsReport | Map<string, any> | Iterable<any> | null | undefined
): SupportIcePathClassification {
  const byId = new Map<string, any>();
  let selectedTransportPairId: string | null = null;

  if (statsIterable) {
    const entries: any[] = [];
    if (typeof (statsIterable as any).forEach === "function" && typeof (statsIterable as any).get === "function") {
      (statsIterable as Map<string, any>).forEach((value) => entries.push(value));
    } else if (Array.isArray(statsIterable)) {
      entries.push(...statsIterable);
    } else if (typeof (statsIterable as any)[Symbol.iterator] === "function") {
      const rawArr = Array.from(statsIterable as Iterable<any>);
      for (let i = 0; i < rawArr.length; i += 1) {
        const item = rawArr[i];
        entries.push(Array.isArray(item) && item.length === 2 ? item[1] : item);
      }
    }

    for (const stat of entries) {
      if (!stat || typeof stat !== "object") continue;
      if (stat.id) byId.set(stat.id, stat);
      if (stat.type === "transport" && stat.selectedCandidatePairId) {
        selectedTransportPairId = stat.selectedCandidatePairId;
      }
    }
  }

  let activePair = selectedTransportPairId ? byId.get(selectedTransportPairId) : null;
  if (!activePair || activePair.state !== "succeeded") {
    activePair = null;
    for (const stat of Array.from(byId.values())) {
      if (stat.type === "candidate-pair" && stat.state === "succeeded" && (stat.nominated || stat.selected)) {
        activePair = stat;
        break;
      }
    }
  }
  if (!activePair) {
    for (const stat of Array.from(byId.values())) {
      if (stat.type === "candidate-pair" && stat.state === "succeeded") {
        activePair = stat;
        break;
      }
    }
  }

  if (!activePair) {
    return {
      path: "connecting",
      label: "Connecting…",
      detail: "Establishing encrypted peer connection",
    };
  }

  const local = byId.get(activePair.localCandidateId);
  const remote = byId.get(activePair.remoteCandidateId);

  if (!local || !remote) {
    return {
      path: "connecting",
      label: "Connecting…",
      detail: "Establishing encrypted peer connection",
    };
  }

  if (local.candidateType === "relay" || remote.candidateType === "relay") {
    return {
      path: "relayed",
      label: "Relayed",
      detail: "Connected securely through relay server (IP hidden)",
    };
  }

  if (isLanCandidateStat(local) && isLanCandidateStat(remote)) {
    return {
      path: "direct-lan",
      label: "Direct (same network)",
      detail: "Connected directly over your local network",
    };
  }

  return {
    path: "direct-internet",
    label: "Direct (internet)",
    detail: "Connected directly peer-to-peer over the internet",
  };
}
