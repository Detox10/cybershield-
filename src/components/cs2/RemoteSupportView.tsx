"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Headset,
  Monitor,
  ShieldCheck,
  ShieldAlert,
  Copy,
  Check,
  Radio,
  Square,
  RefreshCw,
  Clock,
  Eye,
  EyeOff,
  XCircle,
  CheckCircle2,
  Loader2,
  History,
  MessageSquare,
  Send,
  Paperclip,
  MousePointer,
  Download,
  FileWarning,
  Activity,
  FolderOpen,
  Link2,
  KeyRound,
  Wifi,
  Globe,
  Lock,
  Clipboard,
  Crosshair,
} from "lucide-react";
import {
  CaptureSourceItem,
  FleetListenerStatus,
  LaserPointerState,
  LiveStreamMetrics,
  PendingClipboardOffer,
  StreamAdaptationState,
  SupportAuditEntry,
  SupportChannelBindingState,
  SupportControlPauseState,
  SupportDisplayInfo,
  SupportReconnectState,
  SupportSessionState,
  SupportV2InviteInfo,
  SupportV2JoinInfo,
  SupportV3InputOp,
  VideoQualityPreset,
} from "./types";
import { QrCodeSvg } from "./QrCodeSvg";
import {
  CHUNK_SIZE,
  BUFFERED_LOW_THRESHOLD,
  computeSha256Hex,
  encodeChunkFrame,
  decodeChunkFrame,
  uint8ToBase64,
  isDangerousFilename,
} from "@/lib/coworkTransfer";
import {
  SUPPORT_DATA_CHANNELS,
  createTransferChannelSpec,
  buildRtcConfiguration,
  classifyIceConnectionPath,
  SupportIcePathClassification,
} from "@/lib/supportRtcConfig";
import {
  CONTROL_PAUSE_BANNER,
  RATE_CAP_REVOKED_NOTICE,
  computeVideoContentNormalizedPoint,
  mapDomMouseButton,
  buildKeyOrTextOp,
  buildPointerMoveOp,
  buildMouseButtonOp,
  buildWheelOp,
  getRouteChannelForOp,
  createPointerSeqFilter,
  createHeldInputTracker,
  matchCaptureSourceDisplay,
} from "@/lib/supportInputProtocol";
import {
  VIDEO_QUALITY_PRESETS,
  VIDEO_PRESET_ORDER,
  isValidVideoQualityPreset,
  extractLiveStreamMetrics,
  createAdaptiveStreamState,
  applyPresetToAdaptiveState,
  evaluateStreamAdaptation,
  applyVideoSenderQuality,
  classifyStreamHealthGrade,
  StreamStatsSnapshot,
} from "@/lib/supportStreamController";
import {
  RECONNECT_EXHAUSTED_NOTICE,
  RECONNECT_GRACE_DELAY_MS,
  createInitialReconnectState,
  evaluateIceStateTransition,
  advanceReconnectTimer,
  formatReconnectBanner,
} from "@/lib/supportReconnectController";
import {
  LASER_FADE_MS,
  LASER_THROTTLE_MS,
  SupportLaserOp,
  prepareClipboardPushPayload,
  parseIncomingClipboardOffer,
  buildRedactedClipboardAudit,
  computeUtf8Sha256PrefixBrowser,
  buildLaserPointerOp,
  isValidLaserPointerOp,
  createLaserThrottle,
  createLaserSeqFilter,
} from "@/lib/supportCollabTools";

type SupportTabMode = "recipient" | "helper";

interface RecipientActiveSession {
  sessionId: string;
  roomId?: string;
  operatorName: string;
  targetName: string;
  state: SupportSessionState;
  remoteControlAllowed: boolean;
  controlEpoch: number;
  targetToken: string;
  transport: "lan" | "relay";
  sasVerified?: boolean;
  expiresAt?: string;
  isLegacy?: boolean;
}

interface HelperActiveSession {
  sessionId: string;
  roomId?: string;
  operatorName: string;
  targetName: string | null;
  state: SupportSessionState;
  remoteControlAllowed: boolean;
  controlEpoch: number;
  transport: "lan" | "relay";
  expiresAt: string;
}

interface VerifiedLegacyInvite {
  sessionId: string;
  numericId?: string;
  operatorName: string;
  helperIdentityVerified: boolean;
  helperIdentityNote: string;
  state: SupportSessionState;
  expiresAt: string;
}

interface PendingIncomingFile {
  transferId: string;
  xferIndex: number;
  name: string;
  size: number;
  mimeType: string;
  sha256: string;
  totalChunks: number;
  dangerous: boolean;
}

interface ActiveTransferState {
  transferId: string;
  direction: "send" | "receive";
  name: string;
  totalBytes: number;
  transferredBytes: number;
  status: "WAITING_ACCEPT" | "TRANSFERRING" | "SCANNING" | "COMPLETED" | "DECLINED" | "CANCELLED" | "FAILED";
  error?: string;
  savePath?: string;
  scanSummary?: {
    sha256: string;
    dangerousExtension: boolean;
    peClass?: string;
    yaraCount?: number;
  };
}

interface IceDiagnostics extends SupportIcePathClassification {
  rttMs: number | null;
  bitrateKbps: number | null;
}

function translateSupportError(codeOrMessage?: string | null, fallback = "Connection error"): string {
  const raw = String(codeOrMessage || "").trim();
  if (!raw) return fallback;
  const upper = raw.toUpperCase();

  if (upper.includes("CHANNEL_BINDING_FAILED")) {
    return "Connection stopped for your safety: the security check between both computers failed. Create a new help invite and try again.";
  }
  if (upper.includes("TLS_PIN_MISMATCH")) {
    return "Connection stopped for your safety: the local computer's security certificate did not match this invite link.";
  }
  if (upper.includes("ROOM_BURNED") || upper.includes("MAX_FAILED_JOINS")) {
    return "This help code was locked after 3 failed attempts. Ask the person you're helping to create a fresh code.";
  }
  if (upper.includes("TOKEN_EXPIRED") || upper.includes("ROOM_EXPIRED")) {
    return "This help invite has expired (invites last 10 minutes). Ask for a new link or 9-digit code.";
  }
  if (upper.includes("RELAY_DISABLED_BY_SETTINGS")) {
    return "Internet Relay is turned off in Settings. Turn it on under Settings → Remote Support Network & Privacy, or connect on the same Wi-Fi.";
  }
  if (upper.includes("SAS_CONFIRMATION_REQUIRED")) {
    return "Please confirm the 6-digit verification code matches what your helper read aloud before approving.";
  }
  if (upper.includes("PRE_APPROVAL_MEDIA_BLOCKED")) {
    return "Screen sharing cannot begin until you click Approve.";
  }
  if (upper.includes("HOST_NOT_CONNECTED")) {
    return "The person asking for help is not connected yet. Check that their Help Invite is still open.";
  }
  if (upper.includes("ROOM_FULL")) {
    return "Someone else is already connected to this help code.";
  }
  if (
    upper.includes("HELPER_HASH_MISMATCH") ||
    upper.includes("INPUT_HELPER_INTEGRITY_FAILED") ||
    upper.includes("HELPER_MISSING")
  ) {
    return "Remote control could not start because CyberShield's input helper failed its integrity check. Screen sharing remains view-only.";
  }
  if (upper.includes("DISPLAY_NOT_FOUND")) {
    return "The shared display is no longer connected. Select another screen or restart sharing.";
  }
  if (upper.includes("RATE_CAP_EXCEEDED")) {
    return RATE_CAP_REVOKED_NOTICE;
  }
  return raw;
}

function normalizeLegacyServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Server URL must start with https:// or http://");
  }
  return parsed.origin;
}

