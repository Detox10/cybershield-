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
} from "lucide-react";
import {
  CaptureSourceItem,
  FleetListenerStatus,
  SupportAuditEntry,
  SupportSessionState,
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

type SupportMode = "helper" | "recipient";

interface HelperSession {
  sessionId: string;
  code: string;
  numericId?: string;
  tlsFingerprint?: string | null;
  operatorName: string;
  targetName: string | null;
  state: SupportSessionState;
  remoteControlAllowed: boolean;
  controlEpoch: number;
  hostToken: string;
  expiresAt: string;
}

interface VerifiedInviteInfo {
  sessionId: string;
  numericId?: string;
  operatorName: string;
  helperIdentityVerified: boolean;
  helperIdentityNote: string;
  state: SupportSessionState;
  expiresAt: string;
  requestedScopes?: {
    viewOnly?: boolean;
    remoteControl?: boolean;
    fileTransfer?: boolean;
    diagnostics?: boolean;
    durationMinutes?: number;
  };
}

interface RecipientSession {
  sessionId: string;
  operatorName: string;
  targetName: string;
  state: SupportSessionState;
  remoteControlAllowed: boolean;
  controlEpoch: number;
  targetToken: string;
  expiresAt?: string;
}

interface PendingIncomingFile {
  transferId: string;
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

interface IceDiagnostics {
  candidateType: string;
  localAddress: string;
  remoteAddress: string;
  rttMs: number | null;
  bitrateKbps: number | null;
}

function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Server URL must start with https:// (recommended) or http://");
  }
  return parsed.origin;
}