async function callLegacySupportTransport(
  remoteServerUrl: string,
  action: "inspect" | "approve" | "status" | "signal" | "poll" | "stop" | "control",
  payload: Record<string, any>,
  token?: string,
  tlsFingerprint?: string
) {
  const base = remoteServerUrl.trim();
  const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
  if (!base) {
    const methodMap: Record<string, string> = {
      inspect: "inspectSupportInvite",
      approve: "approveSupportSession",
      status: "getSupportSessionState",
      signal: "postSupportSignal",
      poll: "pollSupportSignals",
      stop: "stopSupportSession",
      control: "setSupportControlConsent",
    };
    const fnName = methodMap[action];
    if (cy && typeof cy[fnName] === "function") {
      return await cy[fnName]({ ...payload, ...(token ? { token } : {}) });
    }
    const res = await fetch(`/api/support/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, ...(token ? { token } : {}) }),
    });
    return await res.json();
  }

  const origin = normalizeLegacyServerUrl(base);
  const endpoint = `/api/support/${action}`;
  if (cy && typeof cy.remoteSupportRequest === "function") {
    const relayRes = await cy.remoteSupportRequest({
      baseUrl: origin,
      endpoint,
      method: "POST",
      body: payload,
      token,
      tlsFingerprint: tlsFingerprint?.trim() || undefined,
    });
    return relayRes?.data ?? relayRes;
  }

  const res = await fetch(`${origin}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  return await res.json();
}

export interface RemoteSupportViewProps {
  prefillJoinCode?: { code: string; nonce: number } | null;
}

export const RemoteSupportView: React.FC<RemoteSupportViewProps> = ({ prefillJoinCode }) => {
  const [mode, setMode] = useState<SupportTabMode>("recipient");
  const [fleetStatus, setFleetStatus] = useState<FleetListenerStatus | null>(null);
  const [isEnablingListener, setIsEnablingListener] = useState(false);
  const [iceServers, setIceServers] = useState<RTCIceServer[]>([]);
  const [networkSettings, setNetworkSettings] = useState<{
    relayEnabled: boolean;
    relayUrl: string;
    privacyRelayOnly: boolean;
  }>({ relayEnabled: true, relayUrl: "", privacyRelayOnly: false });
  const [maxTransferMb, setMaxTransferMb] = useState<number>(50);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [auditHistory, setAuditHistory] = useState<SupportAuditEntry[]>([]);

  // Strict non-sticky consent checkboxes (always default false, never cached)
  const [inviteScamAck, setInviteScamAck] = useState<boolean>(false);
  const [approvalScamAck, setApprovalScamAck] = useState<boolean>(false);
  const [sasConfirmed, setSasConfirmed] = useState<boolean>(false);

  // Get Help (Recipient / Host) State
  const [targetNameInput, setTargetNameInput] = useState<string>("My Computer");
  const [inviteMinutes, setInviteMinutes] = useState<number>(10);
  const [reqFileTransfer, setReqFileTransfer] = useState<boolean>(true);
  const [reqDiagnostics, setReqDiagnostics] = useState<boolean>(true);
  const [isCreatingInvite, setIsCreatingInvite] = useState<boolean>(false);
  const [v2Invite, setV2Invite] = useState<SupportV2InviteInfo | null>(null);
  const [peerDisplayName, setPeerDisplayName] = useState<string | null>(null);
  const [peerConnectedVia, setPeerConnectedVia] = useState<"lan" | "relay" | null>(null);
  const [recipientBinding, setRecipientBinding] = useState<SupportChannelBindingState>({ status: "idle" });
  const [captureSources, setCaptureSources] = useState<CaptureSourceItem[]>([]);
  const [hostDisplays, setHostDisplays] = useState<SupportDisplayInfo[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [isLoadingSources, setIsLoadingSources] = useState<boolean>(false);
  const [activeSharedDisplay, setActiveSharedDisplay] = useState<{
    displayId: string | null;
    label: string | null;
    disconnected: boolean;
  } | null>(null);
  const [grantFileTransfer, setGrantFileTransfer] = useState<boolean>(true);
  const [grantDiagnostics, setGrantDiagnostics] = useState<boolean>(true);
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [recipientSession, setRecipientSession] = useState<RecipientActiveSession | null>(null);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [recipientRemainingSecs, setRecipientRemainingSecs] = useState<number>(0);

  // Legacy SUP-* approval option inside Get Help if someone specifically pastes a legacy code
  const [showLegacyBox, setShowLegacyBox] = useState<boolean>(false);
  const [legacyCodeInput, setLegacyCodeInput] = useState<string>("");
  const [legacyServerUrl, setLegacyServerUrl] = useState<string>("");
  const [legacyTlsFingerprint, setLegacyTlsFingerprint] = useState<string>("");
  const [verifiedLegacyInvite, setVerifiedLegacyInvite] = useState<VerifiedLegacyInvite | null>(null);

  // Privacy Masking (on Recipient before video is sent)
  const [privacyMaskEnabled, setPrivacyMaskEnabled] = useState<boolean>(false);
  const [maskTopBar, setMaskTopBar] = useState<boolean>(true);
  const [maskBottomBar, setMaskBottomBar] = useState<boolean>(true);
  const [maskCenterBox, setMaskCenterBox] = useState<boolean>(false);

  // Help Someone (Helper) State
  const [helperNameInput, setHelperNameInput] = useState<string>("Support Helper");
  const [joinInput, setJoinInput] = useState<string>("");
  const [isJoining, setIsJoining] = useState<boolean>(false);
  const [v2JoinInfo, setV2JoinInfo] = useState<SupportV2JoinInfo | null>(null);
  const [helperBinding, setHelperBinding] = useState<SupportChannelBindingState>({ status: "idle" });
  const [helperSession, setHelperSession] = useState<HelperActiveSession | null>(null);
  const [helperError, setHelperError] = useState<string | null>(null);
  const [helperVideoConnected, setHelperVideoConnected] = useState<boolean>(false);
  const [helperRemainingSecs, setHelperRemainingSecs] = useState<number>(0);

  // Shared Co-Work State (Chat, File Transfer, Diagnostics Badge)
  const [chatMessages, setChatMessages] = useState<Array<{ id: string; sender: string; text: string; time: string }>>([]);
  const [chatDraft, setChatDraft] = useState<string>("");
  const [pendingOffer, setPendingOffer] = useState<PendingIncomingFile | null>(null);
  const [activeTransfer, setActiveTransfer] = useState<ActiveTransferState | null>(null);
  const [iceDiag, setIceDiag] = useState<IceDiagnostics | null>(null);
  const [inputBlockNotice, setInputBlockNotice] = useState<string | null>(null);
  const [controlPauseState, setControlPauseState] = useState<SupportControlPauseState>({
    paused: false,
    reason: null,
    message: null,
  });
  const [rateCapNotice, setRateCapNotice] = useState<string | null>(null);
  const [ctrlAltDelNotice, setCtrlAltDelNotice] = useState<string | null>(null);
  const [helperSharedDisplay, setHelperSharedDisplay] = useState<{
    displayId: string | null;
    label: string | null;
    disconnected: boolean;
  } | null>(null);
  const [streamAdaptState, setStreamAdaptState] = useState<StreamAdaptationState>(() =>
    createAdaptiveStreamState("sharp")
  );
  const [liveStreamMetrics, setLiveStreamMetrics] = useState<LiveStreamMetrics | null>(null);
  const [reconnectState, setReconnectState] = useState<SupportReconnectState>(() =>
    createInitialReconnectState()
  );
  const [reconnectExhaustedNotice, setReconnectExhaustedNotice] = useState<string | null>(null);
  const [pendingClipboardOffer, setPendingClipboardOffer] = useState<PendingClipboardOffer | null>(null);
  const [clipboardNotice, setClipboardNotice] = useState<{ kind: "info" | "success" | "error"; message: string } | null>(null);
  const [isSendingClipboard, setIsSendingClipboard] = useState<boolean>(false);
  const [helperLaserEnabled, setHelperLaserEnabled] = useState<boolean>(false);
  const [recipientLaser, setRecipientLaser] = useState<LaserPointerState | null>(null);
  const [helperLaserPreview, setHelperLaserPreview] = useState<LaserPointerState | null>(null);

  // WebRTC / Channel Refs
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const recipientPreviewRef = useRef<HTMLVideoElement | null>(null);
  const helperPcRef = useRef<RTCPeerConnection | null>(null);
  const targetPcRef = useRef<RTCPeerConnection | null>(null);
  const rawScreenStreamRef = useRef<MediaStream | null>(null);
  const outgoingStreamRef = useRef<MediaStream | null>(null);
  const videoSenderRef = useRef<RTCRtpSender | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const streamStatsSnapshotRef = useRef<StreamStatsSnapshot | null>(null);
  const streamAdaptStateRef = useRef<StreamAdaptationState>(streamAdaptState);
  streamAdaptStateRef.current = streamAdaptState;
  const reconnectStateRef = useRef<SupportReconnectState>(reconnectState);
  reconnectStateRef.current = reconnectState;
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const executeHostIceRestartRef = useRef<(attempt: number) => Promise<void>>(async () => {});
  const stopRecipientSharingRef = useRef<(reason?: string) => Promise<void>>(async () => {});
  const endHelperSessionRef = useRef<() => Promise<void>>(async () => {});
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskAnimRef = useRef<number | null>(null);
  const maskSourceVideoRef = useRef<HTMLVideoElement | null>(null);
  const maskFlagsRef = useRef({ enabled: false, topBar: true, bottomBar: true, centerBox: false });

  // Negotiated DataChannel refs (0:ctl, 1:ptr, 2:inp, 3+:xfer-id)
  const ctlChannelRef = useRef<RTCDataChannel | null>(null);
  const ptrChannelRef = useRef<RTCDataChannel | null>(null);
  const inpChannelRef = useRef<RTCDataChannel | null>(null);
  const xferChannelsRef = useRef<Map<number, RTCDataChannel>>(new Map());
  const nextXferIndexRef = useRef<number>(0);
  const ptrSeqOutRef = useRef<number>(1);
  const inpSeqOutRef = useRef<number>(1);
  const laserSeqOutRef = useRef<number>(1);
  const ptrSeqFilterRef = useRef(createPointerSeqFilter());
  const laserSeqFilterRef = useRef(createLaserSeqFilter());
  const laserThrottleRef = useRef(createLaserThrottle(LASER_THROTTLE_MS));
  const clipboardNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldInputTrackerRef = useRef(createHeldInputTracker());
  const activeSharedDisplayRef = useRef<{
    displayId: string | null;
    label: string | null;
    disconnected: boolean;
  } | null>(null);
  activeSharedDisplayRef.current = activeSharedDisplay;
  const helperSharedDisplayRef = useRef<{
    displayId: string | null;
    label: string | null;
    disconnected: boolean;
  } | null>(null);
  helperSharedDisplayRef.current = helperSharedDisplay;
  const controlPauseStateRef = useRef<SupportControlPauseState>(controlPauseState);
  controlPauseStateRef.current = controlPauseState;

  // Handshake / Binding Refs
  const recipientPeerHelloRef = useRef<any>(null);
  const recipientPeerSdpRef = useRef<string | null>(null);
  const helperPeerHelloRef = useRef<any>(null);
  const helperPeerSdpRef = useRef<string | null>(null);
  const legacySignalCursorRef = useRef<number>(0);
  const lastSyncedIcePathRef = useRef<string | null>(null);

  // Transfer tracking refs
  const outgoingFileRef = useRef<{ transferId: string; xferIndex: number; bytes: Uint8Array; name: string; cancelled: boolean } | null>(null);
  const incomingAssemblerRef = useRef<{
    transferId: string;
    xferIndex: number;
    name: string;
    totalSize: number;
    totalChunks: number;
    expectedSha256: string;
    savePath: string;
    chunks: Uint8Array[];
    receivedCount: number;
    receivedBytes: number;
    cancelled: boolean;
  } | null>(null);

  const v2InviteRef = useRef<SupportV2InviteInfo | null>(null);
  v2InviteRef.current = v2Invite;
  const v2JoinRef = useRef<SupportV2JoinInfo | null>(null);
  v2JoinRef.current = v2JoinInfo;
  const recipientSessionRef = useRef<RecipientActiveSession | null>(null);
  recipientSessionRef.current = recipientSession;
  const helperSessionRef = useRef<HelperActiveSession | null>(null);
  helperSessionRef.current = helperSession;

  maskFlagsRef.current = {
    enabled: privacyMaskEnabled,
    topBar: maskTopBar,
    bottomBar: maskBottomBar,
    centerBox: maskCenterBox,
  };

  // Acquire reference-counted inputLock whenever recipient approval or incoming file-offer prompts are visible
  const hasPendingRecipientPrompt = Boolean(
    verifiedLegacyInvite || (v2Invite && peerConnectedVia && !recipientSession)
  );
  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.setInputLock || !hasPendingRecipientPrompt) return;
    const lockId = "remote-support-pending-approval";
    cy.setInputLock({ lockId, locked: true, reason: "session-approval-dialog" }).catch(() => {});
    return () => {
      cy.setInputLock({ lockId, locked: false }).catch(() => {});
    };
  }, [hasPendingRecipientPrompt]);

  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.setInputLock || !pendingOffer) return;
    const lockId = "remote-support-file-offer";
    cy.setInputLock({ lockId, locked: true, reason: "incoming-file-accept-dialog" }).catch(() => {});
    return () => {
      cy.setInputLock({ lockId, locked: false }).catch(() => {});
    };
  }, [pendingOffer]);

  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.setInputLock || reconnectState.status !== "reconnecting") return;
    const lockId = "reconnect-in-progress";
    cy.setInputLock({ lockId, locked: true, reason: "ice-reconnect-in-progress" }).catch(() => {});
    return () => {
      cy.setInputLock({ lockId, locked: false }).catch(() => {});
    };
  }, [reconnectState.status]);

  const loadHostContext = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.getFleetStatus) {
        setFleetStatus(await cy.getFleetStatus());
      }
      if (cy?.getSupportHistory) {
        const hist = await cy.getSupportHistory();
        setAuditHistory(Array.isArray(hist) ? hist : []);
      }
      if (cy?.getIceServersConfig) {
        const cfg = await cy.getIceServersConfig();
        if (Array.isArray(cfg?.iceServers)) setIceServers(cfg.iceServers);
        if (cfg?.maxTransferMb) setMaxTransferMb(cfg.maxTransferMb);
      }
      if (cy?.getSupportNetworkSettings) {
        const net = await cy.getSupportNetworkSettings();
        if (net?.ok) {
          setNetworkSettings({
            relayEnabled: Boolean(net.relayEnabled),
            relayUrl: typeof net.relayUrl === "string" ? net.relayUrl : "",
            privacyRelayOnly: Boolean(net.privacyRelayOnly),
          });
        }
      }
    } catch (err) {
      console.error("Failed to load remote support context:", err);
    }
  }, []);

  const resetDataChannelRefs = useCallback(() => {
    ctlChannelRef.current = null;
    ptrChannelRef.current = null;
    inpChannelRef.current = null;
    for (const ch of Array.from(xferChannelsRef.current.values())) {
      try {
        ch.close();
      } catch (_) {}
    }
    xferChannelsRef.current.clear();
    nextXferIndexRef.current = 0;
    ptrSeqOutRef.current = 1;
    inpSeqOutRef.current = 1;
    laserSeqOutRef.current = 1;
    ptrSeqFilterRef.current.reset(0);
    laserSeqFilterRef.current.reset();
    laserThrottleRef.current.reset();
    heldInputTrackerRef.current.clear();
  }, []);

  const cleanupHelperPeer = useCallback(() => {
    if (helperPcRef.current) {
      try {
        helperPcRef.current.close();
      } catch (_) {}
      helperPcRef.current = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    resetDataChannelRefs();
    helperPeerHelloRef.current = null;
    helperPeerSdpRef.current = null;
    setHelperVideoConnected(false);
    setIceDiag(null);
    setControlPauseState({ paused: false, reason: null, message: null });
    setRateCapNotice(null);
    setCtrlAltDelNotice(null);
    setHelperSharedDisplay(null);
    streamStatsSnapshotRef.current = null;
    setLiveStreamMetrics(null);
    const resetAdapt = createAdaptiveStreamState("sharp");
    streamAdaptStateRef.current = resetAdapt;
    setStreamAdaptState(resetAdapt);
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const resetReconn = createInitialReconnectState();
    reconnectStateRef.current = resetReconn;
    setReconnectState(resetReconn);
    lastSyncedIcePathRef.current = null;
    setHelperLaserEnabled(false);
    setHelperLaserPreview(null);
    setPendingClipboardOffer(null);
    setClipboardNotice(null);
    setIsSendingClipboard(false);
  }, [resetDataChannelRefs]);

  const cleanupRecipientMedia = useCallback(() => {
    if (maskAnimRef.current !== null) {
      cancelAnimationFrame(maskAnimRef.current);
      maskAnimRef.current = null;
    }
    if (maskSourceVideoRef.current) {
      maskSourceVideoRef.current.srcObject = null;
      maskSourceVideoRef.current = null;
    }
    if (recipientPreviewRef.current) {
      recipientPreviewRef.current.srcObject = null;
    }
    [rawScreenStreamRef.current, outgoingStreamRef.current].forEach((stream) => {
      if (stream) {
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch (_) {}
        });
      }
    });
    rawScreenStreamRef.current = null;
    outgoingStreamRef.current = null;
    videoSenderRef.current = null;
    videoTrackRef.current = null;
    streamStatsSnapshotRef.current = null;
    setLiveStreamMetrics(null);
    const resetAdapt = createAdaptiveStreamState("sharp");
    streamAdaptStateRef.current = resetAdapt;
    setStreamAdaptState(resetAdapt);
    if (targetPcRef.current) {
      try {
        targetPcRef.current.close();
      } catch (_) {}
      targetPcRef.current = null;
    }
    resetDataChannelRefs();
    recipientPeerHelloRef.current = null;
    recipientPeerSdpRef.current = null;
    legacySignalCursorRef.current = 0;
    setIceDiag(null);
    setInputBlockNotice(null);
    setControlPauseState({ paused: false, reason: null, message: null });
    setRateCapNotice(null);
    setActiveSharedDisplay(null);
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    const resetReconn = createInitialReconnectState();
    reconnectStateRef.current = resetReconn;
    setReconnectState(resetReconn);
    lastSyncedIcePathRef.current = null;
    setRecipientLaser(null);
    setPendingClipboardOffer(null);
    setClipboardNotice(null);
    setIsSendingClipboard(false);
  }, [resetDataChannelRefs]);

  useEffect(() => {
    if (!recipientLaser) return;
    const t = setTimeout(() => {
      setRecipientLaser(null);
    }, LASER_FADE_MS);
    return () => clearTimeout(t);
  }, [recipientLaser]);

  useEffect(() => {
    if (!helperLaserPreview) return;
    const t = setTimeout(() => {
      setHelperLaserPreview(null);
    }, LASER_FADE_MS);
    return () => clearTimeout(t);
  }, [helperLaserPreview]);

  useEffect(() => {
    return () => {
      if (clipboardNoticeTimerRef.current) {
        clearTimeout(clipboardNoticeTimerRef.current);
        clipboardNoticeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    loadHostContext();
    return () => {
      cleanupHelperPeer();
      cleanupRecipientMedia();
    };
  }, [loadHostContext, cleanupHelperPeer, cleanupRecipientMedia]);

  // Never-auto-acting pre-fill from cybershield://join link after explicit user confirmation
  useEffect(() => {
    if (!prefillJoinCode?.code) return;
    const raw = prefillJoinCode.code.trim();
    if (/^SUP-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(raw)) {
      setMode("recipient");
      setShowLegacyBox(true);
      setLegacyCodeInput(raw.toUpperCase());
      setVerifiedLegacyInvite(null);
      setSelectedSourceId("");
      setApprovalScamAck(false);
      setSasConfirmed(false);
      setRecipientError(null);
      return;
    }
    setMode("helper");
    setJoinInput(raw);
    setHelperError(null);
    setInviteScamAck(false);
    setApprovalScamAck(false);
    setSasConfirmed(false);
  }, [prefillJoinCode]);

  // Countdown timers
  useEffect(() => {
    const expiresAt = recipientSession?.expiresAt || v2Invite?.expiresAt;
    if (!expiresAt) {
      setRecipientRemainingSecs(0);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
      setRecipientRemainingSecs(diff);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [recipientSession?.expiresAt, v2Invite?.expiresAt]);

  useEffect(() => {
    const expiresAt = helperSession?.expiresAt || v2JoinInfo?.expiresAt;
    if (!expiresAt) {
      setHelperRemainingSecs(0);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
      setHelperRemainingSecs(diff);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [helperSession?.expiresAt, v2JoinInfo?.expiresAt]);

  // --- DataChannel Protocol Dispatchers ---
  const sendCtlJson = useCallback((obj: Record<string, any>) => {
    const dc = ctlChannelRef.current;
    if (dc && dc.readyState === "open") {
      dc.send(JSON.stringify(obj));
    }
  }, []);

  const sendV3InputOp = useCallback((op: SupportV3InputOp) => {
    const target = getRouteChannelForOp(op.op);
    const dc =
      target === "ptr"
        ? ptrChannelRef.current && ptrChannelRef.current.readyState === "open"
          ? ptrChannelRef.current
          : inpChannelRef.current && inpChannelRef.current.readyState === "open"
            ? inpChannelRef.current
            : ctlChannelRef.current
        : inpChannelRef.current && inpChannelRef.current.readyState === "open"
          ? inpChannelRef.current
          : ctlChannelRef.current;
    if (dc && dc.readyState === "open") {
      dc.send(JSON.stringify(op));
    }
  }, []);

  const releaseHeldHelperInputs = useCallback(
    (epochOverride?: number, sendOverWire = true) => {
      const epoch = Number.isInteger(Number(epochOverride))
        ? Number(epochOverride)
        : Number(helperSessionRef.current?.controlEpoch || 0);
      if (!sendOverWire || !helperSessionRef.current?.remoteControlAllowed || epoch < 1) {
        heldInputTrackerRef.current.clear();
        return;
      }
      const ops = heldInputTrackerRef.current.releaseAll(epoch);
      for (const releaseOp of ops) {
        sendV3InputOp(releaseOp);
      }
    },
    [sendV3InputOp]
  );

  const nextPtrSeq = useCallback(() => {
    const seq = ptrSeqOutRef.current;
    ptrSeqOutRef.current += 1;
    return seq;
  }, []);

  const nextInpSeq = useCallback(() => {
    const seq = inpSeqOutRef.current;
    inpSeqOutRef.current += 1;
    return seq;
  }, []);

  const nextLaserSeq = useCallback(() => {
    const seq = laserSeqOutRef.current;
    laserSeqOutRef.current += 1;
    return seq;
  }, []);

  const sendLaserOp = useCallback((op: SupportLaserOp) => {
    const dc =
      ptrChannelRef.current && ptrChannelRef.current.readyState === "open"
        ? ptrChannelRef.current
        : null;
    if (dc) {
      dc.send(JSON.stringify(op));
    }
  }, []);

  const sendLocalAuditWitness = useCallback(
    async (sessionId: string, timeoutMs = 250) => {
      if (!sessionId) return false;
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (!cy?.createSupportAuditWitness) return false;
      const dc = ctlChannelRef.current;
      if (!dc || dc.readyState !== "open") return false;
      try {
        const res = await Promise.race([
          cy.createSupportAuditWitness({ sessionId }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
        ]);
        if (res?.ok && res.receipt && ctlChannelRef.current?.readyState === "open") {
          ctlChannelRef.current.send(JSON.stringify(res.receipt));
          return true;
        }
      } catch (_) {}
      return false;
    },
    []
  );

  const getOrCreateTransferChannel = useCallback(
    (pc: RTCPeerConnection | null, xferIndex: number): RTCDataChannel | null => {
      const existing = xferChannelsRef.current.get(xferIndex);
      if (existing) return existing;
      if (!pc) return null;
      const spec = createTransferChannelSpec(xferIndex);
      const dc = pc.createDataChannel(spec.label, spec);
      dc.binaryType = "arraybuffer";
      xferChannelsRef.current.set(xferIndex, dc);
      return dc;
    },
    []
  );

  const pumpOutgoingChunks = useCallback(
    async (startIndex: number) => {
      const out = outgoingFileRef.current;
      if (!out || out.cancelled) return;
      const xferDc = xferChannelsRef.current.get(out.xferIndex);
      const dc =
        xferDc && xferDc.readyState === "open"
          ? xferDc
          : inpChannelRef.current && inpChannelRef.current.readyState === "open"
            ? inpChannelRef.current
            : ctlChannelRef.current;
      if (!dc || dc.readyState !== "open") return;

      dc.bufferedAmountLowThreshold = BUFFERED_LOW_THRESHOLD;
      const totalChunks = Math.ceil(out.bytes.length / CHUNK_SIZE);

      for (let idx = startIndex; idx < totalChunks; idx += 1) {
        if (out.cancelled || dc.readyState !== "open") return;
        if (dc.bufferedAmount > BUFFERED_LOW_THRESHOLD * 4) {
          await new Promise<void>((resolve) => {
            const onLow = () => {
              dc.removeEventListener("bufferedamountlow", onLow);
              resolve();
            };
            dc.addEventListener("bufferedamountlow", onLow);
            setTimeout(() => {
              dc.removeEventListener("bufferedamountlow", onLow);
              resolve();
            }, 500);
          });
        }
        const start = idx * CHUNK_SIZE;
        const slice = out.bytes.subarray(start, Math.min(out.bytes.length, start + CHUNK_SIZE));
        const frame = encodeChunkFrame(out.transferId, idx, slice);
        dc.send(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) as ArrayBuffer);

        const sentBytes = Math.min(out.bytes.length, start + slice.length);
        if (idx % 4 === 0 || idx === totalChunks - 1) {
          setActiveTransfer((prev) =>
            prev && prev.transferId === out.transferId
              ? {
                  ...prev,
                  transferredBytes: sentBytes,
                  status: idx === totalChunks - 1 ? "COMPLETED" : "TRANSFERRING",
                }
              : prev
          );
        }
      }
      sendCtlJson({ kind: "file-complete", transferId: out.transferId });
    },
    [sendCtlJson]
  );

  const finalizeIncomingAssembly = useCallback(async () => {
    const asm = incomingAssemblerRef.current;
    if (!asm || asm.cancelled) return;
    if (asm.receivedCount !== asm.totalChunks) {
      sendCtlJson({
        kind: "file-resume-req",
        transferId: asm.transferId,
        nextExpectedIndex: asm.chunks.findIndex((c) => !c),
      });
      return;
    }

    setActiveTransfer((prev) => (prev && prev.transferId === asm.transferId ? { ...prev, status: "SCANNING" } : prev));

    const joined = new Uint8Array(asm.totalSize);
    let offset = 0;
    for (const part of asm.chunks) {
      joined.set(part, offset);
      offset += part.length;
    }

    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (cy?.writeAndScanReceivedFile) {
      const scanRes = await cy.writeAndScanReceivedFile({
        savePath: asm.savePath,
        bytesBase64: uint8ToBase64(joined),
        expectedSha256: asm.expectedSha256,
        maxTransferMb,
      });

      if (!scanRes?.ok) {
        setActiveTransfer({
          transferId: asm.transferId,
          direction: "receive",
          name: asm.name,
          totalBytes: asm.totalSize,
          transferredBytes: asm.receivedBytes,
          status: "FAILED",
          error: scanRes?.error || "Verification failed",
        });
      } else {
        setActiveTransfer({
          transferId: asm.transferId,
          direction: "receive",
          name: asm.name,
          totalBytes: asm.totalSize,
          transferredBytes: asm.totalSize,
          status: "COMPLETED",
          savePath: scanRes.savePath,
          scanSummary: {
            sha256: scanRes.sha256,
            dangerousExtension: Boolean(scanRes.dangerousExtension),
            peClass: scanRes.peInfo?.isPe ? scanRes.peInfo.classification : "NON_PE",
            yaraCount: scanRes.contentInfo?.yaraMatches?.length || 0,
          },
        });
      }
    } else {
      const sha = await computeSha256Hex(joined);
      setActiveTransfer({
        transferId: asm.transferId,
        direction: "receive",
        name: asm.name,
        totalBytes: asm.totalSize,
        transferredBytes: asm.totalSize,
        status: sha === asm.expectedSha256 ? "COMPLETED" : "FAILED",
        error: sha === asm.expectedSha256 ? undefined : "SHA-256 verification failed",
      });
    }
    incomingAssemblerRef.current = null;
  }, [maxTransferMb, sendCtlJson]);

  const handleIncomingBinaryChunk = useCallback(
    async (buf: ArrayBuffer) => {
      const asm = incomingAssemblerRef.current;
      if (!asm || asm.cancelled) return;
      try {
        const { transferId, chunkIndex, payload } = decodeChunkFrame(buf);
        if (transferId !== asm.transferId) return;
        if (chunkIndex < 0 || chunkIndex >= asm.totalChunks) return;
        if (!asm.chunks[chunkIndex]) {
          asm.chunks[chunkIndex] = payload;
          asm.receivedCount += 1;
          asm.receivedBytes += payload.length;
        }
        if (asm.receivedCount % 4 === 0 || asm.receivedCount === asm.totalChunks) {
          setActiveTransfer((prev) =>
            prev && prev.transferId === asm.transferId
              ? { ...prev, transferredBytes: asm.receivedBytes, status: "TRANSFERRING" }
              : prev
          );
        }
        if (asm.receivedCount === asm.totalChunks) {
          await finalizeIncomingAssembly();
        }
      } catch (_) {}
    },
    [finalizeIncomingAssembly]
  );

  const attachTransferChannelHandlers = useCallback(
    (dc: RTCDataChannel) => {
      dc.binaryType = "arraybuffer";
      dc.onmessage = async (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          await handleIncomingBinaryChunk(ev.data);
        }
      };
    },
    [handleIncomingBinaryChunk]
  );

  const handleControlChannelJson = useCallback(
    async (msg: Record<string, any>, role: SupportTabMode) => {
      if (msg.kind === "chat") {
        setChatMessages((prev) => [
          ...prev,
          {
            id: typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${prev.length}`,
            sender: msg.sender || "Peer",
            text: msg.text,
            time: new Date().toLocaleTimeString(),
          },
        ]);
      } else if (
        (msg.kind === "control-state" || msg.type === "control-state" || msg.kind === "control-consent") &&
        role === "helper"
      ) {
        const nextAllowed = Boolean(msg.allowed);
        const nextEpoch = Number.isInteger(Number(msg.controlEpoch))
          ? Number(msg.controlEpoch)
          : helperSessionRef.current?.controlEpoch || 0;
        if (!nextAllowed) {
          heldInputTrackerRef.current.clear();
          ptrSeqOutRef.current = 1;
          inpSeqOutRef.current = 1;
        }
        if (msg.reason === "RATE_CAP_EXCEEDED") {
          setRateCapNotice(RATE_CAP_REVOKED_NOTICE);
        } else if (nextAllowed) {
          setRateCapNotice(null);
        }
        if (msg.activeDisplayId !== undefined || msg.activeDisplayLabel !== undefined || msg.displayDisconnected !== undefined) {
          setHelperSharedDisplay({
            displayId: msg.activeDisplayId ? String(msg.activeDisplayId) : null,
            label: msg.activeDisplayLabel ? String(msg.activeDisplayLabel) : null,
            disconnected: Boolean(msg.displayDisconnected),
          });
        }
        setHelperSession((prev) =>
          prev
            ? {
                ...prev,
                remoteControlAllowed: nextAllowed,
                controlEpoch: nextEpoch,
              }
            : null
        );
      } else if ((msg.type === "control-pause" || msg.kind === "control-pause") && role === "helper") {
        const paused = Boolean(msg.paused);
        if (paused) {
          heldInputTrackerRef.current.clear();
        }
        setControlPauseState({
          paused,
          reason: msg.reason ? String(msg.reason) : null,
          message: msg.message ? String(msg.message) : paused ? CONTROL_PAUSE_BANNER : null,
        });
      } else if (msg.op === "laser" && role === "recipient") {
        if (!recipientSessionRef.current || recipientSessionRef.current.state !== "ACTIVE_VIEW_ONLY") {
          return;
        }
        if (!isValidLaserPointerOp(msg)) return;
        if (!laserSeqFilterRef.current.accept(msg.s)) return;
        setRecipientLaser({
          x: msg.x,
          y: msg.y,
          pulse: Boolean(msg.pulse),
          displayId: msg.d || activeSharedDisplayRef.current?.displayId || null,
          seq: msg.s,
          updatedAt: Date.now(),
        });
      } else if (msg.kind === "clipboard-push" || msg.type === "clipboard-push") {
        const hasActiveSession =
          role === "recipient"
            ? recipientSessionRef.current?.state === "ACTIVE_VIEW_ONLY"
            : helperSessionRef.current?.state === "ACTIVE_VIEW_ONLY";
        if (!hasActiveSession) return;
        const offer = parseIncomingClipboardOffer(msg, role === "recipient" ? "helper" : "recipient");
        if (offer) {
          setPendingClipboardOffer(offer);
        }
      } else if (msg.type === "AUDIT_WITNESS") {
        const activeSid =
          role === "recipient" ? recipientSessionRef.current?.sessionId : helperSessionRef.current?.sessionId;
        if (!activeSid) return;
        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
        if (cy?.recordSupportPeerAuditWitness) {
          const wRes = await cy.recordSupportPeerAuditWitness({
            sessionId: activeSid,
            receipt: msg,
          }).catch(() => null);
          if (wRes?.ok) {
            loadHostContext();
          }
        }
      } else if (
        role === "recipient" &&
        (msg.op === "mv" || msg.op === "btn" || msg.op === "wh" || msg.op === "key" || msg.op === "txt")
      ) {
        const activeRec = recipientSessionRef.current;
        if (!activeRec || activeRec.state !== "ACTIVE_VIEW_ONLY" || !activeRec.remoteControlAllowed) {
          return;
        }
        const opEpoch = Number.isInteger(Number(msg.e)) ? Number(msg.e) : activeRec.controlEpoch;
        if (msg.op === "mv") {
          if (!ptrSeqFilterRef.current.accept(msg.s, activeRec.controlEpoch)) {
            return;
          }
        }
        const sharedId = activeSharedDisplayRef.current?.displayId || undefined;
        const v3Payload =
          msg.op === "mv" || msg.op === "btn" || msg.op === "wh"
            ? { ...msg, d: msg.d || sharedId, e: opEpoch, sessionId: activeRec.sessionId, targetToken: activeRec.targetToken }
            : { ...msg, e: opEpoch, sessionId: activeRec.sessionId, targetToken: activeRec.targetToken };

        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
        if (cy?.injectSupportInput) {
          const injRes = await cy.injectSupportInput(v3Payload);
          if (injRes?.dropped) {
            if (injRes.reason === "DISPLAY_NOT_FOUND") {
              setActiveSharedDisplay((prev) => (prev ? { ...prev, disconnected: true } : prev));
            }
            setInputBlockNotice(translateSupportError(injRes.reason || injRes.error, "Input blocked by safety lock"));
          }
        }
      } else if ((msg.type === "quality-preset" || msg.kind === "quality-preset") && role === "recipient") {
        if (!isValidVideoQualityPreset(msg.preset)) return;
        const { state: nextAdapt } = applyPresetToAdaptiveState(streamAdaptStateRef.current, msg.preset);
        streamAdaptStateRef.current = nextAdapt;
        setStreamAdaptState(nextAdapt);
        const presetSpec = VIDEO_QUALITY_PRESETS[nextAdapt.preset];
        await applyVideoSenderQuality({
          sender: videoSenderRef.current,
          track: videoTrackRef.current,
          preset: presetSpec,
          bitrateKbps: nextAdapt.currentBitrateKbps,
          maxFps: nextAdapt.currentMaxFps,
        });
        sendCtlJson({
          kind: "quality-state",
          type: "quality-state",
          preset: nextAdapt.preset,
          activeBitrateKbps: nextAdapt.currentBitrateKbps,
          activeMaxFps: nextAdapt.currentMaxFps,
          adapted: nextAdapt.adapted,
        });
      } else if ((msg.type === "quality-state" || msg.kind === "quality-state") && role === "helper") {
        if (!isValidVideoQualityPreset(msg.preset)) return;
        const presetSpec = VIDEO_QUALITY_PRESETS[msg.preset];
        const nextBitrate = Number.isFinite(Number(msg.activeBitrateKbps))
          ? Number(msg.activeBitrateKbps)
          : presetSpec.maxBitrateKbps;
        const nextFps = Number.isFinite(Number(msg.activeMaxFps))
          ? Number(msg.activeMaxFps)
          : presetSpec.targetFps;
        const nextAdapt: StreamAdaptationState = {
          preset: msg.preset,
          currentBitrateKbps: nextBitrate,
          currentMaxFps: nextFps,
          badStreak: 0,
          goodStreak: 0,
          lastChangeAtMs: Date.now(),
          adapted: Boolean(msg.adapted),
        };
        streamAdaptStateRef.current = nextAdapt;
        setStreamAdaptState(nextAdapt);
      } else if ((msg.type === "ice-restart-request" || msg.kind === "ice-restart-request") && role === "recipient") {
        if (recipientSessionRef.current?.state === "ACTIVE_VIEW_ONLY" && targetPcRef.current) {
          const curReconn = reconnectStateRef.current;
          if (curReconn.status !== "exhausted") {
            const nextAttempt = curReconn.status === "reconnecting" ? curReconn.attempt : 1;
            if (curReconn.status !== "reconnecting") {
              const nextState: SupportReconnectState = {
                ...curReconn,
                status: "reconnecting",
                attempt: 1,
                graceDeadlineMs: null,
                startedAtMs: curReconn.startedAtMs ?? Date.now(),
                lastAttemptAtMs: Date.now(),
                nextDelayMs: 1000,
                lastReason: "Peer requested ICE restart",
              };
              reconnectStateRef.current = nextState;
              setReconnectState(nextState);
            }
            await executeHostIceRestartRef.current(nextAttempt);
          }
        }
      } else if (msg.kind === "file-offer") {
        const xIdx = Number.isInteger(Number(msg.xferIndex)) ? Number(msg.xferIndex) : 0;
        const pc = role === "recipient" ? targetPcRef.current : helperPcRef.current;
        const xDc = getOrCreateTransferChannel(pc, xIdx);
        if (xDc) attachTransferChannelHandlers(xDc);
        setPendingOffer({
          transferId: String(msg.transferId),
          xferIndex: xIdx,
          name: String(msg.name || "file"),
          size: Number(msg.size) || 0,
          mimeType: String(msg.mimeType || "application/octet-stream"),
          sha256: String(msg.sha256 || ""),
          totalChunks: Number(msg.totalChunks) || 1,
          dangerous: isDangerousFilename(String(msg.name || "")),
        });
      } else if (msg.kind === "file-accept") {
        if (outgoingFileRef.current?.transferId === msg.transferId) {
          setActiveTransfer((prev) => (prev ? { ...prev, status: "TRANSFERRING" } : null));
          pumpOutgoingChunks(Number(msg.startIndex) || 0);
        }
      } else if (msg.kind === "file-resume-req") {
        if (outgoingFileRef.current?.transferId === msg.transferId) {
          pumpOutgoingChunks(Math.max(0, Number(msg.nextExpectedIndex) || 0));
        }
      } else if (msg.kind === "file-decline" || msg.kind === "file-cancel") {
        const outgoing = outgoingFileRef.current;
        if (outgoing && outgoing.transferId === msg.transferId) {
          outgoing.cancelled = true;
          outgoingFileRef.current = null;
        }
        const incoming = incomingAssemblerRef.current;
        if (incoming && incoming.transferId === msg.transferId) {
          incoming.cancelled = true;
          incomingAssemblerRef.current = null;
        }
        setPendingOffer((p) => (p?.transferId === msg.transferId ? null : p));
        setActiveTransfer((prev) =>
          prev && prev.transferId === msg.transferId
            ? { ...prev, status: msg.kind === "file-decline" ? "DECLINED" : "CANCELLED" }
            : prev
        );
      } else if (msg.kind === "file-complete") {
        await finalizeIncomingAssembly();
      }
    },
    [attachTransferChannelHandlers, finalizeIncomingAssembly, getOrCreateTransferChannel, loadHostContext, pumpOutgoingChunks, sendCtlJson]
  );

  const attachNegotiatedChannels = useCallback(
    (pc: RTCPeerConnection, role: SupportTabMode) => {
      const ctl = pc.createDataChannel(SUPPORT_DATA_CHANNELS.ctl.label, SUPPORT_DATA_CHANNELS.ctl);
      const ptr = pc.createDataChannel(SUPPORT_DATA_CHANNELS.ptr.label, SUPPORT_DATA_CHANNELS.ptr);
      const inp = pc.createDataChannel(SUPPORT_DATA_CHANNELS.inp.label, SUPPORT_DATA_CHANNELS.inp);

      [ctl, ptr, inp].forEach((dc) => {
        dc.binaryType = "arraybuffer";
        dc.onmessage = async (ev) => {
          if (ev.data instanceof ArrayBuffer) {
            await handleIncomingBinaryChunk(ev.data);
            return;
          }
          try {
            const parsed = JSON.parse(String(ev.data || "{}"));
            await handleControlChannelJson(parsed, role);
          } catch (_) {}
        };
      });

      ctl.onopen = () => {
        if (role === "helper") {
          const activeHelp = helperSessionRef.current;
          if (activeHelp?.sessionId) {
            sendLocalAuditWitness(activeHelp.sessionId, 250).catch(() => {});
          }
          return;
        }
        if (role !== "recipient") return;
        const activeRec = recipientSessionRef.current;
        const disp = activeSharedDisplayRef.current;
        if (activeRec && ctl.readyState === "open") {
          ctl.send(
            JSON.stringify({
              kind: "control-state",
              type: "control-state",
              allowed: activeRec.remoteControlAllowed,
              controlEpoch: activeRec.controlEpoch,
              activeDisplayId: disp?.displayId || null,
              activeDisplayLabel: disp?.label || null,
              displayDisconnected: Boolean(disp?.disconnected),
            })
          );
          const qSnap = streamAdaptStateRef.current;
          ctl.send(
            JSON.stringify({
              kind: "quality-state",
              type: "quality-state",
              preset: qSnap.preset,
              activeBitrateKbps: qSnap.currentBitrateKbps,
              activeMaxFps: qSnap.currentMaxFps,
              adapted: qSnap.adapted,
            })
          );
          const pauseSnap = controlPauseStateRef.current;
          if (pauseSnap?.paused) {
            ctl.send(
              JSON.stringify({
                kind: "control-pause",
                type: "control-pause",
                paused: true,
                reason: pauseSnap.reason,
                message: pauseSnap.message || CONTROL_PAUSE_BANNER,
              })
            );
          }
          sendLocalAuditWitness(activeRec.sessionId, 250).catch(() => {});
        }
      };

      ctlChannelRef.current = ctl;
      ptrChannelRef.current = ptr;
      inpChannelRef.current = inp;
      return { ctl, ptr, inp };
    },
    [handleControlChannelJson, handleIncomingBinaryChunk, sendLocalAuditWitness]
  );

  const attachLegacyDataChannel = useCallback(
    (dc: RTCDataChannel, role: SupportTabMode) => {
      ctlChannelRef.current = dc;
      dc.binaryType = "arraybuffer";
      dc.onmessage = async (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          await handleIncomingBinaryChunk(ev.data);
          return;
        }
        try {
          const parsed = JSON.parse(String(ev.data || "{}"));
          await handleControlChannelJson(parsed, role);
        } catch (_) {}
      };
    },
    [handleControlChannelJson, handleIncomingBinaryChunk]
  );

  const loadCaptureSources = useCallback(async () => {
    setIsLoadingSources(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const [sources, displays] = await Promise.all([
        cy?.getSupportCaptureSources
          ? cy.getSupportCaptureSources()
          : fetch("/api/support/sources").then((r) => r.json()),
        cy?.getSupportDisplays ? cy.getSupportDisplays() : Promise.resolve([]),
      ]);
      setCaptureSources(Array.isArray(sources) ? sources : []);
      if (Array.isArray(displays)) {
        setHostDisplays(displays);
      }
    } catch (err: any) {
      setRecipientError(translateSupportError(err?.message));
    } finally {
      setIsLoadingSources(false);
    }
  }, []);

  // Poll pc.getStats() during active session for plain-language Connection Path Badge & SQLite icePath sync
  useEffect(() => {
    const pc = mode === "helper" ? helperPcRef.current : targetPcRef.current;
    const activeSid =
      mode === "helper"
        ? helperSession?.state === "ACTIVE_VIEW_ONLY"
          ? helperSession.sessionId
          : null
        : recipientSession?.state === "ACTIVE_VIEW_ONLY"
          ? recipientSession.sessionId
          : null;
    if (!pc || !activeSid) return;

    const pollStats = async () => {
      try {
        const stats = await pc.getStats();
        const classified = classifyIceConnectionPath(stats);
        const extracted = extractLiveStreamMetrics(stats, mode, streamStatsSnapshotRef.current);
        streamStatsSnapshotRef.current = extracted.nextSnapshot;

        let activeAdapt = streamAdaptStateRef.current;
        if (mode === "recipient") {
          const adaptRes = evaluateStreamAdaptation(activeAdapt, extracted.metrics);
          activeAdapt = adaptRes.state;
          streamAdaptStateRef.current = activeAdapt;
          setStreamAdaptState(activeAdapt);
          if (adaptRes.changed) {
            await applyVideoSenderQuality({
              sender: videoSenderRef.current,
              track: videoTrackRef.current,
              preset: VIDEO_QUALITY_PRESETS[activeAdapt.preset],
              bitrateKbps: activeAdapt.currentBitrateKbps,
              maxFps: activeAdapt.currentMaxFps,
            });
            sendCtlJson({
              kind: "quality-state",
              type: "quality-state",
              preset: activeAdapt.preset,
              activeBitrateKbps: activeAdapt.currentBitrateKbps,
              activeMaxFps: activeAdapt.currentMaxFps,
              adapted: activeAdapt.adapted,
            });
          }
        }

        const graded = classifyStreamHealthGrade({
          packetLossPct: extracted.metrics.packetLossPct,
          rttMs: extracted.metrics.rttMs,
          qualityLimitationReason: extracted.metrics.qualityLimitationReason,
          adapted: activeAdapt.adapted,
        });
        const finalMetrics: LiveStreamMetrics = {
          ...extracted.metrics,
          grade: graded.grade,
          gradeLabel: graded.gradeLabel,
        };
        setLiveStreamMetrics(finalMetrics);

        setIceDiag({
          ...classified,
          rttMs: finalMetrics.rttMs,
          bitrateKbps: finalMetrics.bitrateKbps,
        });

        if (classified.path !== "connecting" && lastSyncedIcePathRef.current !== classified.path) {
          lastSyncedIcePathRef.current = classified.path;
          const mappedIce =
            classified.path === "relayed" ? "relay" : classified.path === "direct-lan" ? "host" : "srflx";
          const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
          cy?.updateSupportIcePath?.({ sessionId: activeSid, icePath: mappedIce }).catch(() => {});
        }
      } catch (_) {}
    };

    pollStats();
    const timer = setInterval(pollStats, 2500);
    return () => clearInterval(timer);
  }, [mode, helperSession?.state, helperSession?.sessionId, recipientSession?.state, recipientSession?.sessionId, helperVideoConnected, sendCtlJson]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const executeHostIceRestart = useCallback(
    async (attempt: number) => {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const activeRec = recipientSessionRef.current;
      const pc = targetPcRef.current;
      if (!activeRec || activeRec.state !== "ACTIVE_VIEW_ONLY" || !pc) return;

      try {
        await cy?.releaseAllSupportInput?.({ reason: "ICE_RECONNECTING" }).catch(() => {});
        await cy?.recordSupportReconnectEvent?.({
          sessionId: activeRec.sessionId,
          outcome: "attempt",
          attempt,
          reason: `ICE restart attempt ${attempt}`,
        }).catch(() => {});

        if (activeRec.transport === "relay" && !activeRec.isLegacy) {
          await cy?.resumeV2Signaling?.({ sessionId: activeRec.sessionId }).catch(() => {});
          if (cy?.fetchSupportV2Turn && typeof pc.setConfiguration === "function") {
            try {
              const turnRes = await cy.fetchSupportV2Turn({ sessionId: activeRec.sessionId });
              if (turnRes?.ok && Array.isArray(turnRes.iceServers) && turnRes.iceServers.length > 0) {
                pc.setConfiguration(
                  buildRtcConfiguration({
                    iceServers: [...turnRes.iceServers, ...iceServers],
                    privacyRelayOnly: Boolean(v2InviteRef.current?.privacyRelayOnly),
                  })
                );
              }
            } catch (_) {}
          }
        }

        if (typeof pc.createOffer === "function") {
          const restartOffer = await pc.createOffer({ iceRestart: true });
          await pc.setLocalDescription(restartOffer);
          if (restartOffer.sdp && !activeRec.isLegacy && cy?.sendSupportV2Signal) {
            await cy.sendSupportV2Signal({
              sessionId: activeRec.sessionId,
              type: "offer",
              stage: "media",
              sdp: restartOffer.sdp,
            });
          }
        }
      } catch (_) {}
    },
    [iceServers]
  );

  executeHostIceRestartRef.current = executeHostIceRestart;

  const runReconnectAction = useCallback(
    async (role: SupportTabMode, pc: RTCPeerConnection, nextState: SupportReconnectState, action: string) => {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const activeSid =
        role === "recipient"
          ? recipientSessionRef.current?.sessionId
          : helperSessionRef.current?.sessionId;

      if (action === "CANCEL_GRACE") {
        clearReconnectTimer();
        reconnectStateRef.current = nextState;
        setReconnectState(nextState);
        return;
      }

      if (action === "SCHEDULE_GRACE") {
        clearReconnectTimer();
        reconnectStateRef.current = nextState;
        setReconnectState(nextState);
        reconnectTimerRef.current = setTimeout(() => {
          const stepped = advanceReconnectTimer(reconnectStateRef.current, Date.now());
          runReconnectAction(role, pc, stepped.state, stepped.action);
        }, RECONNECT_GRACE_DELAY_MS);
        return;
      }

      if (action === "TRIGGER_ICE_RESTART") {
        clearReconnectTimer();
        reconnectStateRef.current = nextState;
        setReconnectState(nextState);

        if (role === "recipient") {
          await executeHostIceRestart(nextState.attempt);
        } else {
          heldInputTrackerRef.current.clear();
          if (activeSid) {
            await cy?.recordSupportReconnectEvent?.({
              sessionId: activeSid,
              outcome: "attempt",
              attempt: nextState.attempt,
              reason: `Helper detected interruption (attempt ${nextState.attempt})`,
            }).catch(() => {});
            if (helperSessionRef.current?.transport === "relay") {
              await cy?.resumeV2Signaling?.({ sessionId: activeSid }).catch(() => {});
            }
          }
          sendCtlJson({ kind: "ice-restart-request", type: "ice-restart-request", attempt: nextState.attempt });
        }

        const waitMs = Math.max(1500, Number(nextState.nextDelayMs || 2500) + 4000);
        reconnectTimerRef.current = setTimeout(() => {
          const cur = reconnectStateRef.current;
          if (cur.status !== "reconnecting") return;
          const stepped = advanceReconnectTimer(cur, Date.now());
          runReconnectAction(role, pc, stepped.state, stepped.action);
        }, waitMs);
        return;
      }

      if (action === "RECOVERED") {
        clearReconnectTimer();
        const prevAttempt = reconnectStateRef.current.attempt || 1;
        reconnectStateRef.current = nextState;
        setReconnectState(nextState);
        if (role === "recipient") {
          const activeRec = recipientSessionRef.current;
          if (activeRec && activeRec.state === "ACTIVE_VIEW_ONLY") {
            const disp = activeSharedDisplayRef.current;
            const qSnap = streamAdaptStateRef.current;
            sendCtlJson({
              kind: "control-state",
              type: "control-state",
              allowed: activeRec.remoteControlAllowed,
              controlEpoch: activeRec.controlEpoch,
              activeDisplayId: disp?.displayId || null,
              activeDisplayLabel: disp?.label || null,
              displayDisconnected: Boolean(disp?.disconnected),
            });
            sendCtlJson({
              kind: "quality-state",
              type: "quality-state",
              preset: qSnap.preset,
              activeBitrateKbps: qSnap.currentBitrateKbps,
              activeMaxFps: qSnap.currentMaxFps,
              adapted: qSnap.adapted,
            });
            await cy?.recordSupportReconnectEvent?.({
              sessionId: activeRec.sessionId,
              outcome: "reconnected",
              attempt: prevAttempt,
              reason: `Recovered connection after attempt ${prevAttempt}`,
            }).catch(() => {});
          }
        } else if (activeSid) {
          await cy?.recordSupportReconnectEvent?.({
            sessionId: activeSid,
            outcome: "reconnected",
            attempt: prevAttempt,
            reason: `Helper connection recovered after attempt ${prevAttempt}`,
          }).catch(() => {});
        }
        return;
      }

      if (action === "TEARDOWN_SESSION") {
        clearReconnectTimer();
        reconnectStateRef.current = nextState;
        setReconnectState(nextState);
        if (activeSid) {
          await cy?.recordSupportReconnectEvent?.({
            sessionId: activeSid,
            outcome: "failed",
            attempt: nextState.attempt,
            reason: "Exhausted max reconnect attempts",
          }).catch(() => {});
        }
        if (role === "recipient") {
          await stopRecipientSharingRef.current(RECONNECT_EXHAUSTED_NOTICE);
          setReconnectExhaustedNotice(RECONNECT_EXHAUSTED_NOTICE);
        } else {
          await endHelperSessionRef.current();
          setReconnectExhaustedNotice(RECONNECT_EXHAUSTED_NOTICE);
        }
      }
    },
    [clearReconnectTimer, executeHostIceRestart, sendCtlJson]
  );

  const attachPeerReconnectListeners = useCallback(
    (pc: RTCPeerConnection, role: SupportTabMode) => {
      const handleIceChange = () => {
        const isActive =
          role === "recipient"
            ? recipientSessionRef.current?.state === "ACTIVE_VIEW_ONLY"
            : helperSessionRef.current?.state === "ACTIVE_VIEW_ONLY";
        if (!isActive) return;

        const { state: nextState, action } = evaluateIceStateTransition(reconnectStateRef.current, {
          iceConnectionState: pc.iceConnectionState,
          connectionState: pc.connectionState,
          nowMs: Date.now(),
        });
        if (action !== "NONE") {
          runReconnectAction(role, pc, nextState, action);
        }
      };

      pc.oniceconnectionstatechange = handleIceChange;
      pc.onconnectionstatechange = handleIceChange;
    },
    [runReconnectAction]
  );

  // --- Stage 1/2 v2 Push Event Handler (`support:v2-event`) ---
  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.onSupportV2Event) return;

    const finalizeChannelBinding = async (
      role: SupportTabMode,
      sessionId: string,
      remoteSdp: string,
      hello: any
    ) => {
      const helloRes = await cy.processSupportPeerHello({ sessionId, remoteSdp, hello });
      if (!helloRes?.ok) {
        const msg = translateSupportError(helloRes?.code || helloRes?.error);
        if (role === "recipient") {
          setRecipientError(msg);
          setRecipientBinding({ status: "failed", error: msg });
        } else {
          setHelperError(msg);
          setHelperBinding({ status: "failed", error: msg });
        }
      }
    };

    const off = cy.onSupportV2Event(async (evt: any) => {
      if (!evt || !evt.sessionId) return;
      const curInvite = v2InviteRef.current;
      const curJoin = v2JoinRef.current;

      // HOST / RECIPIENT v2 events
      if (curInvite && evt.sessionId === curInvite.sessionId) {
        if (evt.event === "peer_joined") {
          setPeerDisplayName(String(evt.displayName || "Remote Helper"));
          setPeerConnectedVia(evt.transport === "lan" ? "lan" : "relay");
          setRecipientBinding({ status: "negotiating" });
          loadCaptureSources();

          // Stage 1: create data-only RTCPeerConnection (zero video/audio tracks!)
          if (!targetPcRef.current) {
            const pc = new RTCPeerConnection(
              buildRtcConfiguration({
                iceServers,
                privacyRelayOnly: Boolean(curInvite.privacyRelayOnly),
              })
            );
            targetPcRef.current = pc;
            attachNegotiatedChannels(pc, "recipient");
            attachPeerReconnectListeners(pc, "recipient");

            pc.onicecandidate = async (ev) => {
              if (ev.candidate) {
                await cy.sendSupportV2Signal({
                  sessionId: curInvite.sessionId,
                  type: "ice",
                  candidate: ev.candidate.toJSON(),
                });
              }
            };

            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            if (offer.sdp) {
              await cy.beginSupportChannelBinding({
                sessionId: curInvite.sessionId,
                localSdp: offer.sdp,
              });
              await cy.sendSupportV2Signal({
                sessionId: curInvite.sessionId,
                type: "offer",
                stage: "binding",
                sdp: offer.sdp,
              });
            }
          }
          return;
        }

        if (evt.event === "signal" && evt.frame) {
          const frame = evt.frame;
          const pc = targetPcRef.current;
          if (frame.type === "answer" && frame.sdp && pc) {
            await pc.setRemoteDescription(new RTCSessionDescription({ type: "answer", sdp: frame.sdp })).catch(() => {});
            if (frame.stage === "binding" || !recipientSessionRef.current) {
              recipientPeerSdpRef.current = frame.sdp;
              if (recipientPeerHelloRef.current) {
                await finalizeChannelBinding("recipient", curInvite.sessionId, frame.sdp, recipientPeerHelloRef.current);
              }
            }
          } else if (frame.kind === "channel_hello") {
            if (frame.sdp) recipientPeerSdpRef.current = frame.sdp;
            if (frame.payload?.hello) recipientPeerHelloRef.current = frame.payload.hello;
            if (recipientPeerSdpRef.current && recipientPeerHelloRef.current) {
              await finalizeChannelBinding(
                "recipient",
                curInvite.sessionId,
                recipientPeerSdpRef.current,
                recipientPeerHelloRef.current
              );
            }
          } else if (frame.kind === "channel_auth" && frame.payload?.auth) {
            const authRes = await cy.processSupportPeerHelloAuth({
              sessionId: curInvite.sessionId,
              auth: frame.payload.auth,
            });
            if (!authRes?.ok || authRes?.aborted) {
              const errMsg = translateSupportError(authRes?.code || authRes?.error);
              cleanupRecipientMedia();
              setV2Invite(null);
              setPeerConnectedVia(null);
              setPeerDisplayName(null);
              setRecipientBinding({ status: "failed", error: errMsg });
              setRecipientError(errMsg);
              loadHostContext();
            } else {
              setRecipientBinding({
                status: "verified",
                mode: authRes.mode,
                autoVerified: Boolean(authRes.autoVerified),
                requiresSasConfirmation: Boolean(authRes.requiresSasConfirmation),
                sasFormatted: authRes.sas?.formatted || null,
              });
            }
          } else if (frame.type === "ice" && frame.candidate && pc) {
            await pc.addIceCandidate(new RTCIceCandidate(frame.candidate)).catch(() => {});
          }
          return;
        }

        if (
          evt.event === "signaling-reconnecting" ||
          evt.event === "signaling-resumed" ||
          evt.event === "signaling-reconnect-failed"
        ) {
          if (evt.event === "signaling-reconnect-failed" && !recipientSessionRef.current) {
            cleanupRecipientMedia();
            setRecipientError(
              translateSupportError(evt.error, "Signaling connection was lost. Please create a new help invite.")
            );
            setV2Invite(null);
            setPeerConnectedVia(null);
            setPeerDisplayName(null);
          }
          return;
        }

        if (evt.event === "room_burned" || evt.event === "auth_fail" || evt.event === "tls_pin_mismatch" || evt.event === "bye") {
          const codeMap: Record<string, string> = {
            room_burned: "ROOM_BURNED",
            auth_fail: "CHANNEL_BINDING_FAILED",
            tls_pin_mismatch: "TLS_PIN_MISMATCH",
            bye: "Ended by peer",
          };
          cleanupRecipientMedia();
          setV2Invite(null);
          setPeerConnectedVia(null);
          setPeerDisplayName(null);
          setRecipientSession(null);
          setApprovalScamAck(false);
          setSasConfirmed(false);
          if (evt.event !== "bye") {
            setRecipientError(translateSupportError(codeMap[evt.event] || evt.error));
          }
          loadHostContext();
        }
        return;
      }

      // HELPER v2 events
      if (curJoin && evt.sessionId === curJoin.sessionId) {
        if (evt.event === "signal" && evt.frame) {
          const frame = evt.frame;
          const pc = helperPcRef.current;

          if (frame.type === "offer" && frame.kind === "session_approved") {
            setHelperSession((prev) =>
              prev ? { ...prev, state: "ACTIVE_VIEW_ONLY", approvedAt: frame.payload?.approvedAt } as any : null
            );
            loadHostContext();
            return;
          }

          if (frame.type === "offer" && frame.sdp && pc) {
            await pc.setRemoteDescription(new RTCSessionDescription({ type: "offer", sdp: frame.sdp })).catch(() => {});
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            if (frame.stage === "binding" || !helperSessionRef.current || helperSessionRef.current.state !== "ACTIVE_VIEW_ONLY") {
              helperPeerSdpRef.current = frame.sdp;
              if (answer.sdp) {
                await cy.beginSupportChannelBinding({
                  sessionId: curJoin.sessionId,
                  localSdp: answer.sdp,
                });
                await cy.sendSupportV2Signal({
                  sessionId: curJoin.sessionId,
                  type: "answer",
                  stage: "binding",
                  sdp: answer.sdp,
                });
              }
              if (helperPeerSdpRef.current && helperPeerHelloRef.current) {
                await finalizeChannelBinding("helper", curJoin.sessionId, helperPeerSdpRef.current, helperPeerHelloRef.current);
              }
            } else if (answer.sdp) {
              await cy.sendSupportV2Signal({
                sessionId: curJoin.sessionId,
                type: "answer",
                stage: "media",
                sdp: answer.sdp,
              });
            }
          } else if (frame.kind === "channel_hello") {
            if (frame.sdp) helperPeerSdpRef.current = frame.sdp;
            if (frame.payload?.hello) helperPeerHelloRef.current = frame.payload.hello;
            if (helperPeerSdpRef.current && helperPeerHelloRef.current) {
              await finalizeChannelBinding(
                "helper",
                curJoin.sessionId,
                helperPeerSdpRef.current,
                helperPeerHelloRef.current
              );
            }
          } else if (frame.kind === "channel_auth" && frame.payload?.auth) {
            const authRes = await cy.processSupportPeerHelloAuth({
              sessionId: curJoin.sessionId,
              auth: frame.payload.auth,
            });
            if (!authRes?.ok || authRes?.aborted) {
              const errMsg = translateSupportError(authRes?.code || authRes?.error);
              cleanupHelperPeer();
              setV2JoinInfo(null);
              setHelperSession(null);
              setHelperBinding({ status: "failed", error: errMsg });
              setHelperError(errMsg);
              loadHostContext();
            } else {
              setHelperBinding({
                status: "verified",
                mode: authRes.mode,
                autoVerified: Boolean(authRes.autoVerified),
                requiresSasConfirmation: Boolean(authRes.requiresSasConfirmation),
                sasFormatted: authRes.sas?.formatted || null,
              });
            }
          } else if (frame.type === "ice" && frame.candidate && pc) {
            await pc.addIceCandidate(new RTCIceCandidate(frame.candidate)).catch(() => {});
          }
          return;
        }

        if (
          evt.event === "signaling-reconnecting" ||
          evt.event === "signaling-resumed" ||
          evt.event === "signaling-reconnect-failed"
        ) {
          if (
            evt.event === "signaling-reconnect-failed" &&
            (!helperSessionRef.current || helperSessionRef.current.state !== "ACTIVE_VIEW_ONLY")
          ) {
            cleanupHelperPeer();
            setV2JoinInfo(null);
            setHelperSession(null);
            setHelperError(
              translateSupportError(evt.error, "Signaling connection was lost. Ask for a new help invite.")
            );
          }
          return;
        }

        if (evt.event === "room_burned" || evt.event === "auth_fail" || evt.event === "tls_pin_mismatch" || evt.event === "bye") {
          const codeMap: Record<string, string> = {
            room_burned: "ROOM_BURNED",
            auth_fail: "CHANNEL_BINDING_FAILED",
            tls_pin_mismatch: "TLS_PIN_MISMATCH",
            bye: "Session ended by the other person",
          };
          cleanupHelperPeer();
          setV2JoinInfo(null);
          setHelperSession(null);
          if (evt.event !== "bye") {
            setHelperError(translateSupportError(codeMap[evt.event] || evt.error));
          }
          loadHostContext();
        }
      }
    });

    return () => {
      off?.();
    };
  }, [
    attachNegotiatedChannels,
    attachPeerReconnectListeners,
    cleanupHelperPeer,
    cleanupRecipientMedia,
    iceServers,
    loadCaptureSources,
    loadHostContext,
  ]);

  // --- Legacy SUP-* Polling Loop (kept for backwards compatibility with legacy direct LAN codes) ---
  useEffect(() => {
    if (!recipientSession || !recipientSession.isLegacy || recipientSession.state !== "ACTIVE_VIEW_ONLY") return;
    let cancelled = false;
    const pollLegacy = async () => {
      try {
        const pollRes = await callLegacySupportTransport(
          legacyServerUrl,
          "poll",
          { sessionId: recipientSession.sessionId, sinceIndex: legacySignalCursorRef.current },
          recipientSession.targetToken,
          legacyTlsFingerprint
        );
        if (cancelled) return;
        if (!pollRes?.ok || pollRes.state === "ENDED") {
          cleanupRecipientMedia();
          setRecipientSession((prev) => (prev ? { ...prev, state: "ENDED", remoteControlAllowed: false } : null));
          loadHostContext();
          return;
        }
        if (Array.isArray(pollRes.messages)) {
          legacySignalCursorRef.current = pollRes.nextIndex ?? legacySignalCursorRef.current;
          for (const msg of pollRes.messages) {
            const pc = targetPcRef.current;
            if (!pc) break;
            if (msg.type === "offer" && msg.payload) {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await callLegacySupportTransport(
                legacyServerUrl,
                "signal",
                { sessionId: recipientSession.sessionId, type: "answer", payload: { type: answer.type, sdp: answer.sdp } },
                recipientSession.targetToken,
                legacyTlsFingerprint
              );
            } else if (msg.type === "ice-candidate" && msg.payload) {
              await pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
            }
          }
        }
      } catch (err) {
        console.error("Legacy support poll error:", err);
      }
    };
    pollLegacy();
    const timer = setInterval(pollLegacy, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [recipientSession, legacyServerUrl, legacyTlsFingerprint, cleanupRecipientMedia, loadHostContext]);

  const handleEnableLanListener = async () => {
    setIsEnablingListener(true);
    setRecipientError(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.setFleetListener) {
        const res = await cy.setFleetListener({ enabled: true, port: fleetStatus?.port || 18495 });
        if (res?.success === false && res.error) setRecipientError(translateSupportError(res.error));
      }
      await loadHostContext();
    } catch (err: any) {
      setRecipientError(translateSupportError(err?.message || err));
    } finally {
      setIsEnablingListener(false);
    }
  };

  // --- GET HELP (RECIPIENT) ACTIONS ---
  const handleCreateV2HelpInvite = async () => {
    setRecipientError(null);
    setReconnectExhaustedNotice(null);
    if (!inviteScamAck) {
      setRecipientError("Please confirm the scam safety check before creating a help invite.");
      return;
    }
    setIsCreatingInvite(true);
    cleanupRecipientMedia();
    setChatMessages([]);
    setPendingOffer(null);
    setActiveTransfer(null);
    setPeerDisplayName(null);
    setPeerConnectedVia(null);
    setRecipientBinding({ status: "idle" });
    setApprovalScamAck(false);
    setSasConfirmed(false);

    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.createSupportV2Invite
        ? await cy.createSupportV2Invite({
            targetName: targetNameInput.trim() || "My Computer",
            expiresInMs: inviteMinutes * 60 * 1000,
            scamWarningAcknowledged: true,
            requestedScopes: { viewOnly: true, fileTransfer: reqFileTransfer, diagnostics: reqDiagnostics },
          })
        : null;

      if (!res?.ok) {
        setRecipientError(translateSupportError(res?.code || res?.error, "Could not create help invite"));
        return;
      }

      setInviteScamAck(false);
      setV2Invite({
        sessionId: res.sessionId,
        roomId: res.roomId,
        code: res.code,
        numericId: res.numericId,
        dictationCode: res.dictationCode,
        token: res.token,
        inviteLink: res.inviteLink,
        relayUrl: res.relayUrl || null,
        lanCandidates: Array.isArray(res.lanCandidates) ? res.lanCandidates : [],
        certFp: res.certFp || null,
        transport: res.transport || "lan",
        privacyRelayOnly: Boolean(res.privacyRelayOnly),
        hostPublicKeyFp: res.hostPublicKeyFp,
        expiresAt: res.expiresAt,
      });
      loadHostContext();
    } catch (err: any) {
      setRecipientError(translateSupportError(err?.code || err?.message));
    } finally {
      setIsCreatingInvite(false);
    }
  };

  const handleCancelPendingV2Invite = async () => {
    const inv = v2Invite;
    cleanupRecipientMedia();
    setV2Invite(null);
    setPeerConnectedVia(null);
    setPeerDisplayName(null);
    setRecipientBinding({ status: "idle" });
    setApprovalScamAck(false);
    setSasConfirmed(false);
    setInviteScamAck(false);
    if (inv) {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      await cy?.stopSupportSession?.({ sessionId: inv.sessionId, reason: "Declined or cancelled before sharing" }).catch(() => {});
      loadHostContext();
    }
  };

  const attachAndConfigureVideoTrack = async (pc: RTCPeerConnection, processedStream: MediaStream) => {
    const adapt = streamAdaptStateRef.current;
    const presetSpec = VIDEO_QUALITY_PRESETS[adapt.preset];
    for (const track of processedStream.getVideoTracks()) {
      try {
        (track as any).contentHint = presetSpec.contentHint;
      } catch (_) {}
      const sender = pc.addTrack(track, processedStream);
      videoSenderRef.current = sender;
      videoTrackRef.current = track;
      await applyVideoSenderQuality({
        sender,
        track,
        preset: presetSpec,
        bitrateKbps: adapt.currentBitrateKbps,
        maxFps: adapt.currentMaxFps,
      });
    }
  };

  const handleChangeQualityPreset = async (nextPreset: VideoQualityPreset) => {
    if (!isValidVideoQualityPreset(nextPreset)) return;
    if (recipientSession?.state === "ACTIVE_VIEW_ONLY") {
      const { state: nextAdapt } = applyPresetToAdaptiveState(streamAdaptStateRef.current, nextPreset);
      streamAdaptStateRef.current = nextAdapt;
      setStreamAdaptState(nextAdapt);
      const presetSpec = VIDEO_QUALITY_PRESETS[nextAdapt.preset];
      await applyVideoSenderQuality({
        sender: videoSenderRef.current,
        track: videoTrackRef.current,
        preset: presetSpec,
        bitrateKbps: nextAdapt.currentBitrateKbps,
        maxFps: nextAdapt.currentMaxFps,
      });
      sendCtlJson({
        kind: "quality-state",
        type: "quality-state",
        preset: nextAdapt.preset,
        activeBitrateKbps: nextAdapt.currentBitrateKbps,
        activeMaxFps: nextAdapt.currentMaxFps,
        adapted: nextAdapt.adapted,
      });
      return;
    }

    if (helperSession?.state === "ACTIVE_VIEW_ONLY") {
      const { state: nextAdapt } = applyPresetToAdaptiveState(streamAdaptStateRef.current, nextPreset);
      streamAdaptStateRef.current = nextAdapt;
      setStreamAdaptState(nextAdapt);
      sendCtlJson({
        kind: "quality-preset",
        type: "quality-preset",
        preset: nextPreset,
      });
    }
  };

  const buildPrivacyCanvasPipeline = (rawStream: MediaStream): MediaStream => {
    const srcVideo = document.createElement("video");
    srcVideo.muted = true;
    srcVideo.playsInline = true;
    srcVideo.srcObject = rawStream;
    srcVideo.play().catch(() => {});
    maskSourceVideoRef.current = srcVideo;

    const canvas = maskCanvasRef.current || document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    maskCanvasRef.current = canvas;
    const ctx = canvas.getContext("2d");

    const drawFrame = () => {
      if (!rawScreenStreamRef.current) return;
      if (ctx && srcVideo.readyState >= 2) {
        const w = srcVideo.videoWidth || 1280;
        const h = srcVideo.videoHeight || 720;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(srcVideo, 0, 0, w, h);

        const flags = maskFlagsRef.current;
        if (flags.enabled) {
          ctx.fillStyle = "#0F172A";
          if (flags.topBar) ctx.fillRect(0, 0, w, Math.round(h * 0.08));
          if (flags.bottomBar) ctx.fillRect(0, Math.round(h * 0.92), w, Math.round(h * 0.08));
          if (flags.centerBox) {
            const bw = Math.round(w * 0.36);
            const bh = Math.round(h * 0.24);
            ctx.fillRect(Math.round((w - bw) / 2), Math.round((h - bh) / 2), bw, bh);
            ctx.fillStyle = "#E2E8F0";
            ctx.font = "bold 16px sans-serif";
            ctx.fillText("PRIVACY MASKED", Math.round((w - bw) / 2) + 18, Math.round(h / 2));
          }
        }
      }
      maskAnimRef.current = requestAnimationFrame(drawFrame);
    };

    maskAnimRef.current = requestAnimationFrame(drawFrame);
    return canvas.captureStream(24);
  };

  const handleApproveAndShare = async () => {
    const isV2Flow = Boolean(v2Invite && peerConnectedVia);
    if (!selectedSourceId || !approvalScamAck || isApproving) return;
    if (isV2Flow && recipientBinding.requiresSasConfirmation && !sasConfirmed) {
      setRecipientError(translateSupportError("SAS_CONFIRMATION_REQUIRED"));
      return;
    }

    setIsApproving(true);
    setRecipientError(null);
    setChatMessages([]);
    setPendingOffer(null);
    setActiveTransfer(null);

    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const liveDisplays: SupportDisplayInfo[] = cy?.getSupportDisplays
        ? await cy.getSupportDisplays().catch(() => hostDisplays)
        : hostDisplays;
      if (Array.isArray(liveDisplays)) setHostDisplays(liveDisplays);
      const matchedDisp = matchCaptureSourceDisplay(captureSources, selectedSourceId, liveDisplays);
      setActiveSharedDisplay({
        displayId: matchedDisp.displayId,
        label: matchedDisp.label,
        disconnected: matchedDisp.disconnected,
      });

      if (cy?.selectSupportCaptureSource) {
        const sel = await cy.selectSupportCaptureSource({ sourceId: selectedSourceId });
        if (!sel?.ok) {
          setRecipientError(translateSupportError(sel?.error, "Screen source selection rejected"));
          return;
        }
      }

      let rawStream: MediaStream;
      try {
        rawStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      } catch (mediaErr: any) {
        setRecipientError(`Screen share cancelled (${mediaErr?.message || "user cancelled"}). Session NOT approved.`);
        return;
      }

      if (rawStream.getVideoTracks().length === 0) {
        rawStream.getTracks().forEach((t) => t.stop());
        setRecipientError("No video track captured. Session NOT approved.");
        return;
      }

      if (isV2Flow && v2Invite) {
        const approveRes = await cy.approveSupportSession({
          sessionId: v2Invite.sessionId,
          code: v2Invite.roomId,
          targetName: targetNameInput.trim() || "My Computer",
          scamWarningAcknowledged: true,
          sasConfirmed: recipientBinding.requiresSasConfirmation ? sasConfirmed : undefined,
          grantedScopes: {
            viewOnly: true,
            remoteControl: false,
            fileTransfer: grantFileTransfer,
            diagnostics: grantDiagnostics,
          },
        });
        if (!approveRes?.ok) {
          rawStream.getTracks().forEach((t) => t.stop());
          setRecipientError(translateSupportError(approveRes?.code || approveRes?.error, "Failed to approve session"));
          return;
        }

        rawScreenStreamRef.current = rawStream;
        const processedStream = buildPrivacyCanvasPipeline(rawStream);
        outgoingStreamRef.current = processedStream;
        if (recipientPreviewRef.current) recipientPreviewRef.current.srcObject = processedStream;

        const pc = targetPcRef.current;
        if (pc) {
          await attachAndConfigureVideoTrack(pc, processedStream);
          rawStream.getVideoTracks().forEach((track) => {
            track.onended = () => handleStopRecipientSharing("Screen share track stopped by user");
          });
          const mediaOffer = await pc.createOffer();
          await pc.setLocalDescription(mediaOffer);
          if (mediaOffer.sdp) {
            await cy.sendSupportV2Signal({
              sessionId: approveRes.sessionId,
              type: "offer",
              stage: "media",
              sdp: mediaOffer.sdp,
            });
          }
        }

        setRecipientSession({
          sessionId: approveRes.sessionId,
          roomId: v2Invite.roomId,
          operatorName: approveRes.operatorName,
          targetName: approveRes.targetName,
          state: "ACTIVE_VIEW_ONLY",
          remoteControlAllowed: false,
          controlEpoch: Number(approveRes.controlEpoch || 0),
          targetToken: approveRes.targetToken,
          transport: v2Invite.transport,
          sasVerified: Boolean(approveRes.sasVerified),
          expiresAt: v2Invite.expiresAt,
          isLegacy: false,
        });
        setApprovalScamAck(false);
        setSasConfirmed(false);
        loadHostContext();
        return;
      }

      // Legacy SUP-* approval path
      if (!verifiedLegacyInvite) {
        rawStream.getTracks().forEach((t) => t.stop());
        return;
      }
      const approveRes = await callLegacySupportTransport(
        legacyServerUrl,
        "approve",
        {
          code: legacyCodeInput.trim().toUpperCase(),
          targetName: targetNameInput.trim() || "My Computer",
          scamWarningAcknowledged: true,
          grantedScopes: {
            viewOnly: true,
            remoteControl: false,
            fileTransfer: grantFileTransfer,
            diagnostics: grantDiagnostics,
          },
        },
        undefined,
        legacyTlsFingerprint
      );
      if (!approveRes?.ok) {
        rawStream.getTracks().forEach((t) => t.stop());
        setRecipientError(translateSupportError(approveRes?.code || approveRes?.error));
        return;
      }
      rawScreenStreamRef.current = rawStream;
      const processedStream = buildPrivacyCanvasPipeline(rawStream);
      outgoingStreamRef.current = processedStream;
      if (recipientPreviewRef.current) recipientPreviewRef.current.srcObject = processedStream;

      const pc = new RTCPeerConnection(buildRtcConfiguration({ iceServers, privacyRelayOnly: false }));
      targetPcRef.current = pc;
      pc.ondatachannel = (ev) => attachLegacyDataChannel(ev.channel, "recipient");
      await attachAndConfigureVideoTrack(pc, processedStream);
      rawStream.getVideoTracks().forEach((track) => {
        track.onended = () => handleStopRecipientSharing("Screen share track stopped by user");
      });
      pc.onicecandidate = async (ev) => {
        if (ev.candidate) {
          await callLegacySupportTransport(
            legacyServerUrl,
            "signal",
            { sessionId: approveRes.sessionId, type: "ice-candidate", payload: ev.candidate.toJSON() },
            approveRes.targetToken,
            legacyTlsFingerprint
          );
        }
      };

      setRecipientSession({
        sessionId: approveRes.sessionId,
        operatorName: approveRes.operatorName,
        targetName: approveRes.targetName,
        state: "ACTIVE_VIEW_ONLY",
        remoteControlAllowed: false,
        controlEpoch: Number(approveRes.controlEpoch || 0),
        targetToken: approveRes.targetToken,
        transport: "lan",
        expiresAt: verifiedLegacyInvite.expiresAt,
        isLegacy: true,
      });
      setVerifiedLegacyInvite(null);
      setApprovalScamAck(false);
      loadHostContext();
    } catch (err: any) {
      cleanupRecipientMedia();
      setRecipientError(translateSupportError(err?.code || err?.message));
    } finally {
      setIsApproving(false);
    }
  };

  const handleStopRecipientSharing = async (reason = "Stopped immediately by recipient") => {
    const active = recipientSession || recipientSessionRef.current;
    if (active?.sessionId && !active.isLegacy) {
      await sendLocalAuditWitness(active.sessionId, 250).catch(() => {});
    }
    cleanupRecipientMedia();
    setApprovalScamAck(false);
    setSasConfirmed(false);
    setV2Invite(null);
    setPeerConnectedVia(null);
    setPeerDisplayName(null);
    setRecipientBinding({ status: "idle" });

    if (active) {
      if (active.isLegacy) {
        await callLegacySupportTransport(
          legacyServerUrl,
          "stop",
          { sessionId: active.sessionId, reason },
          active.targetToken,
          legacyTlsFingerprint
        ).catch(() => {});
      } else {
        const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
        await cy?.stopSupportSession?.({ sessionId: active.sessionId, reason }).catch(() => {});
      }
      setRecipientSession(null);
    }
    loadHostContext();
  };
  stopRecipientSharingRef.current = handleStopRecipientSharing;

  const handleToggleRecipientControl = async (nextAllowed: boolean) => {
    if (!recipientSession) return;
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    const res = recipientSession.isLegacy
      ? await callLegacySupportTransport(
          legacyServerUrl,
          "control",
          { sessionId: recipientSession.sessionId, remoteControlAllowed: nextAllowed },
          recipientSession.targetToken,
          legacyTlsFingerprint
        )
      : await cy?.setSupportControlConsent?.({
          sessionId: recipientSession.sessionId,
          token: recipientSession.targetToken,
          remoteControlAllowed: nextAllowed,
        });

    if (res?.ok) {
      const nextEpoch = Number(res.controlEpoch ?? (recipientSession.controlEpoch || 0) + 1);
      const allowedNow = Boolean(res.remoteControlAllowed);
      ptrSeqFilterRef.current.reset(nextEpoch);
      setInputBlockNotice(null);
      if (allowedNow) setRateCapNotice(null);
      setRecipientSession((prev) =>
        prev
          ? {
              ...prev,
              remoteControlAllowed: allowedNow,
              controlEpoch: nextEpoch,
            }
          : null
      );
      const disp = activeSharedDisplayRef.current;
      sendCtlJson({
        kind: "control-state",
        type: "control-state",
        allowed: allowedNow,
        controlEpoch: nextEpoch,
        activeDisplayId: disp?.displayId || null,
        activeDisplayLabel: disp?.label || null,
        displayDisconnected: Boolean(disp?.disconnected),
      });
      if (cy?.getInputBridgeStatus && allowedNow) {
        const bridgeStatus = await cy.getInputBridgeStatus().catch(() => null);
        if (bridgeStatus?.controlPaused) {
          const pausePayload: SupportControlPauseState = {
            paused: true,
            reason: bridgeStatus.pauseReason || "SECURE_DESKTOP",
            message: bridgeStatus.pauseMessage || CONTROL_PAUSE_BANNER,
          };
          setControlPauseState(pausePayload);
          sendCtlJson({ kind: "control-pause", type: "control-pause", ...pausePayload });
        }
      }
      loadHostContext();
    } else if (res) {
      setRecipientError(translateSupportError(res.code || res.error, "Unable to change remote control state"));
    }
  };

  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy) return;

    const offPause = cy.onSupportControlPauseChanged
      ? cy.onSupportControlPauseChanged((evt: any) => {
          const nextState: SupportControlPauseState = {
            paused: Boolean(evt?.paused),
            reason: evt?.reason ? String(evt.reason) : null,
            message: evt?.message ? String(evt.message) : evt?.paused ? CONTROL_PAUSE_BANNER : null,
          };
          setControlPauseState(nextState);
          if (recipientSessionRef.current?.state === "ACTIVE_VIEW_ONLY") {
            sendCtlJson({
              kind: "control-pause",
              type: "control-pause",
              paused: nextState.paused,
              reason: nextState.reason,
              message: nextState.message,
            });
          }
        })
      : () => {};

    const offControl = cy.onSupportControlStateChanged
      ? cy.onSupportControlStateChanged((evt: any) => {
          const allowedNow = Boolean(evt?.remoteControlAllowed);
          const nextEpoch = Number.isInteger(Number(evt?.controlEpoch))
            ? Number(evt.controlEpoch)
            : Number(recipientSessionRef.current?.controlEpoch || 0) + 1;
          ptrSeqFilterRef.current.reset(nextEpoch);
          setRecipientSession((prev) => {
            if (!prev) return null;
            if (evt?.sessionId && prev.sessionId !== evt.sessionId) return prev;
            return {
              ...prev,
              remoteControlAllowed: allowedNow,
              controlEpoch: nextEpoch,
            };
          });
          if (evt?.reason === "RATE_CAP_EXCEEDED") {
            setRateCapNotice(RATE_CAP_REVOKED_NOTICE);
          } else if (allowedNow) {
            setRateCapNotice(null);
          }
          const disp = activeSharedDisplayRef.current;
          sendCtlJson({
            kind: "control-state",
            type: "control-state",
            allowed: allowedNow,
            controlEpoch: nextEpoch,
            activeDisplayId: disp?.displayId || null,
            activeDisplayLabel: disp?.label || null,
            displayDisconnected: Boolean(disp?.disconnected),
            reason: evt?.reason || null,
          });
          loadHostContext();
        })
      : () => {};

    const offPill = cy.onSupportPillAction
      ? cy.onSupportPillAction((evt: any) => {
          if (evt?.action === "stop-sharing") {
            cleanupRecipientMedia();
            setApprovalScamAck(false);
            setSasConfirmed(false);
            setV2Invite(null);
            setPeerConnectedVia(null);
            setPeerDisplayName(null);
            setRecipientBinding({ status: "idle" });
            setRecipientSession(null);
            loadHostContext();
          }
        })
      : () => {};

    return () => {
      offPause();
      offControl();
      offPill();
    };
  }, [cleanupRecipientMedia, loadHostContext, sendCtlJson]);

  const pillWasSyncedRef = useRef<boolean>(false);
  const pillActive = recipientSession?.state === "ACTIVE_VIEW_ONLY";
  const pillControlEnabled = Boolean(recipientSession?.remoteControlAllowed);
  const pillHelperName = recipientSession?.operatorName || "Remote Helper";
  const pillSessionId = recipientSession?.sessionId || undefined;
  const pillPaused = Boolean(controlPauseState.paused);
  const pillReconnecting = reconnectState.status === "reconnecting" || reconnectState.status === "grace_wait";
  const pillPathLabel = iceDiag?.label || "";
  const pillDisplayId = activeSharedDisplay?.displayId || undefined;

  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.syncRecipientPill) return;

    if (pillActive) {
      pillWasSyncedRef.current = true;
      cy.syncRecipientPill({
        active: true,
        sessionId: pillSessionId,
        helperName: pillHelperName,
        remoteControlEnabled: pillControlEnabled,
        controlPaused: pillPaused,
        reconnecting: pillReconnecting,
        connectionPathLabel: pillPathLabel,
        displayId: pillDisplayId,
      }).catch(() => {});
    } else if (pillWasSyncedRef.current) {
      pillWasSyncedRef.current = false;
      cy.syncRecipientPill({ active: false }).catch(() => {});
    }
  }, [
    pillActive,
    pillSessionId,
    pillHelperName,
    pillControlEnabled,
    pillPaused,
    pillReconnecting,
    pillPathLabel,
    pillDisplayId,
  ]);

  const isRecipientSharingActive = recipientSession?.state === "ACTIVE_VIEW_ONLY";
  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!isRecipientSharingActive || !cy?.getSupportDisplays) return;

    const checkDisplays = async () => {
      try {
        const activeRec = recipientSessionRef.current;
        if (!activeRec || activeRec.state !== "ACTIVE_VIEW_ONLY") return;
        const list: SupportDisplayInfo[] = await cy.getSupportDisplays();
        if (!Array.isArray(list)) return;
        setHostDisplays(list);
        const currentDisp = activeSharedDisplayRef.current;
        if (!currentDisp?.displayId) return;
        const stillExists = list.some((d) => String(d.id) === String(currentDisp.displayId));
        if (stillExists !== !currentDisp.disconnected) {
          const nextDisp = { ...currentDisp, disconnected: !stillExists };
          setActiveSharedDisplay(nextDisp);
          sendCtlJson({
            kind: "control-state",
            type: "control-state",
            allowed: activeRec.remoteControlAllowed,
            controlEpoch: activeRec.controlEpoch,
            activeDisplayId: nextDisp.displayId,
            activeDisplayLabel: nextDisp.label,
            displayDisconnected: nextDisp.disconnected,
          });
        }
      } catch (_) {}
    };

    const timer = setInterval(checkDisplays, 4000);
    return () => clearInterval(timer);
  }, [isRecipientSharingActive, sendCtlJson]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (!helperSession?.remoteControlAllowed) {
      heldInputTrackerRef.current.clear();
      return;
    }
    const onVisibility = () => {
      if (document.hidden) {
        releaseHeldHelperInputs(helperSession.controlEpoch, true);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [helperSession?.remoteControlAllowed, helperSession?.controlEpoch, releaseHeldHelperInputs]);

  const handleVerifyLegacyInvite = async () => {
    setRecipientError(null);
    setVerifiedLegacyInvite(null);
    setSelectedSourceId("");
    setApprovalScamAck(false);
    try {
      const res = await callLegacySupportTransport(
        legacyServerUrl,
        "inspect",
        { code: legacyCodeInput.trim().toUpperCase() },
        undefined,
        legacyTlsFingerprint
      );
      if (!res?.ok) {
        setRecipientError(translateSupportError(res?.code || res?.error, "Unable to check help code"));
        return;
      }
      setVerifiedLegacyInvite({
        sessionId: res.sessionId,
        numericId: res.numericId,
        operatorName: res.operatorName,
        helperIdentityVerified: false,
        helperIdentityNote: res.helperIdentityNote || "Self-reported name — not verified",
        state: res.state,
        expiresAt: res.expiresAt,
      });
      await loadCaptureSources();
    } catch (err: any) {
      setRecipientError(translateSupportError(err?.message));
    }
  };

  // --- HELP SOMEONE (HELPER) ACTIONS ---
  const handleHelperConnect = async () => {
    const cleanInput = joinInput.trim();
    if (!cleanInput || isJoining) return;
    setHelperError(null);
    setReconnectExhaustedNotice(null);
    setIsJoining(true);
    cleanupHelperPeer();
    setChatMessages([]);
    setPendingOffer(null);
    setActiveTransfer(null);
    setHelperBinding({ status: "idle" });

    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const res = cy?.joinSupportV2Invite
        ? await cy.joinSupportV2Invite({
            inviteInput: cleanInput,
            displayName: helperNameInput.trim() || "Support Helper",
          })
        : null;

      if (!res?.ok) {
        setHelperError(translateSupportError(res?.code || res?.error, "Could not connect using that invite"));
        return;
      }

      let activeServers = iceServers;
      if (res.transport === "relay" && cy?.fetchSupportV2Turn) {
        try {
          const turnRes = await cy.fetchSupportV2Turn({ sessionId: res.sessionId });
          if (turnRes?.ok && Array.isArray(turnRes.iceServers) && turnRes.iceServers.length > 0) {
            activeServers = [...turnRes.iceServers, ...iceServers];
          }
        } catch (_) {}
      }

      const pc = new RTCPeerConnection(
        buildRtcConfiguration({
          iceServers: activeServers,
          privacyRelayOnly: Boolean(res.privacyRelayOnly),
        })
      );
      helperPcRef.current = pc;
      attachNegotiatedChannels(pc, "helper");
      attachPeerReconnectListeners(pc, "helper");

      pc.ontrack = (ev) => {
        if (remoteVideoRef.current && ev.streams[0]) {
          remoteVideoRef.current.srcObject = ev.streams[0];
          setHelperVideoConnected(true);
        }
      };

      pc.onicecandidate = async (ev) => {
        if (ev.candidate) {
          await cy.sendSupportV2Signal({
            sessionId: res.sessionId,
            type: "ice",
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      setV2JoinInfo({
        sessionId: res.sessionId,
        roomId: res.roomId,
        mode: res.mode,
        hasSecretK: Boolean(res.hasSecretK),
        requiresSasConfirmation: Boolean(res.requiresSasConfirmation),
        transport: res.transport,
        privacyRelayOnly: Boolean(res.privacyRelayOnly),
        fallbackOccurred: Boolean(res.fallbackOccurred),
        fallbackReason: res.fallbackReason || null,
        helperPublicKeyFp: res.helperPublicKeyFp,
        expiresAt: res.expiresAt,
      });
      setHelperBinding({ status: "negotiating" });
      setHelperSession({
        sessionId: res.sessionId,
        roomId: res.roomId,
        operatorName: helperNameInput.trim() || "Support Helper",
        targetName: null,
        state: "AWAITING_APPROVAL",
        remoteControlAllowed: false,
        controlEpoch: 0,
        transport: res.transport,
        expiresAt: res.expiresAt,
      });
      loadHostContext();
    } catch (err: any) {
      setHelperError(translateSupportError(err?.code || err?.message));
    } finally {
      setIsJoining(false);
    }
  };

  const handleEndHelperSession = async () => {
    const active = helperSession || helperSessionRef.current;
    if (active?.sessionId) {
      await sendLocalAuditWitness(active.sessionId, 250).catch(() => {});
    }
    cleanupHelperPeer();
    setV2JoinInfo(null);
    setHelperBinding({ status: "idle" });
    setHelperSession(null);
    if (active) {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      await cy?.stopSupportSession?.({ sessionId: active.sessionId, reason: "Ended by helper" }).catch(() => {});
    }
    loadHostContext();
  };
  endHelperSessionRef.current = handleEndHelperSession;

  const showClipboardNotice = useCallback((kind: "info" | "success" | "error", message: string) => {
    if (clipboardNoticeTimerRef.current) {
      clearTimeout(clipboardNoticeTimerRef.current);
    }
    setClipboardNotice({ kind, message });
    clipboardNoticeTimerRef.current = setTimeout(() => {
      setClipboardNotice(null);
      clipboardNoticeTimerRef.current = null;
    }, 3500);
  }, []);

  const handleSendClipboard = async (role: SupportTabMode) => {
    const activeSid =
      role === "recipient" ? recipientSessionRef.current?.sessionId : helperSessionRef.current?.sessionId;
    if (!activeSid) return;
    setIsSendingClipboard(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (!cy?.readSupportClipboardText) {
        showClipboardNotice("error", "Clipboard push requires the CyberShield desktop app.");
        return;
      }
      const readRes = await cy.readSupportClipboardText({});
      if (!readRes?.ok) {
        showClipboardNotice("error", readRes?.error || "Unable to read your clipboard.");
        return;
      }
      const prepared = prepareClipboardPushPayload(readRes.text || "");
      if (!prepared.ok) {
        showClipboardNotice("info", "Your clipboard is empty — copy some text first.");
        return;
      }
      sendCtlJson({
        kind: "clipboard-push",
        type: "clipboard-push",
        text: prepared.text,
        charCount: prepared.charCount,
        truncated: prepared.truncated,
        sentAt: prepared.sentAt,
      });
      const prefix =
        typeof readRes.sha256Prefix === "string" && readRes.sha256Prefix
          ? readRes.sha256Prefix
          : await computeUtf8Sha256PrefixBrowser(prepared.text);
      const redacted = buildRedactedClipboardAudit({
        direction: "sent",
        charCount: prepared.charCount,
        sha256Prefix: prefix,
      });
      await cy.recordSupportClipboardAudit?.({
        sessionId: activeSid,
        ...redacted,
      }).catch(() => {});
      showClipboardNotice(
        "success",
        prepared.truncated
          ? `Clipboard sent (${prepared.charCount.toLocaleString()} chars — trimmed to 16,384 chars).`
          : `Clipboard sent (${prepared.charCount.toLocaleString()} chars).`
      );
      loadHostContext();
    } finally {
      setIsSendingClipboard(false);
    }
  };

  const handleRespondClipboardOffer = async (accept: boolean) => {
    const offer = pendingClipboardOffer;
    if (!offer) return;
    if (!accept) {
      setPendingClipboardOffer(null);
      return;
    }
    const activeSid =
      recipientSessionRef.current?.sessionId || helperSessionRef.current?.sessionId || null;
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.writeSupportClipboardText) {
      showClipboardNotice("error", "Clipboard write requires the CyberShield desktop app.");
      return;
    }
    const writeRes = await cy.writeSupportClipboardText({ text: offer.text });
    if (!writeRes?.ok) {
      showClipboardNotice("error", writeRes?.error || "Unable to copy text to your clipboard.");
      return;
    }
    if (activeSid) {
      const prefix =
        typeof writeRes.sha256Prefix === "string" && writeRes.sha256Prefix
          ? writeRes.sha256Prefix
          : await computeUtf8Sha256PrefixBrowser(offer.text);
      const redacted = buildRedactedClipboardAudit({
        direction: "accepted",
        charCount: offer.charCount,
        sha256Prefix: prefix,
      });
      await cy.recordSupportClipboardAudit?.({
        sessionId: activeSid,
        ...redacted,
      }).catch(() => {});
    }
    setPendingClipboardOffer(null);
    showClipboardNotice("success", `Copied to clipboard (${offer.charCount.toLocaleString()} chars).`);
    loadHostContext();
  };

  // --- Shared Chat & File Transfer Handlers ---
  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = chatDraft.trim();
    if (!txt) return;
    const senderLabel = mode === "helper" ? helperNameInput : targetNameInput;
    const entry = { id: String(Date.now()), sender: senderLabel, text: txt, time: new Date().toLocaleTimeString() };
    setChatMessages((prev) => [...prev, entry]);
    sendCtlJson({ kind: "chat", sender: senderLabel, text: txt });
    setChatDraft("");
  };

  const handleStartFileOffer = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const maxBytes = maxTransferMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setActiveTransfer({
        transferId: `err-${Date.now()}`,
        direction: "send",
        name: file.name,
        totalBytes: file.size,
        transferredBytes: 0,
        status: "FAILED",
        error: `File exceeds ${maxTransferMb} MB transfer limit`,
      });
      return;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha256 = await computeSha256Hex(bytes);
    const transferId = `xfer-${Date.now()}`;
    const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_SIZE));
    const xferIndex = nextXferIndexRef.current % 60;
    nextXferIndexRef.current += 1;

    const pc = mode === "helper" ? helperPcRef.current : targetPcRef.current;
    const xDc = getOrCreateTransferChannel(pc, xferIndex);
    if (xDc) attachTransferChannelHandlers(xDc);

    outgoingFileRef.current = { transferId, xferIndex, bytes, name: file.name, cancelled: false };
    setActiveTransfer({
      transferId,
      direction: "send",
      name: file.name,
      totalBytes: bytes.length,
      transferredBytes: 0,
      status: "WAITING_ACCEPT",
    });

    sendCtlJson({
      kind: "file-offer",
      transferId,
      xferIndex,
      name: file.name,
      size: bytes.length,
      mimeType: file.type || "application/octet-stream",
      sha256,
      totalChunks,
    });
  };

  const handleRespondIncomingOffer = async (accept: boolean) => {
    if (!pendingOffer) return;
    const offer = pendingOffer;

    if (!accept) {
      sendCtlJson({ kind: "file-decline", transferId: offer.transferId });
      setPendingOffer(null);
      return;
    }

    if (offer.size > maxTransferMb * 1024 * 1024) {
      sendCtlJson({ kind: "file-decline", transferId: offer.transferId });
      setPendingOffer(null);
      return;
    }

    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    let chosenPath = `Downloads/${offer.name}`;
    if (cy?.pickSupportSavePath) {
      const pick = await cy.pickSupportSavePath({ fileName: offer.name });
      if (pick?.canceled || !pick?.savePath) return;
      chosenPath = pick.savePath;
    }

    incomingAssemblerRef.current = {
      transferId: offer.transferId,
      xferIndex: offer.xferIndex,
      name: offer.name,
      totalSize: offer.size,
      totalChunks: offer.totalChunks,
      expectedSha256: offer.sha256,
      savePath: chosenPath,
      chunks: new Array(offer.totalChunks),
      receivedCount: 0,
      receivedBytes: 0,
      cancelled: false,
    };

    setPendingOffer(null);
    setActiveTransfer({
      transferId: offer.transferId,
      direction: "receive",
      name: offer.name,
      totalBytes: offer.size,
      transferredBytes: 0,
      status: "TRANSFERRING",
      savePath: chosenPath,
    });
    sendCtlJson({ kind: "file-accept", transferId: offer.transferId, startIndex: 0 });
  };

  const handleCancelActiveTransfer = () => {
    if (!activeTransfer) return;
    if (outgoingFileRef.current?.transferId === activeTransfer.transferId) {
      outgoingFileRef.current.cancelled = true;
      outgoingFileRef.current = null;
    }
    if (incomingAssemblerRef.current?.transferId === activeTransfer.transferId) {
      incomingAssemblerRef.current.cancelled = true;
      incomingAssemblerRef.current = null;
    }
    sendCtlJson({ kind: "file-cancel", transferId: activeTransfer.transferId });
    setActiveTransfer((prev) => (prev ? { ...prev, status: "CANCELLED" } : null));
  };

  const handleVideoMouseMove = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (!helperVideoConnected || reconnectState.status === "reconnecting") {
      return;
    }
    if (helperLaserEnabled) {
      const norm = computeVideoContentNormalizedPoint({
        clientX: e.clientX,
        clientY: e.clientY,
        rect: e.currentTarget.getBoundingClientRect(),
        videoWidth: e.currentTarget.videoWidth,
        videoHeight: e.currentTarget.videoHeight,
      });
      if (!norm.valid || !norm.insideContent) return;
      const now = Date.now();
      if (!laserThrottleRef.current.shouldSend(now)) return;
      const laserOp = buildLaserPointerOp({
        displayId: helperSharedDisplayRef.current?.displayId,
        x: norm.x,
        y: norm.y,
        pulse: false,
        seq: nextLaserSeq(),
      });
      sendLaserOp(laserOp);
      setHelperLaserPreview({
        x: laserOp.x,
        y: laserOp.y,
        pulse: false,
        displayId: laserOp.d || null,
        seq: laserOp.s,
        updatedAt: now,
      });
      return;
    }
    if (!helperSession?.remoteControlAllowed || controlPauseState.paused) {
      return;
    }
    const norm = computeVideoContentNormalizedPoint({
      clientX: e.clientX,
      clientY: e.clientY,
      rect: e.currentTarget.getBoundingClientRect(),
      videoWidth: e.currentTarget.videoWidth,
      videoHeight: e.currentTarget.videoHeight,
    });
    if (!norm.valid || !norm.insideContent) return;
    sendV3InputOp(
      buildPointerMoveOp({
        d: helperSharedDisplayRef.current?.displayId,
        x: norm.x,
        y: norm.y,
        e: helperSession.controlEpoch,
        s: nextPtrSeq(),
      })
    );
  };

  const handleVideoMouseDown = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (!helperVideoConnected || reconnectState.status === "reconnecting") {
      return;
    }
    if (helperLaserEnabled) {
      e.currentTarget.focus();
      const norm = computeVideoContentNormalizedPoint({
        clientX: e.clientX,
        clientY: e.clientY,
        rect: e.currentTarget.getBoundingClientRect(),
        videoWidth: e.currentTarget.videoWidth,
        videoHeight: e.currentTarget.videoHeight,
      });
      if (!norm.valid || !norm.insideContent) return;
      const now = Date.now();
      laserThrottleRef.current.shouldSend(now, true);
      const laserOp = buildLaserPointerOp({
        displayId: helperSharedDisplayRef.current?.displayId,
        x: norm.x,
        y: norm.y,
        pulse: true,
        seq: nextLaserSeq(),
      });
      sendLaserOp(laserOp);
      setHelperLaserPreview({
        x: laserOp.x,
        y: laserOp.y,
        pulse: true,
        displayId: laserOp.d || null,
        seq: laserOp.s,
        updatedAt: now,
      });
      return;
    }
    if (!helperSession?.remoteControlAllowed || controlPauseState.paused) {
      return;
    }
    e.currentTarget.focus();
    const b = mapDomMouseButton(e.button);
    if (!b) return;
    const norm = computeVideoContentNormalizedPoint({
      clientX: e.clientX,
      clientY: e.clientY,
      rect: e.currentTarget.getBoundingClientRect(),
      videoWidth: e.currentTarget.videoWidth,
      videoHeight: e.currentTarget.videoHeight,
    });
    if (!norm.valid || !norm.insideContent) return;
    heldInputTrackerRef.current.trackButton(b, true);
    sendV3InputOp(
      buildMouseButtonOp({
        b,
        dn: true,
        d: helperSharedDisplayRef.current?.displayId,
        x: norm.x,
        y: norm.y,
        e: helperSession.controlEpoch,
        s: nextInpSeq(),
      })
    );
  };

  const handleVideoMouseUp = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (!helperSession?.remoteControlAllowed || !helperVideoConnected) return;
    const b = mapDomMouseButton(e.button);
    if (!b) return;
    const norm = computeVideoContentNormalizedPoint({
      clientX: e.clientX,
      clientY: e.clientY,
      rect: e.currentTarget.getBoundingClientRect(),
      videoWidth: e.currentTarget.videoWidth,
      videoHeight: e.currentTarget.videoHeight,
    });
    heldInputTrackerRef.current.trackButton(b, false);
    if (controlPauseState.paused || reconnectState.status === "reconnecting") return;
    sendV3InputOp(
      buildMouseButtonOp({
        b,
        dn: false,
        d: helperSharedDisplayRef.current?.displayId,
        x: norm.valid ? norm.x : undefined,
        y: norm.valid ? norm.y : undefined,
        e: helperSession.controlEpoch,
        s: nextInpSeq(),
      })
    );
  };

  const handleVideoWheel = (e: React.WheelEvent<HTMLVideoElement>) => {
    if (
      !helperSession?.remoteControlAllowed ||
      !helperVideoConnected ||
      controlPauseState.paused ||
      reconnectState.status === "reconnecting"
    ) {
      return;
    }
    const norm = computeVideoContentNormalizedPoint({
      clientX: e.clientX,
      clientY: e.clientY,
      rect: e.currentTarget.getBoundingClientRect(),
      videoWidth: e.currentTarget.videoWidth,
      videoHeight: e.currentTarget.videoHeight,
    });
    const dx = e.deltaX !== 0 ? Math.sign(e.deltaX) * 120 : 0;
    const dy = e.deltaY !== 0 ? -Math.sign(e.deltaY) * 120 : 0;
    if (dx === 0 && dy === 0) return;
    sendV3InputOp(
      buildWheelOp({
        dx,
        dy,
        d: helperSharedDisplayRef.current?.displayId,
        x: norm.valid && norm.insideContent ? norm.x : undefined,
        y: norm.valid && norm.insideContent ? norm.y : undefined,
        e: helperSession.controlEpoch,
        s: nextInpSeq(),
      })
    );
  };

  const handleVideoKey = (isDown: boolean, e: React.KeyboardEvent<HTMLVideoElement>) => {
    if (!helperSession?.remoteControlAllowed || !helperVideoConnected) return;
    if (!isDown) {
      const builtUp = buildKeyOrTextOp({
        event: {
          code: e.code,
          key: e.key,
          ctrlKey: e.ctrlKey,
          altKey: e.altKey,
          metaKey: e.metaKey,
          isComposing: e.nativeEvent?.isComposing,
        },
        isDown: false,
        controlEpoch: helperSession.controlEpoch,
        seq: nextInpSeq(),
      });
      if (builtUp.ok && builtUp.payload.op === "key") {
        e.preventDefault();
        heldInputTrackerRef.current.trackKey(builtUp.payload.code, false);
        if (!controlPauseState.paused && reconnectState.status !== "reconnecting") {
          sendV3InputOp(builtUp.payload);
        }
      }
      return;
    }

    if (controlPauseState.paused || reconnectState.status === "reconnecting") return;
    const built = buildKeyOrTextOp({
      event: {
        code: e.code,
        key: e.key,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        isComposing: e.nativeEvent?.isComposing,
      },
      isDown: true,
      controlEpoch: helperSession.controlEpoch,
      seq: nextInpSeq(),
    });
    if (!built.ok) {
      if (built.blocked && built.message) {
        e.preventDefault();
        setCtrlAltDelNotice(built.message);
      }
      return;
    }
    e.preventDefault();
    setCtrlAltDelNotice(null);
    if (built.payload.op === "key") {
      heldInputTrackerRef.current.trackKey(built.payload.code, true);
    }
    sendV3InputOp(built.payload);
  };

  const handleExportAuditJson = () => {
    const peerWitnesses = auditHistory
      .filter((entry) => entry.event === "PEER_AUDIT_WITNESS_VERIFIED")
      .map((entry) => ({
        sessionId: entry.sessionId,
        reason: entry.reason || "",
        timestamp: entry.timestamp,
        verified: true,
      }));
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), peerWitnesses, auditHistory }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cybershield-support-audit-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportAuditPdf = async () => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (cy?.exportSupportPdfReport) {
      await cy.exportSupportPdfReport({});
    } else {
      window.print();
    }
  };

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const formatCountdown = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const renderConnectionPathBadge = () => {
    if (!iceDiag) return null;
    const toneClass =
      iceDiag.path === "relayed"
        ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25"
        : iceDiag.path === "connecting"
          ? "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25"
          : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25";
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${toneClass}`}
        title={iceDiag.detail}
        data-testid="support-connection-path-badge"
      >
        {iceDiag.path === "relayed" ? <Globe className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
        <span>{iceDiag.label}</span>
        {iceDiag.rttMs !== null && <span className="opacity-75 font-mono">· {iceDiag.rttMs} ms</span>}
      </span>
    );
  };

  const renderStreamQualityToolbar = () => {
    const m = liveStreamMetrics;
    const grade = m?.grade || "excellent";
    const gradeClass =
      grade === "poor"
        ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
        : grade === "fair"
          ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
          : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30";
    const fpsText = m && m.fps !== null ? `${m.fps} fps` : "—";
    const rttText = m && m.rttMs !== null ? `${m.rttMs} ms` : "—";
    const resText = m?.resolution || "—";

    return (
      <div
        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border text-[11px]"
        style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
        data-testid="support-quality-toolbar"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold mr-1" style={{ color: "var(--cs-text-secondary)" }}>
            Video Quality:
          </span>
          {VIDEO_PRESET_ORDER.map((presetId) => {
            const spec = VIDEO_QUALITY_PRESETS[presetId];
            const active = streamAdaptState.preset === presetId;
            return (
              <button
                key={presetId}
                type="button"
                onClick={() => handleChangeQualityPreset(presetId)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                  active ? "bg-[#2F5BFF] text-white border-[#2F5BFF]" : "hover:bg-slate-500/10"
                }`}
                style={!active ? { borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" } : undefined}
              >
                {spec.label}
              </button>
            );
          })}
          {streamAdaptState.adapted && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25">
              Auto-adjusted for connection
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${gradeClass}`}>
            {m?.gradeLabel || "Measuring…"}
          </span>
          <span className="font-mono text-[10px]" style={{ color: "var(--cs-text-secondary)" }}>
            {fpsText} · {rttText} · {resText}
          </span>
        </div>
      </div>
    );
  };

  const renderCoWorkPanel = (role: SupportTabMode) => (
    <div
      className="rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5"
      style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: "var(--cs-border)" }}>
        <span className="text-xs font-bold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
          <MessageSquare className="w-3.5 h-3.5 text-[#2F5BFF]" />
          <span>Encrypted Chat, Clipboard &amp; Files</span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSendClipboard(role)}
            disabled={isSendingClipboard}
            data-testid="support-send-clipboard-btn"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium hover:bg-slate-500/10 disabled:opacity-50 cursor-pointer"
            style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
            title="Send your current copied text once (never automatic)"
          >
            {isSendingClipboard ? <Loader2 className="w-3 h-3 animate-spin" /> : <Clipboard className="w-3 h-3 text-[#2F5BFF]" />}
            <span>Send Clipboard</span>
          </button>
          <span className="text-[10px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
            Max {maxTransferMb} MB
          </span>
        </div>
      </div>

      {clipboardNotice && (
        <div
          role="status"
          data-testid="support-clipboard-notice"
          className={`p-2 rounded-xl border text-[11px] font-medium ${
            clipboardNotice.kind === "error"
              ? "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              : clipboardNotice.kind === "success"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300"
          }`}
        >
          {clipboardNotice.message}
        </div>
      )}

      {pendingClipboardOffer && (
        <div
          role="region"
          aria-label="Incoming Clipboard Offer"
          data-testid="support-incoming-clipboard-banner"
          className="p-3 rounded-xl border border-[#2F5BFF]/40 bg-[#2F5BFF]/10 space-y-2 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
              <Clipboard className="w-3.5 h-3.5 text-[#2F5BFF] shrink-0" />
              <span>
                Clipboard from {pendingClipboardOffer.senderRole === "helper" ? "Remote Helper" : "Remote Computer"}
              </span>
            </span>
            <span className="text-[10px] font-mono" style={{ color: "var(--cs-text-secondary)" }}>
              {pendingClipboardOffer.charCount.toLocaleString()} chars
              {pendingClipboardOffer.truncated ? " (trimmed to 16,384)" : ""}
            </span>
          </div>
          <div
            className="p-2 rounded-lg border font-mono text-[11px] break-all"
            style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
          >
            {pendingClipboardOffer.preview}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => handleRespondClipboardOffer(true)}
              data-testid="support-accept-clipboard-btn"
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
            >
              Copy to My Clipboard
            </button>
            <button
              type="button"
              onClick={() => handleRespondClipboardOffer(false)}
              data-testid="support-dismiss-clipboard-btn"
              className="px-3 py-1.5 rounded-lg border text-[11px] font-medium hover:bg-slate-500/10 cursor-pointer"
              style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {pendingOffer && (
        <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2 text-xs">
          <div className="font-bold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
            <FileWarning className="w-4 h-4 text-amber-500 shrink-0" />
            <span>Incoming File Approval Required: {pendingOffer.name}</span>
          </div>
          <div className="font-mono text-[10px]" style={{ color: "var(--cs-text-secondary)" }}>
            Size: {(pendingOffer.size / 1024).toFixed(1)} KB · Channel xfer-{pendingOffer.xferIndex}
          </div>
          {pendingOffer.dangerous && (
            <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              Warning: Executable / script extension blocked from auto-open. File Scanner will run automatically.
            </div>
          )}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleRespondIncomingOffer(true)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
            >
              Accept &amp; Save As...
            </button>
            <button
              type="button"
              onClick={() => handleRespondIncomingOffer(false)}
              className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[11px] font-medium cursor-pointer"
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {activeTransfer && (
        <div className="p-2.5 rounded-xl border space-y-1.5 text-[11px]" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold truncate">{activeTransfer.name}</span>
            <span className="font-mono shrink-0">
              {activeTransfer.status === "TRANSFERRING"
                ? `${Math.round((activeTransfer.transferredBytes / Math.max(1, activeTransfer.totalBytes)) * 100)}%`
                : activeTransfer.status}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-[#2F5BFF] transition-all"
              style={{ width: `${Math.min(100, Math.round((activeTransfer.transferredBytes / Math.max(1, activeTransfer.totalBytes)) * 100))}%` }}
            />
          </div>
          {(activeTransfer.status === "WAITING_ACCEPT" || activeTransfer.status === "TRANSFERRING") && (
            <button
              type="button"
              onClick={handleCancelActiveTransfer}
              className="text-[10px] text-rose-500 font-semibold hover:underline cursor-pointer"
            >
              Cancel Transfer
            </button>
          )}
          {activeTransfer.error && <div className="text-[10px] text-rose-500">{activeTransfer.error}</div>}
          {activeTransfer.scanSummary && (
            <div className="pt-1 border-t flex flex-wrap items-center justify-between gap-2 text-[10px]" style={{ borderColor: "var(--cs-border)" }}>
              <span>
                Scan: <strong>{activeTransfer.scanSummary.peClass}</strong> · Alerts: <strong>{activeTransfer.scanSummary.yaraCount}</strong>
              </span>
              {activeTransfer.savePath && !activeTransfer.scanSummary.dangerousExtension && (
                <button
                  type="button"
                  onClick={() => (window as any).cybershield?.revealSupportFile?.({ filePath: activeTransfer.savePath })}
                  className="inline-flex items-center gap-1 text-[#2F5BFF] font-semibold hover:underline cursor-pointer"
                >
                  <FolderOpen className="w-3 h-3" />
                  <span>Show Saved File</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {iceDiag && (
        <div className="p-2 rounded-xl border text-[11px] flex flex-wrap items-center justify-between gap-2" style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}>
          <span className="inline-flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-[#2F5BFF]" />
            <span>{iceDiag.label}</span>
          </span>
          <span className="font-mono text-[10px]">
            {iceDiag.rttMs !== null ? `${iceDiag.rttMs} ms` : ""}
            {iceDiag.bitrateKbps !== null ? ` · ${iceDiag.bitrateKbps} kbps` : ""}
          </span>
        </div>
      )}

      <div className="flex-1 min-h-[140px] max-h-[210px] overflow-y-auto space-y-2 text-[11px]">
        {chatMessages.length === 0 ? (
          <div className="text-center py-6" style={{ color: "var(--cs-text-muted)" }}>
            Encrypted channel ready ({role === "recipient" ? "Get Help" : "Help Someone"}).
          </div>
        ) : (
          chatMessages.map((m) => (
            <div key={m.id} className="p-2 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
              <div className="flex justify-between text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                <strong style={{ color: "var(--cs-text-primary)" }}>{m.sender}</strong>
                <span>{m.time}</span>
              </div>
              <div className="mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>{m.text}</div>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSendChat} className="flex items-center gap-1.5 pt-2 border-t" style={{ borderColor: "var(--cs-border)" }}>
        <label className="p-1.5 rounded-lg border cursor-pointer" style={{ borderColor: "var(--cs-border)" }} title="Send a file">
          <Paperclip className="w-3.5 h-3.5" />
          <input type="file" onChange={handleStartFileOffer} className="hidden" />
        </label>
        <input
          type="text"
          value={chatDraft}
          onChange={(e) => setChatDraft(e.target.value)}
          placeholder="Send a message..."
          className="flex-1 h-8 px-2.5 rounded-xl border text-xs"
          style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
        />
        <button type="submit" aria-label="Send chat message" className="p-1.5 rounded-xl bg-[#2F5BFF] text-white cursor-pointer">
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Persistent High-Contrast Active Screen Sharing Banner (Recipient) */}
      {recipientSession?.state === "ACTIVE_VIEW_ONLY" && (
        <div
          role="status"
          className="rounded-2xl border-2 border-rose-500 bg-rose-600 text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-lg"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse shrink-0" />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold tracking-wide uppercase">
                {recipientSession.remoteControlAllowed
                  ? `CONNECTED — VIEW + INPUT CONTROL ACTIVE (${formatCountdown(recipientRemainingSecs)} LEFT)`
                  : `SCREEN SHARING ACTIVE — VIEW ONLY (${formatCountdown(recipientRemainingSecs)} LEFT)`}
              </div>
              <div className="text-[11px] text-rose-100 truncate">
                Helper <strong>{recipientSession.operatorName}</strong> ·{" "}
                {recipientSession.remoteControlAllowed
                  ? "Mouse & keyboard control ON (CyberShield prompts & windows remain locked)"
                  : "Remote input blocked · Audio disabled"}
                {activeSharedDisplay?.label ? ` · Screen: ${activeSharedDisplay.label}` : ""}
                {inputBlockNotice ? ` · Protected: ${inputBlockNotice}` : ""}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleToggleRecipientControl(!recipientSession.remoteControlAllowed)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
            >
              <MousePointer className="w-3.5 h-3.5" />
              <span>{recipientSession.remoteControlAllowed ? "Revoke Control" : "Allow Control"}</span>
            </button>
            <button
              type="button"
              onClick={() => handleStopRecipientSharing("Stopped immediately by recipient kill switch")}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-rose-700 hover:bg-rose-50 text-xs font-bold shadow cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop Sharing Immediately</span>
            </button>
          </div>
        </div>
      )}

      {/* Live Reconnect Progress Banner (Visible on Both Peers) */}
      {(recipientSession?.state === "ACTIVE_VIEW_ONLY" || helperSession?.state === "ACTIVE_VIEW_ONLY") &&
        (reconnectState.status === "reconnecting" || reconnectState.status === "grace_wait") && (
          <div
            role="status"
            data-testid="support-reconnect-banner"
            className="rounded-2xl border-2 border-amber-500/50 bg-amber-500/15 px-4 py-3 flex items-center gap-3 text-xs font-semibold text-amber-900 dark:text-amber-200"
          >
            <Loader2 className="w-4 h-4 animate-spin text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{formatReconnectBanner(reconnectState)}</span>
          </div>
        )}

      {/* Reconnect Exhaustion Teardown Notice */}
      {reconnectExhaustedNotice && (
        <div
          role="alert"
          data-testid="support-reconnect-exhausted"
          className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex items-center justify-between gap-3 text-xs font-semibold text-rose-700 dark:text-rose-300"
        >
          <span>{reconnectExhaustedNotice}</span>
          <button
            type="button"
            onClick={() => setReconnectExhaustedNotice(null)}
            className="text-[11px] underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Live UIPI / Secure-Desktop Pause Banner (Visible on Both Recipient & Helper) */}
      {(recipientSession?.state === "ACTIVE_VIEW_ONLY" || helperSession?.state === "ACTIVE_VIEW_ONLY") &&
        controlPauseState.paused && (
          <div
            role="alert"
            className="rounded-2xl border-2 border-amber-500/50 bg-amber-500/15 px-4 py-3 flex items-center gap-3 text-xs font-semibold text-amber-900 dark:text-amber-200"
          >
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>{controlPauseState.message || CONTROL_PAUSE_BANNER}</span>
          </div>
        )}

      {/* Rate-Cap Auto-Revoke Notice */}
      {(recipientSession?.state === "ACTIVE_VIEW_ONLY" || helperSession?.state === "ACTIVE_VIEW_ONLY") && rateCapNotice && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <span>{rateCapNotice}</span>
          <button
            type="button"
            onClick={() => setRateCapNotice(null)}
            className="text-[11px] font-semibold underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Disconnected Shared Display Warning */}
      {recipientSession?.state === "ACTIVE_VIEW_ONLY" && activeSharedDisplay?.disconnected && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>{translateSupportError("DISPLAY_NOT_FOUND")}</span>
        </div>
      )}

      {/* Top Mode Switcher */}
      <section className="cs2-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#2F5BFF]/10 border border-[#2F5BFF]/20 flex items-center justify-center shrink-0">
              <Headset className="w-5 h-5 text-[#2F5BFF]" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Remote Support
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                  View-Only Default · Verified Connections · Signed Log
                </span>
                {renderConnectionPathBadge()}
              </div>
              <p className="text-xs mt-1" style={{ color: "var(--cs-text-secondary)" }}>
                {!networkSettings.relayEnabled
                  ? "Internet relay disabled in Settings — direct same-Wi-Fi mode only."
                  : networkSettings.privacyRelayOnly
                    ? "Privacy Mode ON — your IP address stays hidden behind your relay server."
                    : networkSettings.relayUrl
                      ? "Cross-network relay ready — share a link, QR code, or 9-digit phone code."
                      : "Same-network (LAN) mode active — configure a Relay URL in Settings to connect across different networks."}
              </p>
            </div>
          </div>

          <div
            className="inline-flex p-1 rounded-xl border shrink-0"
            style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
          >
            <button
              type="button"
              onClick={() => {
                setMode("recipient");
                setInviteScamAck(false);
                setApprovalScamAck(false);
                setSasConfirmed(false);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                mode === "recipient" ? "bg-[#2F5BFF] text-white shadow-sm" : "hover:bg-slate-500/10"
              }`}
              style={mode !== "recipient" ? { color: "var(--cs-text-secondary)" } : undefined}
            >
              Get Help (Share Screen)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("helper");
                setInviteScamAck(false);
                setApprovalScamAck(false);
                setSasConfirmed(false);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                mode === "helper" ? "bg-[#2F5BFF] text-white shadow-sm" : "hover:bg-slate-500/10"
              }`}
              style={mode !== "helper" ? { color: "var(--cs-text-secondary)" } : undefined}
            >
              Help Someone
            </button>
          </div>
        </div>
      </section>

      {/* MODE 1: GET HELP (RECIPIENT) */}
      {mode === "recipient" && (
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                Get Help — Share Your Screen Safely
              </h3>
              <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
                Create a one-time help link, QR code, or 9-digit phone code. Nothing shares until you pick a screen and click Approve.
              </p>
            </div>

            {fleetStatus && !fleetStatus.running && !networkSettings.privacyRelayOnly && (
              <button
                type="button"
                onClick={handleEnableLanListener}
                disabled={isEnablingListener}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-medium cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{isEnablingListener ? "Starting Same-Wi-Fi Receiver..." : "Enable Same-Wi-Fi Receiver"}</span>
              </button>
            )}
          </div>

          {recipientError && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{recipientError}</span>
            </div>
          )}

          {recipientSession?.state === "ACTIVE_VIEW_ONLY" ? (
            /* Active Recipient Workspace */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-7 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <span className="text-xs font-semibold">Live Outgoing Screen (&quot;What Helper Sees&quot;)</span>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {recipientLaser && (
                      <span
                        data-testid="support-recipient-pointing-indicator"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35 font-semibold"
                      >
                        <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                        <span>Helper is pointing</span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setPrivacyMaskEnabled((p) => !p)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border cursor-pointer ${
                        privacyMaskEnabled ? "bg-[#2F5BFF] text-white border-[#2F5BFF]" : ""
                      }`}
                    >
                      {privacyMaskEnabled ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      <span>{privacyMaskEnabled ? "Privacy Mask: ON" : "Privacy Mask: OFF"}</span>
                    </button>
                    {privacyMaskEnabled && (
                      <label className="inline-flex items-center gap-1 cursor-pointer">
                        <input type="checkbox" checked={maskCenterBox} onChange={(e) => setMaskCenterBox(e.target.checked)} />
                        <span>Mask Center Area</span>
                      </label>
                    )}
                  </div>
                </div>
                <div className="relative rounded-2xl overflow-hidden border bg-slate-950 aspect-video" style={{ borderColor: "var(--cs-border)" }}>
                  <video ref={recipientPreviewRef} autoPlay playsInline muted className="w-full h-full object-contain" />
                  {recipientLaser && (
                    <div
                      data-testid="support-recipient-laser-dot"
                      className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2"
                      style={{
                        left: `${(recipientLaser.x * 100).toFixed(2)}%`,
                        top: `${(recipientLaser.y * 100).toFixed(2)}%`,
                      }}
                    >
                      <span
                        className={`block w-8 h-8 rounded-full border-2 border-rose-400/80 bg-rose-500/20 ${
                          recipientLaser.pulse ? "animate-ping" : ""
                        }`}
                      />
                      <span className="absolute left-1/2 top-1/2 w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-500 shadow-[0_0_12px_rgba(244,63,94,0.95)] ring-2 ring-white/90" />
                    </div>
                  )}
                </div>
                {renderStreamQualityToolbar()}
              </div>
              <div className="lg:col-span-5">{renderCoWorkPanel("recipient")}</div>
            </div>
          ) : verifiedLegacyInvite ? (
            /* Legacy SUP-* Code Approval Screen */
            <div className="p-4 rounded-2xl border space-y-4" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
              <div className="rounded-xl border-2 border-rose-500/45 bg-rose-500/10 p-3.5 flex items-start gap-2.5">
                <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <div className="font-bold text-rose-800 dark:text-rose-200">
                    Did someone contact you unexpectedly? Stop and click Decline.
                  </div>
                  <p style={{ color: "var(--cs-text-primary)" }}>
                    {verifiedLegacyInvite.helperIdentityNote || "Self-reported name — not verified"}. Confirm who they are directly before approving.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span style={{ color: "var(--cs-text-secondary)" }}>Helper Display Name:</span>
                <strong style={{ color: "var(--cs-text-primary)" }}>{verifiedLegacyInvite.operatorName}</strong>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                  Self-reported name — not verified
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {captureSources.map((src) => {
                  const selected = selectedSourceId === src.id;
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => setSelectedSourceId(src.id)}
                      className={`p-2 rounded-xl border text-left cursor-pointer ${
                        selected ? "border-[#2F5BFF] ring-2 ring-[#2F5BFF]/30 bg-[#2F5BFF]/5" : "hover:border-slate-400"
                      }`}
                    >
                      <div className="aspect-video rounded-lg overflow-hidden bg-slate-900 mb-1.5 flex items-center justify-center">
                        {src.thumbnailDataUrl ? (
                          <img src={src.thumbnailDataUrl} alt={src.name} className="w-full h-full object-cover" />
                        ) : (
                          <Monitor className="w-5 h-5 text-slate-500" />
                        )}
                      </div>
                      <div className="text-[11px] font-medium truncate">{src.name}</div>
                    </button>
                  );
                })}
              </div>
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-500/35 bg-amber-500/10 cursor-pointer text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={approvalScamAck}
                  onChange={(e) => setApprovalScamAck(e.target.checked)}
                  className="mt-0.5 accent-[#2F5BFF] shrink-0"
                />
                <span>I know who this person is, I expected their request right now, and I want to let them view my screen.</span>
              </label>
              <div className="flex justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setVerifiedLegacyInvite(null);
                    setApprovalScamAck(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-rose-500/45 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-bold cursor-pointer"
                >
                  Decline / Block
                </button>
                <button
                  type="button"
                  onClick={handleApproveAndShare}
                  disabled={!selectedSourceId || !approvalScamAck || isApproving}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                >
                  {isApproving ? "Starting View-Only Sharing..." : "Approve (Start View-Only Sharing)"}
                </button>
              </div>
            </div>
          ) : v2Invite ? (
            /* Active V2 Invite Created -> Waiting for Peer & Approval Screen */
            <div className="space-y-4">
              {!peerConnectedVia ? (
                <div className="p-4 rounded-2xl border space-y-4" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 font-medium">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Share the link, QR code, or 9-digit phone code with your helper...</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs font-mono" style={{ color: "var(--cs-text-secondary)" }}>
                      <Clock className="w-3.5 h-3.5" />
                      <span>Expires in {formatCountdown(recipientRemainingSecs)}</span>
                    </div>
                  </div>

                  {!v2Invite.relayUrl && (
                    <div className="p-3 rounded-xl border border-sky-500/30 bg-sky-500/10 text-xs" style={{ color: "var(--cs-text-primary)" }}>
                      Same-network (LAN) mode active — configure a Relay URL in Settings to connect across different networks.
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                    <div className="lg:col-span-8 space-y-3">
                      <div className="p-3.5 rounded-xl border space-y-1.5" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5" style={{ color: "var(--cs-text-muted)" }}>
                            <Link2 className="w-3.5 h-3.5 text-[#2F5BFF]" />
                            <span>Option 1: One-Click Invite Link (Verified Automatically)</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy("inviteLink", v2Invite.inviteLink)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs text-[#2F5BFF] font-medium cursor-pointer"
                            style={{ borderColor: "var(--cs-border)" }}
                          >
                            {copiedKey === "inviteLink" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copiedKey === "inviteLink" ? "Copied" : "Copy Link"}</span>
                          </button>
                        </div>
                        <div className="text-[11px] font-mono break-all select-all" style={{ color: "var(--cs-text-primary)" }}>
                          {v2Invite.inviteLink}
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl border flex items-center justify-between gap-3" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5" style={{ color: "var(--cs-text-muted)" }}>
                            <KeyRound className="w-3.5 h-3.5 text-[#2F5BFF]" />
                            <span>Option 2: 9-Digit Phone Code (Read Aloud)</span>
                          </div>
                          <div className="text-2xl font-bold font-mono tracking-widest text-[#2F5BFF] mt-1">
                            {v2Invite.dictationCode}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy("dictationCode", v2Invite.dictationCode)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs text-[#2F5BFF] font-medium cursor-pointer shrink-0"
                          style={{ borderColor: "var(--cs-border)" }}
                        >
                          {copiedKey === "dictationCode" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedKey === "dictationCode" ? "Copied" : "Copy Code"}</span>
                        </button>
                      </div>
                    </div>

                    <div className="lg:col-span-4 flex flex-col items-center justify-center gap-1">
                      <QrCodeSvg value={v2Invite.inviteLink} size={148} />
                      <span className="text-[10px]" style={{ color: "var(--cs-text-muted)" }}>
                        100% offline QR code
                      </span>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleCancelPendingV2Invite}
                      className="px-3.5 py-1.5 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
                    >
                      Cancel Invite
                    </button>
                  </div>
                </div>
              ) : (
                /* Peer Joined -> Recipient Approval & Channel Binding Gate */
                <div className="p-4 rounded-2xl border space-y-4" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <div className="rounded-xl border-2 border-rose-500/45 bg-rose-500/10 p-3.5 flex items-start gap-2.5">
                    <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs">
                      <div className="font-bold text-rose-800 dark:text-rose-200">
                        Did someone contact you unexpectedly? Stop and click Decline.
                      </div>
                      <p style={{ color: "var(--cs-text-primary)" }}>
                        Anyone can type any display name. Confirm you know who this is directly before sharing your screen.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span style={{ color: "var(--cs-text-secondary)" }}>Helper Display Name:</span>
                      <strong style={{ color: "var(--cs-text-primary)" }}>{peerDisplayName || "Remote Helper"}</strong>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                        Self-reported name — not verified
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={loadCaptureSources}
                      disabled={isLoadingSources}
                      className="inline-flex items-center gap-1 text-[11px] text-[#2F5BFF] hover:underline cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isLoadingSources ? "animate-spin" : ""}`} />
                      <span>Refresh Screens/Windows</span>
                    </button>
                  </div>

                  {/* Verification Result Box */}
                  {recipientBinding.status === "negotiating" && (
                    <div className="p-3 rounded-xl border border-sky-500/30 bg-sky-500/10 flex items-center gap-2 text-xs">
                      <Loader2 className="w-4 h-4 animate-spin text-[#2F5BFF]" />
                      <span>Checking security proof between both computers...</span>
                    </div>
                  )}

                  {recipientBinding.status === "verified" && recipientBinding.autoVerified && (
                    <div className="p-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>Invite link cryptographically verified</span>
                    </div>
                  )}

                  {recipientBinding.status === "verified" && recipientBinding.requiresSasConfirmation && (
                    <div className="p-3.5 rounded-xl border-2 border-[#2F5BFF]/40 bg-[#2F5BFF]/10 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                            Ask your helper to read their 6-digit Verification Code aloud:
                          </div>
                          <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                            Only continue if their code matches this exact number.
                          </div>
                        </div>
                        <div className="px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border text-2xl font-bold font-mono tracking-widest text-[#2F5BFF]">
                          {recipientBinding.sasFormatted || "—"}
                        </div>
                      </div>
                      <label className="flex items-start gap-2.5 pt-2 border-t border-[#2F5BFF]/20 cursor-pointer text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                        <input
                          type="checkbox"
                          checked={sasConfirmed}
                          onChange={(e) => setSasConfirmed(e.target.checked)}
                          className="mt-0.5 accent-[#2F5BFF] shrink-0"
                        />
                        <span>The 6-digit code matches what my helper read aloud</span>
                      </label>
                    </div>
                  )}

                  {/* Screen / App Window Picker */}
                  <div className="space-y-2">
                    <div className="text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                      Pick one screen or application window to share (audio stays muted):
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                      {captureSources.map((src) => {
                        const selected = selectedSourceId === src.id;
                        return (
                          <button
                            key={src.id}
                            type="button"
                            onClick={() => setSelectedSourceId(src.id)}
                            className={`p-2 rounded-xl border text-left cursor-pointer ${
                              selected ? "border-[#2F5BFF] ring-2 ring-[#2F5BFF]/30 bg-[#2F5BFF]/5" : "hover:border-slate-400"
                            }`}
                            style={!selected ? { borderColor: "var(--cs-border)", backgroundColor: "var(--cs-glass-elevated)" } : undefined}
                          >
                            <div className="aspect-video rounded-lg overflow-hidden bg-slate-900 mb-1.5 flex items-center justify-center">
                              {src.thumbnailDataUrl ? (
                                <img src={src.thumbnailDataUrl} alt={src.name} className="w-full h-full object-cover" />
                              ) : (
                                <Monitor className="w-5 h-5 text-slate-500" />
                              )}
                            </div>
                            <div className="text-[11px] font-medium truncate">{src.name}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Permissions + Pre-Capture Privacy Mask */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-xl border space-y-2" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                      <div className="font-semibold">Permissions (View-Only Default)</div>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={grantFileTransfer} onChange={(e) => setGrantFileTransfer(e.target.checked)} className="accent-[#2F5BFF]" />
                        <span>Allow File Offers (Requires Accept Each Time)</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={grantDiagnostics} onChange={(e) => setGrantDiagnostics(e.target.checked)} className="accent-[#2F5BFF]" />
                        <span>Allow Read-Only Diagnostics</span>
                      </label>
                    </div>
                    <div className="p-3 rounded-xl border space-y-2" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                      <div className="font-semibold">Privacy Masking (Blackout Before Send)</div>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={privacyMaskEnabled} onChange={(e) => setPrivacyMaskEnabled(e.target.checked)} className="accent-[#2F5BFF]" />
                        <span>Enable Blackout Masking</span>
                      </label>
                      <div className="flex flex-wrap gap-3 text-[11px] pl-4">
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input type="checkbox" checked={maskTopBar} onChange={(e) => setMaskTopBar(e.target.checked)} />
                          <span>Top Bar</span>
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input type="checkbox" checked={maskBottomBar} onChange={(e) => setMaskBottomBar(e.target.checked)} />
                          <span>Taskbar</span>
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input type="checkbox" checked={maskCenterBox} onChange={(e) => setMaskCenterBox(e.target.checked)} />
                          <span>Center Zone</span>
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Fresh Unchecked Confirmation */}
                  <div className="p-3 rounded-xl border border-amber-500/35 bg-amber-500/10">
                    <label className="flex items-start gap-2.5 cursor-pointer text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                      <input
                        type="checkbox"
                        checked={approvalScamAck}
                        onChange={(e) => setApprovalScamAck(e.target.checked)}
                        className="mt-0.5 accent-[#2F5BFF] shrink-0"
                      />
                      <span>I know who this person is, I expected their request right now, and I want to let them view my screen.</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleCancelPendingV2Invite}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-500/45 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-bold cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Decline / Block</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleApproveAndShare}
                      disabled={
                        recipientBinding.status !== "verified" ||
                        (recipientBinding.requiresSasConfirmation && !sasConfirmed) ||
                        !selectedSourceId ||
                        !approvalScamAck ||
                        isApproving
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer"
                    >
                      {isApproving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{isApproving ? "Starting View-Only Sharing..." : "Approve (Start View-Only Sharing)"}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Step 1: Scam Interstitial + Create Help Invite */
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-amber-500/45 bg-amber-500/10 p-4 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1.5 text-xs">
                    <div className="text-sm font-bold text-amber-900 dark:text-amber-200">
                      Stop if someone contacted you unexpectedly
                    </div>
                    <ul className="list-disc pl-4 space-y-1" style={{ color: "var(--cs-text-primary)" }}>
                      <li>
                        Only share your screen if <strong>YOU</strong> reached out to this person for help.
                      </li>
                      <li>
                        Banks, Microsoft, government agencies, and tech support will <strong>never</strong> call, text, or email asking you to share your screen to fix a virus or issue a refund.
                      </li>
                      <li>
                        Sharing always starts <strong>View-Only</strong> — they cannot click or type unless you turn on control later, and you can stop at any moment.
                      </li>
                    </ul>
                  </div>
                </div>
                <label className="flex items-start gap-2.5 pt-2 border-t border-amber-500/25 cursor-pointer text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  <input
                    type="checkbox"
                    checked={inviteScamAck}
                    onChange={(e) => setInviteScamAck(e.target.checked)}
                    className="mt-0.5 accent-[#2F5BFF] shrink-0"
                  />
                  <span>
                    I asked this person for help myself — nobody called, messaged, or emailed me unexpectedly asking for access.
                  </span>
                </label>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                <div className="flex-1 max-w-sm space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    This Computer&apos;s Name
                  </label>
                  <input
                    type="text"
                    value={targetNameInput}
                    onChange={(e) => setTargetNameInput(e.target.value)}
                    maxLength={64}
                    className="w-full px-3 py-2 rounded-xl border text-xs"
                    style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Invite Expires In
                  </label>
                  <select
                    value={inviteMinutes}
                    onChange={(e) => setInviteMinutes(Number(e.target.value))}
                    className="px-3 py-2 rounded-xl border text-xs"
                    style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                  >
                    <option value={10}>10 Minutes</option>
                    <option value={15}>15 Minutes</option>
                    <option value={30}>30 Minutes</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={handleCreateV2HelpInvite}
                  disabled={!inviteScamAck || isCreatingInvite}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer"
                >
                  {isCreatingInvite && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isCreatingInvite ? "Creating Invite..." : "Create Help Invite"}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked disabled className="accent-[#2F5BFF]" />
                    <span>View-Only Default</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={reqFileTransfer} onChange={(e) => setReqFileTransfer(e.target.checked)} className="accent-[#2F5BFF]" />
                    <span>Allow File Transfer</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={reqDiagnostics} onChange={(e) => setReqDiagnostics(e.target.checked)} className="accent-[#2F5BFF]" />
                    <span>Allow Read-Only Diagnostics</span>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={() => setShowLegacyBox((s) => !s)}
                  className="text-[11px] text-[#2F5BFF] hover:underline cursor-pointer"
                >
                  {showLegacyBox ? "Hide Legacy SUP-* Entry" : "Have a legacy SUP-* code?"}
                </button>
              </div>

              {showLegacyBox && (
                <div className="p-3.5 rounded-xl border space-y-3" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <div className="text-xs font-semibold">Legacy Local Network SUP-* Code Entry</div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={legacyServerUrl}
                      onChange={(e) => setLegacyServerUrl(e.target.value)}
                      placeholder="Optional https://192.168.x.x:18495"
                      className="px-3 py-1.5 rounded-xl border text-xs font-mono"
                      style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                    />
                    <input
                      type="text"
                      value={legacyTlsFingerprint}
                      onChange={(e) => setLegacyTlsFingerprint(e.target.value)}
                      placeholder="Host TLS SHA-256"
                      className="px-3 py-1.5 rounded-xl border text-xs font-mono"
                      style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={legacyCodeInput}
                        onChange={(e) => setLegacyCodeInput(e.target.value.toUpperCase())}
                        placeholder="SUP-XXXX-XXXX"
                        className="flex-1 px-3 py-1.5 rounded-xl border text-xs font-mono uppercase"
                        style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                      />
                      <button
                        type="button"
                        onClick={handleVerifyLegacyInvite}
                        disabled={!legacyCodeInput.trim()}
                        className="px-3 py-1.5 rounded-xl bg-[#2F5BFF] text-white text-xs font-medium cursor-pointer disabled:opacity-45"
                      >
                        Check
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* MODE 2: HELP SOMEONE (HELPER) */}
      {mode === "helper" && (
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Help Someone — Connect With Link or 9-Digit Code
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
              Paste the invite link or type the 9-digit phone code they shared with you. No IP addresses or technical setup needed.
            </p>
          </div>

          {helperError && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{helperError}</span>
            </div>
          )}

          {!helperSession ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-4 space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Your Display Name (Shown to Them)
                  </label>
                  <input
                    type="text"
                    value={helperNameInput}
                    onChange={(e) => setHelperNameInput(e.target.value)}
                    maxLength={64}
                    className="w-full px-3 py-2 rounded-xl border text-xs"
                    style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                  />
                </div>
                <div className="md:col-span-6 space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Invite Link or 9-Digit Help Code
                  </label>
                  <input
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="cybershield://join#... or 123 456 789"
                    className="w-full px-3 py-2 rounded-xl border text-xs font-mono"
                    style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={handleHelperConnect}
                    disabled={!joinInput.trim() || isJoining}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                  >
                    {isJoining ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
                    <span>{isJoining ? "Connecting..." : "Connect"}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : helperSession.state === "AWAITING_APPROVAL" ? (
            <div className="p-4 rounded-2xl border space-y-3" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-amber-600 dark:text-amber-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Connected — waiting for them to pick a screen and click Approve...</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-mono" style={{ color: "var(--cs-text-secondary)" }}>
                  <Clock className="w-3.5 h-3.5" />
                  <span>Expires in {formatCountdown(helperRemainingSecs)}</span>
                </div>
              </div>

              {helperBinding.status === "verified" && helperBinding.autoVerified && (
                <div className="p-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Invite link verified — waiting for the other person to approve screen sharing.</span>
                </div>
              )}

              {helperBinding.status === "verified" && helperBinding.requiresSasConfirmation && (
                <div className="p-4 rounded-xl border-2 border-[#2F5BFF]/40 bg-[#2F5BFF]/10 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold" style={{ color: "var(--cs-text-primary)" }}>
                      6-Digit Verification Code
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      Read this 6-digit code aloud to the person you&apos;re helping, then wait for them to approve.
                    </div>
                  </div>
                  <div className="px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border text-2xl font-bold font-mono tracking-widest text-[#2F5BFF]">
                    {helperBinding.sasFormatted || "—"}
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleEndHelperSession}
                  className="px-3.5 py-1.5 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
                >
                  Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  <div>
                    <div className="text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                      Viewing {helperSession.targetName || "Remote Computer"}
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      {formatCountdown(helperRemainingSecs)} remaining
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {renderConnectionPathBadge()}
                  <button
                    type="button"
                    onClick={() => setHelperLaserEnabled((prev) => !prev)}
                    data-testid="support-helper-laser-toggle"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                      helperLaserEnabled
                        ? "bg-rose-600 text-white border-rose-500 shadow-sm"
                        : "hover:bg-slate-500/10"
                    }`}
                    style={!helperLaserEnabled ? { borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" } : undefined}
                    title="Point on their screen without clicking or controlling"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>{helperLaserEnabled ? "Laser Pointer: ON" : "Laser Pointer"}</span>
                  </button>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                      helperSession.remoteControlAllowed
                        ? "bg-amber-500/10 text-amber-600 border-amber-500/25"
                        : "bg-[#2F5BFF]/10 text-[#2F5BFF] border-[#2F5BFF]/25"
                    }`}
                  >
                    {helperSession.remoteControlAllowed ? <MousePointer className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{helperSession.remoteControlAllowed ? "VIEW + INPUT CONTROL" : "VIEW-ONLY MODE"}</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleEndHelperSession}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>End Session</span>
                  </button>
                </div>
              </div>

              {renderStreamQualityToolbar()}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                <div className="lg:col-span-8 space-y-2">
                  <div className="relative rounded-2xl overflow-hidden border bg-slate-950 aspect-video flex items-center justify-center" style={{ borderColor: "var(--cs-border)" }}>
                    <video
                      ref={remoteVideoRef}
                      autoPlay
                      playsInline
                      muted
                      tabIndex={0}
                      onMouseMove={handleVideoMouseMove}
                      onMouseDown={handleVideoMouseDown}
                      onMouseUp={handleVideoMouseUp}
                      onContextMenu={(e) => {
                        if (helperSession.remoteControlAllowed) {
                          e.preventDefault();
                        }
                      }}
                      onWheel={handleVideoWheel}
                      onKeyDown={(e) => handleVideoKey(true, e)}
                      onKeyUp={(e) => handleVideoKey(false, e)}
                      onBlur={() => releaseHeldHelperInputs(helperSession.controlEpoch, true)}
                      className={`w-full h-full object-contain outline-none ${
                        helperLaserEnabled || helperSession.remoteControlAllowed ? "cursor-crosshair" : "cursor-default"
                      }`}
                    />
                    {helperLaserEnabled && helperLaserPreview && (
                      <div
                        className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2"
                        style={{
                          left: `${(helperLaserPreview.x * 100).toFixed(2)}%`,
                          top: `${(helperLaserPreview.y * 100).toFixed(2)}%`,
                        }}
                      >
                        <span
                          className={`block w-7 h-7 rounded-full border-2 border-rose-400/75 bg-rose-500/15 ${
                            helperLaserPreview.pulse ? "animate-ping" : ""
                          }`}
                        />
                        <span className="absolute left-1/2 top-1/2 w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-500 ring-2 ring-white/80" />
                      </div>
                    )}
                    {!helperVideoConnected && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs">
                        <Loader2 className="w-5 h-5 animate-spin text-[#2F5BFF]" />
                        <span>Waiting for shared video stream...</span>
                      </div>
                    )}
                  </div>
                  {(ctrlAltDelNotice || helperSharedDisplay?.label || helperSharedDisplay?.disconnected) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      {helperSharedDisplay?.label && (
                        <span>
                          Screen: <strong>{helperSharedDisplay.label}</strong>
                          {helperSharedDisplay.disconnected ? " (disconnected — awaiting updated screen)" : ""}
                        </span>
                      )}
                      {ctrlAltDelNotice && (
                        <span className="text-amber-700 dark:text-amber-300 font-medium">{ctrlAltDelNotice}</span>
                      )}
                    </div>
                  )}
                </div>
                <div className="lg:col-span-4">{renderCoWorkPanel("helper")}</div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* SQLite Session History & Report Export */}
      <section className="cs2-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#2F5BFF]" />
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Remote Support Activity Log (Signed SQLite Trail)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportAuditPdf}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs cursor-pointer"
              style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
            >
              <Download className="w-3 h-3" />
              <span>Export Signed PDF Report</span>
            </button>
            <button
              type="button"
              onClick={handleExportAuditJson}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs cursor-pointer"
              style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
            >
              <Download className="w-3 h-3" />
              <span>Export JSON Proof</span>
            </button>
            <button
              type="button"
              onClick={loadHostContext}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs cursor-pointer"
              style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {auditHistory.length === 0 ? (
          <p className="text-xs py-3" style={{ color: "var(--cs-text-muted)" }}>
            No remote support sessions recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-muted)" }}>
                  <th className="py-2 pr-3 font-medium">Session ID</th>
                  <th className="py-2 px-3 font-medium">Event</th>
                  <th className="py-2 px-3 font-medium">Helper</th>
                  <th className="py-2 px-3 font-medium">Computer</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 pl-3 font-medium text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const crossWitnessedSessionIds = new Set(
                    auditHistory
                      .filter((item) => item.event === "PEER_AUDIT_WITNESS_VERIFIED")
                      .map((item) => item.sessionId)
                  );
                  return auditHistory.map((entry) => (
                    <tr key={entry.id} className="border-b last:border-b-0" style={{ borderColor: "var(--cs-border)" }}>
                      <td className="py-2.5 pr-3 font-mono text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                        {entry.sessionId.slice(0, 8)}...
                      </td>
                      <td className="py-2.5 px-3 font-medium">
                        <span>{entry.event}</span>
                        {crossWitnessedSessionIds.has(entry.sessionId) && (
                          <span
                            data-testid="support-cross-witnessed-badge"
                            className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                          >
                            Cross-Witnessed
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3" style={{ color: "var(--cs-text-secondary)" }}>{entry.operatorName}</td>
                      <td className="py-2.5 px-3" style={{ color: "var(--cs-text-secondary)" }}>{entry.targetName || "—"}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                            entry.state === "ACTIVE_VIEW_ONLY"
                              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                              : entry.state === "AWAITING_APPROVAL"
                                ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                : "bg-slate-500/10 text-slate-500"
                          }`}
                        >
                          {entry.state}
                        </span>
                      </td>
                      <td className="py-2.5 pl-3 text-right text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                        {new Date(entry.timestamp).toLocaleString()}
                      </td>
                    </tr>
                  ));
                })()}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