async function callSupportTransport(
  remoteServerUrl: string,
  action: "inspect" | "approve" | "status" | "signal" | "poll" | "stop" | "control",
  payload: Record<string, any>,
  token?: string,
  tlsFingerprint?: string
) {
  const base = remoteServerUrl.trim();
  if (!base) {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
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

  const origin = normalizeServerUrl(base);
  const endpoint = `/api/support/${action}`;
  const cy = typeof window !== "undefined" ? (window as any).cybershield : null;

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
  const [mode, setMode] = useState<SupportMode>("helper");
  const [fleetStatus, setFleetStatus] = useState<FleetListenerStatus | null>(null);
  const [isEnablingListener, setIsEnablingListener] = useState(false);
  const [iceServers, setIceServers] = useState<RTCIceServer[]>([]);
  const [maxTransferMb, setMaxTransferMb] = useState<number>(50);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [auditHistory, setAuditHistory] = useState<SupportAuditEntry[]>([]);

  // Helper Mode State
  const [operatorName, setOperatorName] = useState<string>("Support Operator");
  const [helperSession, setHelperSession] = useState<HelperSession | null>(null);
  const [helperError, setHelperError] = useState<string | null>(null);
  const [helperVideoConnected, setHelperVideoConnected] = useState<boolean>(false);
  const [remainingSecs, setRemainingSecs] = useState<number>(0);

  // Recipient Mode State
  const [targetServerUrl, setTargetServerUrl] = useState<string>("");
  const [targetTlsFingerprint, setTargetTlsFingerprint] = useState<string>("");
  const [inviteCodeInput, setInviteCodeInput] = useState<string>("");
  const [targetNameInput, setTargetNameInput] = useState<string>("My Workstation");
  const [verifiedInvite, setVerifiedInvite] = useState<VerifiedInviteInfo | null>(null);
  const [captureSources, setCaptureSources] = useState<CaptureSourceItem[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [recipientSession, setRecipientSession] = useState<RecipientSession | null>(null);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [isLoadingSources, setIsLoadingSources] = useState<boolean>(false);
  const [recipientRemainingSecs, setRecipientRemainingSecs] = useState<number>(0);

  // Invite scopes & Recipient permissions
  const [reqFileTransfer, setReqFileTransfer] = useState<boolean>(true);
  const [reqDiagnostics, setReqDiagnostics] = useState<boolean>(true);
  const [inviteMinutes, setInviteMinutes] = useState<number>(15);
  const [grantFileTransfer, setGrantFileTransfer] = useState<boolean>(true);
  const [grantDiagnostics, setGrantDiagnostics] = useState<boolean>(true);

  // Capture-side Privacy Masking (on Recipient before sending)
  const [privacyMaskEnabled, setPrivacyMaskEnabled] = useState<boolean>(false);
  const [maskTopBar, setMaskTopBar] = useState<boolean>(true);
  const [maskBottomBar, setMaskBottomBar] = useState<boolean>(true);
  const [maskCenterBox, setMaskCenterBox] = useState<boolean>(false);

  // Scam-safety consent checkboxes (strictly non-sticky: default false, never persisted)
  const [inviteScamAck, setInviteScamAck] = useState<boolean>(false);
  const [approvalScamAck, setApprovalScamAck] = useState<boolean>(false);

  // Co-Work Chat, Real Chunked File Transfer & Diagnostics
  const [chatMessages, setChatMessages] = useState<Array<{ id: string; sender: string; text: string; time: string }>>([]);
  const [chatDraft, setChatDraft] = useState<string>("");
  const [pendingOffer, setPendingOffer] = useState<PendingIncomingFile | null>(null);
  const [activeTransfer, setActiveTransfer] = useState<ActiveTransferState | null>(null);
  const [iceDiag, setIceDiag] = useState<IceDiagnostics | null>(null);
  const [inputBlockNotice, setInputBlockNotice] = useState<string | null>(null);

  // Acquire reference-counted inputLock whenever recipient approval or incoming file-offer prompts are visible
  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.setInputLock || !verifiedInvite) return;
    const lockId = "remote-support-pending-approval";
    cy.setInputLock({ lockId, locked: true, reason: "session-approval-dialog" }).catch(() => {});
    return () => {
      cy.setInputLock({ lockId, locked: false }).catch(() => {});
    };
  }, [verifiedInvite]);

  useEffect(() => {
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.setInputLock || !pendingOffer) return;
    const lockId = "remote-support-file-offer";
    cy.setInputLock({ lockId, locked: true, reason: "incoming-file-accept-dialog" }).catch(() => {});
    return () => {
      cy.setInputLock({ lockId, locked: false }).catch(() => {});
    };
  }, [pendingOffer]);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const recipientPreviewRef = useRef<HTMLVideoElement | null>(null);
  const helperPcRef = useRef<RTCPeerConnection | null>(null);
  const targetPcRef = useRef<RTCPeerConnection | null>(null);
  const rawScreenStreamRef = useRef<MediaStream | null>(null);
  const outgoingStreamRef = useRef<MediaStream | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskAnimRef = useRef<number | null>(null);
  const maskSourceVideoRef = useRef<HTMLVideoElement | null>(null);
  const maskFlagsRef = useRef({ enabled: false, topBar: true, bottomBar: true, centerBox: false });

  const helperSignalCursorRef = useRef<number>(0);
  const targetSignalCursorRef = useRef<number>(0);
  const helperOfferSentRef = useRef<boolean>(false);
  const dataChannelRef = useRef<RTCDataChannel | null>(null);

  // Transfer tracking refs
  const outgoingFileRef = useRef<{ transferId: string; bytes: Uint8Array; name: string; cancelled: boolean } | null>(null);
  const incomingAssemblerRef = useRef<{
    transferId: string;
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

  const prevBytesSentRef = useRef<{ bytes: number; ts: number }>({ bytes: 0, ts: 0 });
  const recipientSessionRef = useRef<RecipientSession | null>(null);
  recipientSessionRef.current = recipientSession;

  maskFlagsRef.current = {
    enabled: privacyMaskEnabled,
    topBar: maskTopBar,
    bottomBar: maskBottomBar,
    centerBox: maskCenterBox,
  };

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
    } catch (err) {
      console.error("Failed to load remote support context:", err);
    }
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
    dataChannelRef.current = null;
    helperSignalCursorRef.current = 0;
    helperOfferSentRef.current = false;
    setHelperVideoConnected(false);
    setIceDiag(null);
  }, []);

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
    if (targetPcRef.current) {
      try {
        targetPcRef.current.close();
      } catch (_) {}
      targetPcRef.current = null;
    }
    dataChannelRef.current = null;
    targetSignalCursorRef.current = 0;
    setIceDiag(null);
  }, []);

  useEffect(() => {
    loadHostContext();
    return () => {
      cleanupHelperPeer();
      cleanupRecipientMedia();
    };
  }, [loadHostContext, cleanupHelperPeer, cleanupRecipientMedia]);

  // Never-auto-acting pre-fill from verified cybershield://join link after explicit user modal confirmation
  useEffect(() => {
    if (!prefillJoinCode?.code) return;
    setMode("recipient");
    setInviteCodeInput(prefillJoinCode.code.toUpperCase());
    setVerifiedInvite(null);
    setSelectedSourceId("");
    setApprovalScamAck(false);
    setRecipientError(null);
  }, [prefillJoinCode]);

  // Countdown timers
  useEffect(() => {
    if (!helperSession || helperSession.state === "ENDED") {
      setRemainingSecs(0);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(helperSession.expiresAt).getTime() - Date.now()) / 1000));
      setRemainingSecs(diff);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [helperSession]);

  useEffect(() => {
    if (!recipientSession || recipientSession.state !== "ACTIVE_VIEW_ONLY" || !recipientSession.expiresAt) {
      setRecipientRemainingSecs(0);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(recipientSession.expiresAt!).getTime() - Date.now()) / 1000));
      setRecipientRemainingSecs(diff);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [recipientSession]);

  // WebRTC getStats() Connection Diagnostics Polling (2s during active session)
  useEffect(() => {
    const pc = mode === "helper" ? helperPcRef.current : targetPcRef.current;
    const active =
      (mode === "helper" && helperSession?.state === "ACTIVE_VIEW_ONLY") ||
      (mode === "recipient" && recipientSession?.state === "ACTIVE_VIEW_ONLY");
    if (!pc || !active) return;

    const pollStats = async () => {
      try {
        const stats = await pc.getStats();
        let selectedPair: any = null;
        const localCands = new Map<string, any>();
        const remoteCands = new Map<string, any>();
        let videoBytes = 0;

        stats.forEach((report: any) => {
          if (report.type === "local-candidate") localCands.set(report.id, report);
          if (report.type === "remote-candidate") remoteCands.set(report.id, report);
          if (report.type === "candidate-pair" && (report.nominated || report.state === "succeeded")) {
            selectedPair = report;
          }
          if ((report.type === "outbound-rtp" || report.type === "inbound-rtp") && report.kind === "video") {
            videoBytes += Number(report.bytesSent ?? report.bytesReceived ?? 0);
          }
        });

        const now = Date.now();
        let bitrateKbps: number | null = null;
        if (prevBytesSentRef.current.ts > 0 && videoBytes >= prevBytesSentRef.current.bytes) {
          const dtSec = Math.max(0.5, (now - prevBytesSentRef.current.ts) / 1000);
          bitrateKbps = Math.round(((videoBytes - prevBytesSentRef.current.bytes) * 8) / dtSec / 1000);
        }
        prevBytesSentRef.current = { bytes: videoBytes, ts: now };

        if (selectedPair) {
          const lc = localCands.get(selectedPair.localCandidateId);
          const rc = remoteCands.get(selectedPair.remoteCandidateId);
          setIceDiag({
            candidateType: `${lc?.candidateType || "unknown"} -> ${rc?.candidateType || "unknown"}`,
            localAddress: lc ? `${lc.address || lc.ip || "?"}:${lc.port || ""}` : "—",
            remoteAddress: rc ? `${rc.address || rc.ip || "?"}:${rc.port || ""}` : "—",
            rttMs:
              typeof selectedPair.currentRoundTripTime === "number"
                ? Math.round(selectedPair.currentRoundTripTime * 1000)
                : null,
            bitrateKbps,
          });
        }
      } catch (_) {}
    };

    const timer = setInterval(pollStats, 2000);
    return () => clearInterval(timer);
  }, [mode, helperSession?.state, recipientSession?.state, helperVideoConnected]);

  // --- DataChannel Protocol Message Dispatcher ---
  const sendDcJson = useCallback((obj: Record<string, any>) => {
    const dc = dataChannelRef.current;
    if (dc && dc.readyState === "open") {
      dc.send(JSON.stringify(obj));
    }
  }, []);

  const pumpOutgoingChunks = useCallback(async (startIndex: number) => {
    const dc = dataChannelRef.current;
    const out = outgoingFileRef.current;
    if (!dc || dc.readyState !== "open" || !out || out.cancelled) return;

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
    sendDcJson({ kind: "file-complete", transferId: out.transferId });
  }, [sendDcJson]);

  const finalizeIncomingAssembly = useCallback(async () => {
    const asm = incomingAssemblerRef.current;
    if (!asm || asm.cancelled) return;
    if (asm.receivedCount !== asm.totalChunks) {
      sendDcJson({
        kind: "file-resume-req",
        transferId: asm.transferId,
        nextExpectedIndex: asm.chunks.findIndex((c) => !c),
      });
      return;
    }

    setActiveTransfer((prev) =>
      prev && prev.transferId === asm.transferId ? { ...prev, status: "SCANNING" } : prev
    );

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
  }, [maxTransferMb, sendDcJson]);

  const attachDataChannelHandlers = useCallback(
    (dc: RTCDataChannel, role: SupportMode) => {
      dataChannelRef.current = dc;
      dc.binaryType = "arraybuffer";
      dc.onmessage = async (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          const asm = incomingAssemblerRef.current;
          if (!asm || asm.cancelled) return;
          try {
            const { transferId, chunkIndex, payload } = decodeChunkFrame(ev.data);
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
          return;
        }

        try {
          const msg = JSON.parse(String(ev.data || "{}"));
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
          } else if (msg.kind === "control-consent" && role === "helper") {
            setHelperSession((prev) =>
              prev
                ? {
                    ...prev,
                    remoteControlAllowed: Boolean(msg.allowed),
                    controlEpoch: Number.isInteger(Number(msg.controlEpoch))
                      ? Number(msg.controlEpoch)
                      : prev.controlEpoch,
                  }
                : null
            );
          } else if (msg.kind === "input-event" && role === "recipient") {
            const activeRec = recipientSessionRef.current;
            if (!activeRec || activeRec.state !== "ACTIVE_VIEW_ONLY" || !activeRec.remoteControlAllowed) {
              return; // strictly ignore whenever recipient input consent is OFF
            }
            const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
            if (cy?.injectSupportInput) {
              const injRes = await cy.injectSupportInput({
                sessionId: activeRec.sessionId,
                targetToken: activeRec.targetToken,
                controlEpoch: Number.isInteger(Number(msg.controlEpoch))
                  ? Number(msg.controlEpoch)
                  : activeRec.controlEpoch,
                kind: msg.inputKind,
                nx: msg.nx,
                ny: msg.ny,
                vk: msg.vk,
                deltaY: msg.deltaY,
              });
              if (injRes?.dropped) {
                setInputBlockNotice(injRes.error || injRes.reason || "Input blocked by safety lock");
              }
            }
          } else if (msg.kind === "file-offer") {
            setPendingOffer({
              transferId: String(msg.transferId),
              name: String(msg.name || "file"),
              size: Number(msg.size) || 0,
              mimeType: String(msg.mimeType || "application/octet-stream"),
              sha256: String(msg.sha256 || ""),
              totalChunks: Number(msg.totalChunks) || 1,
              dangerous: isDangerousFilename(String(msg.name || "")),
            });
          } else if (msg.kind === "file-accept") {
            if (outgoingFileRef.current?.transferId === msg.transferId) {
              setActiveTransfer((prev) =>
                prev ? { ...prev, status: "TRANSFERRING" } : null
              );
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
        } catch (_) {}
      };
    },
    [finalizeIncomingAssembly, pumpOutgoingChunks]
  );

  // --- Helper WebRTC Poll Loop ---
  useEffect(() => {
    if (!helperSession || (helperSession.state !== "AWAITING_APPROVAL" && helperSession.state !== "ACTIVE_VIEW_ONLY")) {
      return;
    }

    let cancelled = false;
    const pollStep = async () => {
      try {
        const statusRes = await callSupportTransport(
          "",
          "status",
          { sessionId: helperSession.sessionId },
          helperSession.hostToken
        );
        if (cancelled) return;

        if (!statusRes?.ok || statusRes.state === "ENDED") {
          cleanupHelperPeer();
          setHelperSession((prev) => (prev ? { ...prev, state: "ENDED", remoteControlAllowed: false } : null));
          setInviteScamAck(false);
          loadHostContext();
          return;
        }

        if (statusRes.state === "AWAITING_APPROVAL") return;

        if (
          helperSession.state !== "ACTIVE_VIEW_ONLY" ||
          helperSession.remoteControlAllowed !== Boolean(statusRes.remoteControlAllowed) ||
          helperSession.controlEpoch !== Number(statusRes.controlEpoch || 0)
        ) {
          setHelperSession((prev) =>
            prev
              ? {
                  ...prev,
                  state: "ACTIVE_VIEW_ONLY",
                  targetName: statusRes.targetName || prev.targetName,
                  remoteControlAllowed: Boolean(statusRes.remoteControlAllowed),
                  controlEpoch: Number(statusRes.controlEpoch || 0),
                }
              : null
          );
          loadHostContext();
        }

        if (!helperPcRef.current) {
          const pc = new RTCPeerConnection({ iceServers });
          helperPcRef.current = pc;
          pc.addTransceiver("video", { direction: "recvonly" });

          const dc = pc.createDataChannel("cybershield-cowork");
          attachDataChannelHandlers(dc, "helper");

          pc.ontrack = (ev) => {
            if (remoteVideoRef.current && ev.streams[0]) {
              remoteVideoRef.current.srcObject = ev.streams[0];
              setHelperVideoConnected(true);
            }
          };

          pc.onicecandidate = async (ev) => {
            if (ev.candidate) {
              await callSupportTransport(
                "",
                "signal",
                { sessionId: helperSession.sessionId, type: "ice-candidate", payload: ev.candidate.toJSON() },
                helperSession.hostToken
              );
            }
          };

          if (!helperOfferSentRef.current) {
            helperOfferSentRef.current = true;
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await callSupportTransport(
              "",
              "signal",
              { sessionId: helperSession.sessionId, type: "offer", payload: { type: offer.type, sdp: offer.sdp } },
              helperSession.hostToken
            );
          }
        }

        const pollRes = await callSupportTransport(
          "",
          "poll",
          { sessionId: helperSession.sessionId, sinceIndex: helperSignalCursorRef.current },
          helperSession.hostToken
        );
        if (cancelled) return;
        if (pollRes?.ok && Array.isArray(pollRes.messages)) {
          helperSignalCursorRef.current = pollRes.nextIndex ?? helperSignalCursorRef.current;
          for (const msg of pollRes.messages) {
            if (!helperPcRef.current) break;
            if (msg.type === "answer" && msg.payload) {
              await helperPcRef.current.setRemoteDescription(new RTCSessionDescription(msg.payload));
            } else if (msg.type === "ice-candidate" && msg.payload) {
              await helperPcRef.current.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
            }
          }
        }
      } catch (err) {
        console.error("Helper poll error:", err);
      }
    };

    pollStep();
    const interval = setInterval(pollStep, 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [helperSession, iceServers, cleanupHelperPeer, loadHostContext, attachDataChannelHandlers]);

  // --- Recipient WebRTC Poll Loop ---
  useEffect(() => {
    if (!recipientSession || recipientSession.state !== "ACTIVE_VIEW_ONLY") return;

    let cancelled = false;
    const pollTargetSignals = async () => {
      try {
        const pollRes = await callSupportTransport(
          targetServerUrl,
          "poll",
          { sessionId: recipientSession.sessionId, sinceIndex: targetSignalCursorRef.current },
          recipientSession.targetToken,
          targetTlsFingerprint
        );
        if (cancelled) return;

        if (!pollRes?.ok || pollRes.state === "ENDED") {
          cleanupRecipientMedia();
          setRecipientSession((prev) => (prev ? { ...prev, state: "ENDED", remoteControlAllowed: false } : null));
          loadHostContext();
          return;
        }

        if (Array.isArray(pollRes.messages)) {
          targetSignalCursorRef.current = pollRes.nextIndex ?? targetSignalCursorRef.current;
          for (const msg of pollRes.messages) {
            const pc = targetPcRef.current;
            if (!pc) break;
            if (msg.type === "offer" && msg.payload) {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await callSupportTransport(
                targetServerUrl,
                "signal",
                { sessionId: recipientSession.sessionId, type: "answer", payload: { type: answer.type, sdp: answer.sdp } },
                recipientSession.targetToken,
                targetTlsFingerprint
              );
            } else if (msg.type === "ice-candidate" && msg.payload) {
              await pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
            }
          }
        }
      } catch (err) {
        console.error("Recipient poll error:", err);
      }
    };

    pollTargetSignals();
    const interval = setInterval(pollTargetSignals, 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [recipientSession, targetServerUrl, targetTlsFingerprint, cleanupRecipientMedia, loadHostContext]);

  const handleEnableLanListener = async () => {
    setIsEnablingListener(true);
    setHelperError(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.setFleetListener) {
        const res = await cy.setFleetListener({ enabled: true, port: fleetStatus?.port || 18495 });
        if (res?.success === false && res.error) setHelperError(res.error);
      }
      await loadHostContext();
    } catch (err: any) {
      setHelperError(String(err?.message || err));
    } finally {
      setIsEnablingListener(false);
    }
  };

  const handleGenerateInvite = async () => {
    setHelperError(null);
    if (!inviteScamAck) {
      setHelperError("Please confirm the scam safety check before creating a help code.");
      return;
    }
    cleanupHelperPeer();
    setChatMessages([]);
    setActiveTransfer(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const payload = {
        operatorName: operatorName.trim(),
        expiresInMs: inviteMinutes * 60 * 1000,
        scamWarningAcknowledged: true,
        requestedScopes: { viewOnly: true, fileTransfer: reqFileTransfer, diagnostics: reqDiagnostics },
      };
      const res = cy?.createSupportInvite
        ? await cy.createSupportInvite(payload)
        : await fetch("/api/support/invite", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }).then((r) => r.json());
      if (!res?.ok) {
        setHelperError(res?.error || "Failed to create help code");
        return;
      }
      setInviteScamAck(false);
      setHelperSession({
        sessionId: res.sessionId,
        code: res.code,
        numericId: res.numericId,
        tlsFingerprint: res.tlsFingerprint || fleetStatus?.tlsFingerprint || null,
        operatorName: res.operatorName,
        targetName: null,
        state: res.state,
        remoteControlAllowed: false,
        controlEpoch: Number(res.controlEpoch || 0),
        hostToken: res.hostToken,
        expiresAt: res.expiresAt,
      });
      loadHostContext();
    } catch (err: any) {
      setHelperError(String(err?.message || err));
    }
  };

  const handleEndHelperSession = async () => {
    if (!helperSession) return;
    cleanupHelperPeer();
    setInviteScamAck(false);
    try {
      await callSupportTransport(
        "",
        "stop",
        { sessionId: helperSession.sessionId, reason: "Ended by helper" },
        helperSession.hostToken
      );
    } catch (_) {}
    setHelperSession((prev) => (prev ? { ...prev, state: "ENDED", remoteControlAllowed: false } : null));
    loadHostContext();
  };

  const loadCaptureSources = useCallback(async () => {
    setIsLoadingSources(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      const sources: CaptureSourceItem[] = cy?.getSupportCaptureSources
        ? await cy.getSupportCaptureSources()
        : await fetch("/api/support/sources").then((r) => r.json());
      setCaptureSources(Array.isArray(sources) ? sources : []);
    } catch (err: any) {
      setRecipientError(String(err?.message || err));
    } finally {
      setIsLoadingSources(false);
    }
  }, []);

  const handleVerifyInvite = async () => {
    setRecipientError(null);
    setVerifiedInvite(null);
    setSelectedSourceId("");
    setApprovalScamAck(false);
    setIsVerifying(true);
    try {
      const res = await callSupportTransport(
        targetServerUrl,
        "inspect",
        { code: inviteCodeInput.trim().toUpperCase() },
        undefined,
        targetTlsFingerprint
      );
      if (!res?.ok) {
        setRecipientError(res?.error || "Unable to verify help code");
        return;
      }
      setVerifiedInvite({
        sessionId: res.sessionId,
        numericId: res.numericId,
        operatorName: res.operatorName,
        helperIdentityVerified: res.helperIdentityVerified === true,
        helperIdentityNote: res.helperIdentityNote || "Self-reported display name — not independently verified",
        state: res.state,
        expiresAt: res.expiresAt,
        requestedScopes: res.requestedScopes,
      });
      await loadCaptureSources();
    } catch (err: any) {
      setRecipientError(String(err?.message || err));
    } finally {
      setIsVerifying(false);
    }
  };

  const handleDeclineInvite = () => {
    setVerifiedInvite(null);
    setSelectedSourceId("");
    setApprovalScamAck(false);
    setRecipientError(null);
  };

  // Capture-side Canvas Privacy Masking pipeline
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
          if (flags.topBar) {
            ctx.fillRect(0, 0, w, Math.round(h * 0.08));
          }
          if (flags.bottomBar) {
            ctx.fillRect(0, Math.round(h * 0.92), w, Math.round(h * 0.08));
          }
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
    if (!verifiedInvite || !selectedSourceId || !approvalScamAck || isApproving) return;
    setIsApproving(true);
    setRecipientError(null);
    setChatMessages([]);
    setPendingOffer(null);
    setActiveTransfer(null);

    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.selectSupportCaptureSource) {
        const sel = await cy.selectSupportCaptureSource({ sourceId: selectedSourceId });
        if (!sel?.ok) {
          setRecipientError(sel?.error || "Screen source selection rejected");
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

      const approveRes = await callSupportTransport(
        targetServerUrl,
        "approve",
        {
          code: inviteCodeInput.trim().toUpperCase(),
          targetName: targetNameInput.trim() || "Recipient Workstation",
          scamWarningAcknowledged: true,
          grantedScopes: {
            viewOnly: true,
            remoteControl: false,
            fileTransfer: grantFileTransfer,
            diagnostics: grantDiagnostics,
          },
        },
        undefined,
        targetTlsFingerprint
      );

      if (!approveRes?.ok) {
        rawStream.getTracks().forEach((t) => t.stop());
        setRecipientError(approveRes?.error || "Failed to approve support session");
        return;
      }

      rawScreenStreamRef.current = rawStream;
      const processedStream = buildPrivacyCanvasPipeline(rawStream);
      outgoingStreamRef.current = processedStream;

      if (recipientPreviewRef.current) {
        recipientPreviewRef.current.srcObject = processedStream;
      }

      const pc = new RTCPeerConnection({ iceServers });
      targetPcRef.current = pc;
      pc.ondatachannel = (ev) => attachDataChannelHandlers(ev.channel, "recipient");

      processedStream.getVideoTracks().forEach((track) => pc.addTrack(track, processedStream));
      rawStream.getVideoTracks().forEach((track) => {
        track.onended = () => handleStopRecipientSharing("Screen share track stopped by user");
      });

      pc.onicecandidate = async (ev) => {
        if (ev.candidate) {
          await callSupportTransport(
            targetServerUrl,
            "signal",
            { sessionId: approveRes.sessionId, type: "ice-candidate", payload: ev.candidate.toJSON() },
            approveRes.targetToken,
            targetTlsFingerprint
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
        expiresAt: verifiedInvite.expiresAt,
      });
      setVerifiedInvite(null);
      setApprovalScamAck(false);
      loadHostContext();
    } catch (err: any) {
      cleanupRecipientMedia();
      setRecipientError(String(err?.message || err));
    } finally {
      setIsApproving(false);
    }
  };

  const handleStopRecipientSharing = async (reason = "Stopped immediately by recipient") => {
    const active = recipientSession;
    cleanupRecipientMedia();
    setApprovalScamAck(false);
    if (active) {
      try {
        await callSupportTransport(
          targetServerUrl,
          "stop",
          { sessionId: active.sessionId, reason },
          active.targetToken,
          targetTlsFingerprint
        );
      } catch (_) {}
      setRecipientSession((prev) => (prev ? { ...prev, state: "ENDED", remoteControlAllowed: false } : null));
    }
    loadHostContext();
  };

  const handleToggleRecipientControl = async (nextAllowed: boolean) => {
    if (!recipientSession) return;
    const res = await callSupportTransport(
      targetServerUrl,
      "control",
      { sessionId: recipientSession.sessionId, remoteControlAllowed: nextAllowed },
      recipientSession.targetToken,
      targetTlsFingerprint
    );
    if (res?.ok) {
      const nextEpoch = Number(res.controlEpoch ?? (recipientSession.controlEpoch || 0) + 1);
      setInputBlockNotice(null);
      setRecipientSession((prev) =>
        prev
          ? {
              ...prev,
              remoteControlAllowed: Boolean(res.remoteControlAllowed),
              controlEpoch: nextEpoch,
            }
          : null
      );
      sendDcJson({
        kind: "control-consent",
        allowed: Boolean(res.remoteControlAllowed),
        controlEpoch: nextEpoch,
      });
      loadHostContext();
    }
  };

  // --- Shared Chat & File Transfer Handlers ---
  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = chatDraft.trim();
    if (!txt) return;
    const senderLabel = mode === "helper" ? operatorName : targetNameInput;
    const entry = { id: String(Date.now()), sender: senderLabel, text: txt, time: new Date().toLocaleTimeString() };
    setChatMessages((prev) => [...prev, entry]);
    sendDcJson({ kind: "chat", sender: senderLabel, text: txt });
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
        error: `File exceeds configured ${maxTransferMb} MB max transfer limit`,
      });
      return;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha256 = await computeSha256Hex(bytes);
    const transferId = `xfer-${Date.now()}`;
    const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_SIZE));

    outgoingFileRef.current = { transferId, bytes, name: file.name, cancelled: false };
    setActiveTransfer({
      transferId,
      direction: "send",
      name: file.name,
      totalBytes: bytes.length,
      transferredBytes: 0,
      status: "WAITING_ACCEPT",
    });

    sendDcJson({
      kind: "file-offer",
      transferId,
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
      sendDcJson({ kind: "file-decline", transferId: offer.transferId });
      setPendingOffer(null);
      return;
    }

    if (offer.size > maxTransferMb * 1024 * 1024) {
      sendDcJson({ kind: "file-decline", transferId: offer.transferId });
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
    sendDcJson({ kind: "file-accept", transferId: offer.transferId, startIndex: 0 });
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
    sendDcJson({ kind: "file-cancel", transferId: activeTransfer.transferId });
    setActiveTransfer((prev) => (prev ? { ...prev, status: "CANCELLED" } : null));
  };

  // --- Helper Remote Input Capture (ONLY sends when Recipient explicitly toggled Input ON) ---
  const forwardPointerInput = (inputKind: "move" | "click" | "dblclick" | "rightclick", e: React.MouseEvent<HTMLVideoElement>) => {
    if (!helperSession?.remoteControlAllowed || !helperVideoConnected) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    sendDcJson({ kind: "input-event", inputKind, nx, ny, controlEpoch: helperSession.controlEpoch });
  };

  const handleExportAuditJson = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), auditHistory }, null, 2)], {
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

  const primaryLanIp = fleetStatus?.hostAddresses?.[0] || "127.0.0.1";
  const helperProto = fleetStatus?.protocol || "https";
  const helperLanUrl = `${helperProto}://${primaryLanIp}:${fleetStatus?.port || 18495}`;

  // Reusable Co-Work Chat + File Transfer Panel rendered identically on BOTH Helper and Recipient
  const renderCoWorkPanel = (role: SupportMode) => (
    <div className="rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
      <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: "var(--cs-border)" }}>
        <span className="text-xs font-bold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
          <MessageSquare className="w-3.5 h-3.5 text-[#2F5BFF]" />
          <span>Co-Work Chat &amp; Encrypted File Channel</span>
        </span>
        <span className="text-[10px] font-mono" style={{ color: "var(--cs-text-muted)" }}>
          Max {maxTransferMb} MB · 16 KB chunks
        </span>
      </div>

      {/* Incoming File Consent Modal/Prompt (Recipient) */}
      {pendingOffer && (
        <div className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 space-y-2 text-xs">
          <div className="font-bold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
            <FileWarning className="w-4 h-4 text-amber-500 shrink-0" />
            <span>Incoming File Approval Required: {pendingOffer.name}</span>
          </div>
          <div className="font-mono text-[10px]" style={{ color: "var(--cs-text-secondary)" }}>
            Size: {(pendingOffer.size / 1024).toFixed(1)} KB · SHA-256: {pendingOffer.sha256.slice(0, 18)}...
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

      {/* Real Byte-Accurate Transfer Progress & Scan Verdict */}
      {activeTransfer && (
        <div className="p-2.5 rounded-xl border space-y-1.5 text-[11px]" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold truncate">{activeTransfer.name}</span>
            <span className="font-mono shrink-0">
              {activeTransfer.status === "TRANSFERRING"
                ? `${Math.round((activeTransfer.transferredBytes / Math.max(1, activeTransfer.totalBytes)) * 100)}% (${(activeTransfer.transferredBytes / 1024).toFixed(0)} KB)`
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
          {activeTransfer.error && (
            <div className="text-[10px] text-rose-500">{activeTransfer.error}</div>
          )}
          {activeTransfer.scanSummary && (
            <div className="pt-1 border-t flex flex-wrap items-center justify-between gap-2 text-[10px]" style={{ borderColor: "var(--cs-border)" }}>
              <span>
                Scanner: <strong>{activeTransfer.scanSummary.peClass}</strong> · YARA hits:{" "}
                <strong>{activeTransfer.scanSummary.yaraCount}</strong>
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

      {/* Connection ICE Diagnostics */}
      {iceDiag && (
        <div className="p-2 rounded-xl border text-[10px] font-mono flex flex-wrap items-center justify-between gap-2" style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}>
          <span className="inline-flex items-center gap-1">
            <Activity className="w-3 h-3 text-[#2F5BFF]" />
            <span>{iceDiag.candidateType}</span>
          </span>
          <span>RTT: {iceDiag.rttMs ?? "—"} ms</span>
          <span>Bitrate: {iceDiag.bitrateKbps ?? "—"} kbps</span>
        </div>
      )}

      {/* Chat Log */}
      <div className="flex-1 min-h-[140px] max-h-[210px] overflow-y-auto space-y-2 text-[11px]">
        {chatMessages.length === 0 ? (
          <div className="text-center py-6" style={{ color: "var(--cs-text-muted)" }}>
            DataChannel ready ({role}). Send encrypted messages or files.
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

      {/* Chat + File Input Bar */}
      <form onSubmit={handleSendChat} className="flex items-center gap-1.5 pt-2 border-t" style={{ borderColor: "var(--cs-border)" }}>
        <label className="p-1.5 rounded-lg border cursor-pointer" style={{ borderColor: "var(--cs-border)" }} title="Offer file over RTCDataChannel">
          <Paperclip className="w-3.5 h-3.5" />
          <input type="file" onChange={handleStartFileOffer} className="hidden" />
        </label>
        <input
          type="text"
          value={chatDraft}
          onChange={(e) => setChatDraft(e.target.value)}
          placeholder="Message peer over DataChannel..."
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
                  ? "Mouse & keyboard consent ON (CyberShield dialogs & windows protected · Click Stop Sharing to revoke)"
                  : "Remote input blocked · Audio disabled"}
                {inputBlockNotice ? ` · Shielded: ${inputBlockNotice}` : ""}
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
              <span>{recipientSession.remoteControlAllowed ? "Revoke Input Control" : "Allow Input Control"}</span>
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
                  Attended Remote Support &amp; Co-Working
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                  Explicit Consent · HTTPS TLS Pinned · Hash-Chained Audit
                </span>
              </div>
              <p className="text-xs mt-1" style={{ color: "var(--cs-text-secondary)" }}>
                ICE Servers configured: <strong>{iceServers.length > 0 ? `${iceServers.length} STUN/TURN endpoint(s)` : "Direct LAN ICE only (configure STUN/TURN in Settings)"}</strong>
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
                setMode("helper");
                setInviteScamAck(false);
                setApprovalScamAck(false);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                mode === "helper" ? "bg-[#2F5BFF] text-white shadow-sm" : "hover:bg-slate-500/10"
              }`}
              style={mode !== "helper" ? { color: "var(--cs-text-secondary)" } : undefined}
            >
              Provide Assistance (Helper)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("recipient");
                setInviteScamAck(false);
                setApprovalScamAck(false);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                mode === "recipient" ? "bg-[#2F5BFF] text-white shadow-sm" : "hover:bg-slate-500/10"
              }`}
              style={mode !== "recipient" ? { color: "var(--cs-text-secondary)" } : undefined}
            >
              Get Help (Share View-Only)
            </button>
          </div>
        </div>
      </section>

      {/* MODE 1: HELPER WORKSPACE */}
      {mode === "helper" && (
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                Helper Console — Request Attended Support Session
              </h3>
              <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
                Generate a single-use 9-digit PIN / `SUP-*` invite code pinned with your host TLS SHA-256 fingerprint.
              </p>
            </div>

            {fleetStatus && !fleetStatus.running && (
              <button
                type="button"
                onClick={handleEnableLanListener}
                disabled={isEnablingListener}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-medium cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{isEnablingListener ? "Starting HTTPS LAN Receiver..." : "Enable HTTPS LAN Receiver"}</span>
              </button>
            )}
          </div>

          {helperError && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{helperError}</span>
            </div>
          )}

          {!helperSession || helperSession.state === "ENDED" ? (
            <div className="space-y-4">
              {/* Scam Safety Interstitial — required unchecked confirmation before generating a Help Code */}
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
                    Your Helper Display Name (Self-Reported)
                  </label>
                  <input
                    type="text"
                    value={operatorName}
                    onChange={(e) => setOperatorName(e.target.value)}
                    maxLength={64}
                    className="w-full px-3 py-2 rounded-xl border text-xs"
                    style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Help Code Expiry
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
                  onClick={handleGenerateInvite}
                  disabled={!inviteScamAck}
                  className="px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold cursor-pointer"
                >
                  Create Help Code
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked disabled className="accent-[#2F5BFF]" />
                  <span>View Screen Only Default</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={reqFileTransfer} onChange={(e) => setReqFileTransfer(e.target.checked)} className="accent-[#2F5BFF]" />
                  <span>Request File Transfer</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={reqDiagnostics} onChange={(e) => setReqDiagnostics(e.target.checked)} className="accent-[#2F5BFF]" />
                  <span>Request Read-Only Diagnostics</span>
                </label>
              </div>
            </div>
          ) : helperSession.state === "AWAITING_APPROVAL" ? (
            <div className="p-4 rounded-2xl border space-y-3" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 font-medium">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Waiting for recipient verification &amp; explicit approval...</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-mono" style={{ color: "var(--cs-text-secondary)" }}>
                  <Clock className="w-3.5 h-3.5" />
                  <span>Expires in {formatCountdown(remainingSecs)}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
                <div className="p-3 rounded-xl border flex items-center justify-between gap-2" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                  <div>
                    <div className="text-[10px] uppercase font-medium" style={{ color: "var(--cs-text-muted)" }}>
                      9-Digit Help Code &amp; Invite
                    </div>
                    <div className="text-base font-bold font-mono tracking-wider text-[#2F5BFF]">
                      {helperSession.numericId || "—"}
                    </div>
                    <div className="text-xs font-mono" style={{ color: "var(--cs-text-secondary)" }}>
                      {helperSession.code}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy("code", helperSession.numericId || helperSession.code)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs text-[#2F5BFF] cursor-pointer"
                    style={{ borderColor: "var(--cs-border)" }}
                  >
                    {copiedKey === "code" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey === "code" ? "Copied" : "Copy"}</span>
                  </button>
                </div>

                <div className="p-3 rounded-xl border space-y-1.5" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                  <div className="text-[10px] uppercase font-medium" style={{ color: "var(--cs-text-muted)" }}>
                    HTTPS Endpoint &amp; Pinned TLS SHA-256
                  </div>
                  <div className="text-[11px] font-mono truncate" style={{ color: "var(--cs-text-primary)" }}>
                    {fleetStatus?.running ? helperLanUrl : "Same-PC IPC Mode"}
                  </div>
                  {helperSession.tlsFingerprint && (
                    <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                      <span className="truncate" style={{ color: "var(--cs-text-muted)" }}>
                        FP: {helperSession.tlsFingerprint.slice(0, 20)}...
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy("fp", helperSession.tlsFingerprint!)}
                        className="text-[#2F5BFF] font-semibold hover:underline cursor-pointer shrink-0"
                      >
                        {copiedKey === "fp" ? "Copied" : "Copy FP"}
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex justify-center">
                  <QrCodeSvg value={`cybershield://support?code=${helperSession.code}`} size={92} />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleEndHelperSession}
                  className="px-3.5 py-1.5 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
                >
                  Cancel Help Code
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
                      Connected to {helperSession.targetName || "Recipient Workstation"}
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      Session {helperSession.sessionId.slice(0, 8)}... · {formatCountdown(remainingSecs)} remaining
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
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

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                <div className="lg:col-span-8 relative rounded-2xl overflow-hidden border bg-slate-950 aspect-video flex items-center justify-center" style={{ borderColor: "var(--cs-border)" }}>
                  <video
                    ref={remoteVideoRef}
                    autoPlay
                    playsInline
                    muted
                    tabIndex={0}
                    onMouseMove={(e) => forwardPointerInput("move", e)}
                    onClick={(e) => forwardPointerInput("click", e)}
                    onDoubleClick={(e) => forwardPointerInput("dblclick", e)}
                    onContextMenu={(e) => {
                      if (helperSession.remoteControlAllowed) {
                        e.preventDefault();
                        forwardPointerInput("rightclick", e);
                      }
                    }}
                    onWheel={(e) => {
                      if (helperSession.remoteControlAllowed) {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const nx = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : undefined;
                        const ny = rect.height > 0 ? Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) : undefined;
                        sendDcJson({
                          kind: "input-event",
                          inputKind: "wheel",
                          nx,
                          ny,
                          deltaY: -Math.sign(e.deltaY) * 120,
                          controlEpoch: helperSession.controlEpoch,
                        });
                      }
                    }}
                    onKeyDown={(e) => {
                      if (helperSession.remoteControlAllowed && e.key.length === 1) {
                        sendDcJson({
                          kind: "input-event",
                          inputKind: "key",
                          vk: e.key.toUpperCase().charCodeAt(0),
                          controlEpoch: helperSession.controlEpoch,
                        });
                      }
                    }}
                    className={`w-full h-full object-contain ${helperSession.remoteControlAllowed ? "cursor-crosshair" : "cursor-default"}`}
                  />
                  {!helperVideoConnected && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs">
                      <Loader2 className="w-5 h-5 animate-spin text-[#2F5BFF]" />
                      <span>Negotiating WebRTC video + DataChannel...</span>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-4">{renderCoWorkPanel("helper")}</div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* MODE 2: RECIPIENT WORKSPACE */}
      {mode === "recipient" && (
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Get Help — View-Only Screen Sharing &amp; Privacy Shield
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
              Enter your Help Code, verify who is asking to view your screen, pick one screen or app window, and hide sensitive areas before View-Only Sharing begins.
            </p>
          </div>

          {recipientError && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{recipientError}</span>
            </div>
          )}

          {(!recipientSession || recipientSession.state === "ENDED") ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Helper HTTPS LAN URL (Optional)
                  </label>
                  <input
                    type="text"
                    value={targetServerUrl}
                    onChange={(e) => setTargetServerUrl(e.target.value)}
                    placeholder="Empty = Same-PC IPC, or https://192.168.x.x:18495"
                    className="w-full px-3 py-2 rounded-xl border text-xs font-mono"
                    style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Pinned Host TLS SHA-256
                  </label>
                  <input
                    type="text"
                    value={targetTlsFingerprint}
                    onChange={(e) => setTargetTlsFingerprint(e.target.value)}
                    placeholder="Required for https:// (AA:BB:...)"
                    className="w-full px-3 py-2 rounded-xl border text-xs font-mono"
                    style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Help Code (9-Digit or SUP Code)
                  </label>
                  <input
                    type="text"
                    value={inviteCodeInput}
                    onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase())}
                    placeholder="123-456-789 or SUP-..."
                    className="w-full px-3 py-2 rounded-xl border text-xs font-mono uppercase"
                    style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Your Workstation Name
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
              </div>

              <div>
                <button
                  type="button"
                  onClick={handleVerifyInvite}
                  disabled={!inviteCodeInput.trim() || isVerifying}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                >
                  {isVerifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                  <span>{isVerifying ? "Checking Help Code..." : "Check Help Code"}</span>
                </button>
              </div>

              {verifiedInvite && (
                <div className="p-4 rounded-2xl border space-y-4" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  {/* Prominent "Unexpected Caller" Scam Warning Banner */}
                  <div className="rounded-xl border-2 border-rose-500/45 bg-rose-500/10 p-3.5 flex items-start gap-2.5">
                    <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs">
                      <div className="font-bold text-rose-800 dark:text-rose-200">
                        Did someone contact you unexpectedly? Stop and click Decline.
                      </div>
                      <p style={{ color: "var(--cs-text-primary)" }}>
                        {verifiedInvite.helperIdentityNote || "Self-reported display name — not independently verified"}. Anyone can type any name here, including &quot;Bank Support&quot; or &quot;IT Helpdesk&quot;. Confirm who they are directly before approving.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
                      <div className="text-xs flex flex-wrap items-center gap-2">
                        <span style={{ color: "var(--cs-text-secondary)" }}>Helper Display Name:</span>
                        <strong style={{ color: "var(--cs-text-primary)" }}>{verifiedInvite.operatorName}</strong>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                          Self-reported name — not verified
                        </span>
                      </div>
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

                  {/* Capture Source Selection */}
                  <div className="space-y-2">
                    <div className="text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                      Step 2: Select a specific screen or application window (only selected source is shared)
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

                  {/* Capture-side Redaction + Permissions */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-xl border space-y-2" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                      <div className="font-semibold">Granular Consent Permissions</div>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked disabled className="accent-[#2F5BFF]" />
                        <span>View-Only Screen Share (Audio &amp; Input Blocked by Default)</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={grantFileTransfer} onChange={(e) => setGrantFileTransfer(e.target.checked)} className="accent-[#2F5BFF]" />
                        <span>Allow Co-Work File Transfer Offers (Requires Explicit Accept)</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={grantDiagnostics} onChange={(e) => setGrantDiagnostics(e.target.checked)} className="accent-[#2F5BFF]" />
                        <span>Allow Read-Only Diagnostics</span>
                      </label>
                    </div>

                    <div className="p-3 rounded-xl border space-y-2" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                      <div className="font-semibold">Pre-Capture Privacy Masking (Blackout Before Send)</div>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={privacyMaskEnabled} onChange={(e) => setPrivacyMaskEnabled(e.target.checked)} className="accent-[#2F5BFF]" />
                        <span>Enable Canvas Redaction Regions</span>
                      </label>
                      <div className="flex flex-wrap gap-3 text-[11px] pl-4">
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input type="checkbox" checked={maskTopBar} onChange={(e) => setMaskTopBar(e.target.checked)} />
                          <span>Top Bar / URLs</span>
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input type="checkbox" checked={maskBottomBar} onChange={(e) => setMaskBottomBar(e.target.checked)} />
                          <span>Taskbar / Dock</span>
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input type="checkbox" checked={maskCenterBox} onChange={(e) => setMaskCenterBox(e.target.checked)} />
                          <span>Center Password Zone</span>
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Fresh unchecked caller confirmation checkbox required before approving */}
                  <div className="p-3 rounded-xl border border-amber-500/35 bg-amber-500/10">
                    <label className="flex items-start gap-2.5 cursor-pointer text-xs font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                      <input
                        type="checkbox"
                        checked={approvalScamAck}
                        onChange={(e) => setApprovalScamAck(e.target.checked)}
                        className="mt-0.5 accent-[#2F5BFF] shrink-0"
                      />
                      <span>
                        I know who this person is, I expected their request right now, and I want to let them view my screen.
                      </span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleDeclineInvite}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-500/45 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-bold cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Decline / Block</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleApproveAndShare}
                      disabled={!selectedSourceId || !approvalScamAck || isApproving}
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
            /* MIRRORED ACTIVE RECIPIENT WORKSPACE ("What the Helper Sees" + Chat + File Transfer + Masking Controls) */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="lg:col-span-7 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <span className="text-xs font-semibold">Live Outgoing Stream (&quot;What Helper Sees&quot;)</span>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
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
                      <>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input type="checkbox" checked={maskCenterBox} onChange={(e) => setMaskCenterBox(e.target.checked)} />
                          <span>Mask Center Box</span>
                        </label>
                      </>
                    )}
                  </div>
                </div>
                <div className="rounded-2xl overflow-hidden border bg-slate-950 aspect-video" style={{ borderColor: "var(--cs-border)" }}>
                  <video ref={recipientPreviewRef} autoPlay playsInline muted className="w-full h-full object-contain" />
                </div>
              </div>

              <div className="lg:col-span-5">{renderCoWorkPanel("recipient")}</div>
            </div>
          )}
        </section>
      )}

      {/* SQLite Session History & Hash-Verified Report Export */}
      <section className="cs2-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#2F5BFF]" />
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Attended Session Audit Log (SQLite Hash-Chained)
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
            No attended remote support sessions recorded in SQLite yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-muted)" }}>
                  <th className="py-2 pr-3 font-medium">Session ID</th>
                  <th className="py-2 px-3 font-medium">Event</th>
                  <th className="py-2 px-3 font-medium">Operator</th>
                  <th className="py-2 px-3 font-medium">Target</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 pl-3 font-medium text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {auditHistory.map((entry) => (
                  <tr key={entry.id} className="border-b last:border-b-0" style={{ borderColor: "var(--cs-border)" }}>
                    <td className="py-2.5 pr-3 font-mono text-[11px]" style={{ color: "var(--cs-text-secondary)" }}>
                      {entry.sessionId.slice(0, 8)}...
                    </td>
                    <td className="py-2.5 px-3 font-medium">{entry.event}</td>
                    <td className="py-2.5 px-3" style={{ color: "var(--cs-text-secondary)" }}>
                      {entry.operatorName}
                    </td>
                    <td className="py-2.5 px-3" style={{ color: "var(--cs-text-secondary)" }}>
                      {entry.targetName || "—"}
                    </td>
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
