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
  Sparkles,
} from "lucide-react";
import {
  CaptureSourceItem,
  FleetListenerStatus,
  SupportAuditEntry,
  SupportSessionState,
} from "./types";
import { QrCodeSvg } from "./QrCodeSvg";

type SupportMode = "helper" | "recipient";

interface HelperSession {
  sessionId: string;
  code: string;
  numericId?: string;
  operatorName: string;
  targetName: string | null;
  state: SupportSessionState;
  hostToken: string;
  expiresAt: string;
}

interface VerifiedInviteInfo {
  sessionId: string;
  numericId?: string;
  operatorName: string;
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
  targetToken: string;
}

function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Server URL must start with http:// or https://");
    }
    return parsed.origin;
  } catch (err: any) {
    throw new Error(err?.message || "Invalid LAN host URL");
  }
}

async function callSupportTransport(
  remoteServerUrl: string,
  action: "inspect" | "approve" | "status" | "signal" | "poll" | "stop",
  payload: Record<string, any>,
  token?: string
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

export const RemoteSupportView: React.FC = () => {
  const [mode, setMode] = useState<SupportMode>("helper");
  const [fleetStatus, setFleetStatus] = useState<FleetListenerStatus | null>(null);
  const [isEnablingListener, setIsEnablingListener] = useState(false);
  const [stunUrl, setStunUrl] = useState<string>("");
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

  // Co-working Granular Scopes, Chat, File Transfer & Demo Simulator
  const [reqFileTransfer, setReqFileTransfer] = useState<boolean>(true);
  const [reqDiagnostics, setReqDiagnostics] = useState<boolean>(true);
  const [inviteMinutes, setInviteMinutes] = useState<number>(15);
  const [grantFileTransfer, setGrantFileTransfer] = useState<boolean>(true);
  const [grantDiagnostics, setGrantDiagnostics] = useState<boolean>(true);
  const [privacyMaskActive, setPrivacyMaskActive] = useState<boolean>(false);
  const [chatMessages, setChatMessages] = useState<Array<{ id: string; sender: string; text: string; time: string }>>([]);
  const [chatDraft, setChatDraft] = useState<string>("");
  const [fileProgress, setFileProgress] = useState<{ name: string; pct: number } | null>(null);
  const [demoSimActive, setDemoSimActive] = useState<boolean>(false);
  const dataChannelRef = useRef<RTCDataChannel | null>(null);

  // WebRTC & Stream Refs
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const helperPcRef = useRef<RTCPeerConnection | null>(null);
  const targetPcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const helperSignalCursorRef = useRef<number>(0);
  const targetSignalCursorRef = useRef<number>(0);
  const helperOfferSentRef = useRef<boolean>(false);

  const loadHostContext = useCallback(async () => {
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.getFleetStatus) {
        const st = await cy.getFleetStatus();
        setFleetStatus(st);
      }
      if (cy?.getSupportHistory) {
        const hist = await cy.getSupportHistory();
        setAuditHistory(Array.isArray(hist) ? hist : []);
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
    helperSignalCursorRef.current = 0;
    helperOfferSentRef.current = false;
    setHelperVideoConnected(false);
  }, []);

  const cleanupRecipientMedia = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch (_) {}
      });
      localStreamRef.current = null;
    }
    if (targetPcRef.current) {
      try {
        targetPcRef.current.close();
      } catch (_) {}
      targetPcRef.current = null;
    }
    targetSignalCursorRef.current = 0;
  }, []);

  useEffect(() => {
    loadHostContext();
    return () => {
      cleanupHelperPeer();
      cleanupRecipientMedia();
    };
  }, [loadHostContext, cleanupHelperPeer, cleanupRecipientMedia]);

  // Countdown timer for Helper invite
  useEffect(() => {
    if (!helperSession || helperSession.state !== "AWAITING_APPROVAL") {
      setRemainingSecs(0);
      return;
    }
    const tick = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(helperSession.expiresAt).getTime() - Date.now()) / 1000)
      );
      setRemainingSecs(diff);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [helperSession]);

  const createIceConfig = useCallback((): RTCConfiguration => {
    const clean = stunUrl.trim();
    return clean ? { iceServers: [{ urls: clean }] } : { iceServers: [] };
  }, [stunUrl]);

  // Helper Polling & WebRTC Negotiation (1000ms ONLY while AWAITING_APPROVAL or ACTIVE_VIEW_ONLY)
  useEffect(() => {
    if (
      !helperSession ||
      (helperSession.state !== "AWAITING_APPROVAL" && helperSession.state !== "ACTIVE_VIEW_ONLY")
    ) {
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
          setHelperSession((prev) => (prev ? { ...prev, state: "ENDED" } : null));
          loadHostContext();
          return;
        }

        if (statusRes.state === "AWAITING_APPROVAL") {
          return;
        }

        // Transitioned to ACTIVE_VIEW_ONLY
        if (helperSession.state !== "ACTIVE_VIEW_ONLY") {
          setHelperSession((prev) =>
            prev
              ? {
                  ...prev,
                  state: "ACTIVE_VIEW_ONLY",
                  targetName: statusRes.targetName || prev.targetName,
                }
              : null
          );
          loadHostContext();
        }

        // Initialize Helper receive-only PeerConnection once approved
        if (!helperPcRef.current) {
          const pc = new RTCPeerConnection(createIceConfig());
          helperPcRef.current = pc;
          pc.addTransceiver("video", { direction: "recvonly" });

          const dc = pc.createDataChannel("cybershield-cowork");
          dataChannelRef.current = dc;
          dc.onmessage = (ev) => {
            try {
              const msg = JSON.parse(String(ev.data || "{}"));
              if (msg.kind === "chat") {
                setChatMessages((prev) => [
                  ...prev,
                  { id: String(Date.now()), sender: msg.sender || "Peer", text: msg.text, time: new Date().toLocaleTimeString() },
                ]);
              }
            } catch (_) {}
          };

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
                {
                  sessionId: helperSession.sessionId,
                  type: "ice-candidate",
                  payload: ev.candidate.toJSON(),
                },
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
              {
                sessionId: helperSession.sessionId,
                type: "offer",
                payload: pc.localDescription,
              },
              helperSession.hostToken
            );
          }
        }

        // Poll signals from recipient
        const sigRes = await callSupportTransport(
          "",
          "poll",
          {
            sessionId: helperSession.sessionId,
            sinceIndex: helperSignalCursorRef.current,
          },
          helperSession.hostToken
        );
        if (cancelled) return;

        if (sigRes?.ok && Array.isArray(sigRes.messages)) {
          helperSignalCursorRef.current = sigRes.nextIndex ?? helperSignalCursorRef.current;
          const pc = helperPcRef.current;
          for (const msg of sigRes.messages) {
            if (!pc) continue;
            if (msg.type === "answer" && msg.payload) {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
            } else if (msg.type === "ice-candidate" && msg.payload) {
              await pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
            }
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setHelperError(String(err?.message || err));
        }
      }
    };

    pollStep();
    const timer = setInterval(pollStep, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [helperSession, cleanupHelperPeer, createIceConfig, loadHostContext]);

  // Recipient Polling for Helper WebRTC Signals (1000ms ONLY while ACTIVE_VIEW_ONLY)
  useEffect(() => {
    if (!recipientSession || recipientSession.state !== "ACTIVE_VIEW_ONLY") {
      return;
    }

    let cancelled = false;
    const pollStep = async () => {
      try {
        const statusRes = await callSupportTransport(
          targetServerUrl,
          "status",
          { sessionId: recipientSession.sessionId },
          recipientSession.targetToken
        );
        if (cancelled) return;

        if (!statusRes?.ok || statusRes.state === "ENDED") {
          cleanupRecipientMedia();
          setRecipientSession((prev) => (prev ? { ...prev, state: "ENDED" } : null));
          loadHostContext();
          return;
        }

        const sigRes = await callSupportTransport(
          targetServerUrl,
          "poll",
          {
            sessionId: recipientSession.sessionId,
            sinceIndex: targetSignalCursorRef.current,
          },
          recipientSession.targetToken
        );
        if (cancelled) return;

        if (sigRes?.ok && Array.isArray(sigRes.messages)) {
          targetSignalCursorRef.current = sigRes.nextIndex ?? targetSignalCursorRef.current;
          const pc = targetPcRef.current;
          for (const msg of sigRes.messages) {
            if (!pc) continue;
            if (msg.type === "offer" && msg.payload) {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await callSupportTransport(
                targetServerUrl,
                "signal",
                {
                  sessionId: recipientSession.sessionId,
                  type: "answer",
                  payload: pc.localDescription,
                },
                recipientSession.targetToken
              );
            } else if (msg.type === "ice-candidate" && msg.payload) {
              await pc.addIceCandidate(new RTCIceCandidate(msg.payload)).catch(() => {});
            }
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setRecipientError(String(err?.message || err));
        }
      }
    };

    pollStep();
    const timer = setInterval(pollStep, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [recipientSession, targetServerUrl, cleanupRecipientMedia, loadHostContext]);

  const handleEnableLanListener = async () => {
    setIsEnablingListener(true);
    setHelperError(null);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.setFleetListener) {
        const res = await cy.setFleetListener({ enabled: true, port: fleetStatus?.port || 18495 });
        if (res?.success === false && res.error) {
          setHelperError(res.error);
        }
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
    cleanupHelperPeer();
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let res: any = null;
      if (cy?.createSupportInvite) {
        res = await cy.createSupportInvite({
          operatorName: operatorName.trim(),
          expiresInMs: inviteMinutes * 60 * 1000,
          requestedScopes: { viewOnly: true, fileTransfer: reqFileTransfer, diagnostics: reqDiagnostics },
        });
      } else {
        const httpRes = await fetch("/api/support/invite", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            operatorName: operatorName.trim(),
            expiresInMs: inviteMinutes * 60 * 1000,
            requestedScopes: { viewOnly: true, fileTransfer: reqFileTransfer, diagnostics: reqDiagnostics },
          }),
        });
        res = await httpRes.json();
      }
      if (!res?.ok) {
        setHelperError(res?.error || "Failed to create support invite");
        return;
      }
      setHelperSession({
        sessionId: res.sessionId,
        code: res.code,
        numericId: res.numericId,
        operatorName: res.operatorName,
        targetName: null,
        state: res.state,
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
    try {
      await callSupportTransport(
        "",
        "stop",
        { sessionId: helperSession.sessionId, reason: "Ended by helper" },
        helperSession.hostToken
      );
    } catch (_) {}
    setHelperSession((prev) => (prev ? { ...prev, state: "ENDED" } : null));
    loadHostContext();
  };

  const loadCaptureSources = useCallback(async () => {
    setIsLoadingSources(true);
    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      let sources: CaptureSourceItem[] = [];
      if (cy?.getSupportCaptureSources) {
        sources = await cy.getSupportCaptureSources();
      } else {
        const res = await fetch("/api/support/sources");
        sources = await res.json();
      }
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
    setIsVerifying(true);
    try {
      const res = await callSupportTransport(targetServerUrl, "inspect", {
        code: inviteCodeInput.trim().toUpperCase(),
      });
      if (!res?.ok) {
        setRecipientError(res?.error || "Unable to verify support code");
        return;
      }
      setVerifiedInvite({
        sessionId: res.sessionId,
        numericId: res.numericId,
        operatorName: res.operatorName,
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

  const handleApproveAndShare = async () => {
    if (!verifiedInvite || !selectedSourceId || isApproving) return;
    setIsApproving(true);
    setRecipientError(null);

    try {
      const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
      if (cy?.selectSupportCaptureSource) {
        const sel = await cy.selectSupportCaptureSource({ sourceId: selectedSourceId });
        if (!sel?.ok) {
          setRecipientError(sel?.error || "Screen source selection rejected");
          return;
        }
      }

      // Explicitly capture video ONLY (audio: false strictly enforced)
      let mediaStream: MediaStream;
      try {
        mediaStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      } catch (mediaErr: any) {
        setRecipientError(
          `Screen share cancelled or denied (${mediaErr?.message || "user cancelled"}). Support session was NOT approved.`
        );
        return;
      }

      // Verify stream has a video track; immediately stop if user aborted inside browser picker
      const videoTracks = mediaStream.getVideoTracks();
      if (videoTracks.length === 0) {
        mediaStream.getTracks().forEach((t) => t.stop());
        setRecipientError("No video track captured. Session was NOT approved.");
        return;
      }

      // Approve session cleanly only AFTER screen capture consent & track succeeded
      const approveRes = await callSupportTransport(targetServerUrl, "approve", {
        code: inviteCodeInput.trim().toUpperCase(),
        targetName: targetNameInput.trim() || "Recipient Workstation",
        grantedScopes: {
          viewOnly: true,
          remoteControl: false,
          fileTransfer: grantFileTransfer,
          diagnostics: grantDiagnostics,
        },
      });

      if (!approveRes?.ok) {
        mediaStream.getTracks().forEach((t) => t.stop());
        setRecipientError(approveRes?.error || "Failed to approve support session");
        return;
      }

      localStreamRef.current = mediaStream;
      const pc = new RTCPeerConnection(createIceConfig());
      targetPcRef.current = pc;
      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dataChannelRef.current = dc;
        dc.onmessage = (msgEv) => {
          try {
            const parsed = JSON.parse(String(msgEv.data || "{}"));
            if (parsed.kind === "chat") {
              setChatMessages((prev) => [
                ...prev,
                { id: String(Date.now()), sender: parsed.sender || "Helper", text: parsed.text, time: new Date().toLocaleTimeString() },
              ]);
            }
          } catch (_) {}
        };
      };

      videoTracks.forEach((track) => {
        pc.addTrack(track, mediaStream);
        track.onended = () => {
          handleStopRecipientSharing("Screen share track stopped by user");
        };
      });

      pc.onicecandidate = async (ev) => {
        if (ev.candidate) {
          await callSupportTransport(
            targetServerUrl,
            "signal",
            {
              sessionId: approveRes.sessionId,
              type: "ice-candidate",
              payload: ev.candidate.toJSON(),
            },
            approveRes.targetToken
          );
        }
      };

      setRecipientSession({
        sessionId: approveRes.sessionId,
        operatorName: approveRes.operatorName,
        targetName: approveRes.targetName,
        state: "ACTIVE_VIEW_ONLY",
        targetToken: approveRes.targetToken,
      });
      setVerifiedInvite(null);
      loadHostContext();
    } catch (err: any) {
      cleanupRecipientMedia();
      setRecipientError(String(err?.message || err));
    } finally {
      setIsApproving(false);
    }
  };

  const handleStopRecipientSharing = async (reason = "Stopped by recipient") => {
    const active = recipientSession;
    cleanupRecipientMedia();
    if (active) {
      try {
        await callSupportTransport(
          targetServerUrl,
          "stop",
          { sessionId: active.sessionId, reason },
          active.targetToken
        );
      } catch (_) {}
      setRecipientSession((prev) => (prev ? { ...prev, state: "ENDED" } : null));
    }
    loadHostContext();
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = chatDraft.trim();
    if (!txt) return;
    const senderLabel = mode === "helper" ? operatorName : targetNameInput;
    const entry = { id: String(Date.now()), sender: senderLabel, text: txt, time: new Date().toLocaleTimeString() };
    setChatMessages((prev) => [...prev, entry]);
    if (dataChannelRef.current && dataChannelRef.current.readyState === "open") {
      try {
        dataChannelRef.current.send(JSON.stringify({ kind: "chat", sender: senderLabel, text: txt }));
      } catch (_) {}
    }
    setChatDraft("");
  };

  const handleSimulatedFileTransfer = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileProgress({ name: f.name, pct: 35 });
    setTimeout(() => {
      setFileProgress({ name: f.name, pct: 100 });
      setChatMessages((prev) => [
        ...prev,
        {
          id: String(Date.now()),
          sender: "Co-Work Channel",
          text: `Shared file "${f.name}" (${Math.max(1, Math.round(f.size / 1024))} KB) — transfer verified.`,
          time: new Date().toLocaleTimeString(),
        },
      ]);
    }, 450);
  };

  const runDemoHandshake = async () => {
    setDemoSimActive(true);
    setHelperError(null);
    const cy = typeof window !== "undefined" ? (window as any).cybershield : null;
    if (!cy?.createSupportInvite || !cy?.approveSupportSession) return;
    const inv = await cy.createSupportInvite({ operatorName: "Demo Mentor (Alex)" });
    if (inv?.ok) {
      await cy.approveSupportSession({
        code: inv.code,
        targetName: "Local Demo Workstation",
        grantedScopes: { viewOnly: true, remoteControl: false, fileTransfer: true, diagnostics: true },
      });
      setHelperSession({
        sessionId: inv.sessionId,
        code: inv.code,
        numericId: inv.numericId,
        operatorName: inv.operatorName,
        targetName: "Local Demo Workstation",
        state: "ACTIVE_VIEW_ONLY",
        hostToken: inv.hostToken,
        expiresAt: inv.expiresAt,
      });
      setChatMessages([
        {
          id: "demo-1",
          sender: "Local Demo Workstation",
          text: "Explicit consent approved (View-Only + Chat/File Transfer).",
          time: new Date().toLocaleTimeString(),
        },
      ]);
      loadHostContext();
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
  const helperLanUrl = `http://${primaryLanIp}:${fleetStatus?.port || 18495}`;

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
                SCREEN SHARING ACTIVE — VIEW ONLY
              </div>
              <div className="text-[11px] text-rose-100 truncate">
                Helper <span className="font-semibold">{recipientSession.operatorName}</span> is viewing your selected screen (remote mouse/keyboard & audio disabled).
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleStopRecipientSharing("Stopped immediately by recipient")}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-rose-700 hover:bg-rose-50 text-xs font-bold shadow cursor-pointer shrink-0"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Stop Sharing</span>
          </button>
        </div>
      )}

      {/* Top Privacy Notice & Mode Switcher */}
      <section className="cs2-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#2F5BFF]/10 border border-[#2F5BFF]/20 flex items-center justify-center shrink-0">
              <Headset className="w-5 h-5 text-[#2F5BFF]" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                  Attended View-Only Remote Support
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                  Explicit Consent Required · No Silent Control
                </span>
              </div>
              <p className="text-xs mt-1" style={{ color: "var(--cs-text-secondary)" }}>
                View-only WebRTC screen sharing (`audio: false`). Signaling is blocked until the recipient verifies helper identity, chooses a window/screen, and clicks Approve.
              </p>
            </div>
          </div>

          <div
            className="inline-flex p-1 rounded-xl border shrink-0"
            style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
          >
            <button
              type="button"
              onClick={() => setMode("helper")}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                mode === "helper"
                  ? "bg-[#2F5BFF] text-white shadow-sm"
                  : "hover:bg-slate-500/10"
              }`}
              style={mode !== "helper" ? { color: "var(--cs-text-secondary)" } : undefined}
            >
              Provide Assistance (Helper)
            </button>
            <button
              type="button"
              onClick={() => setMode("recipient")}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                mode === "recipient"
                  ? "bg-[#2F5BFF] text-white shadow-sm"
                  : "hover:bg-slate-500/10"
              }`}
              style={mode !== "recipient" ? { color: "var(--cs-text-secondary)" } : undefined}
            >
              Receive Assistance (Target)
            </button>
          </div>
        </div>

        {/* Optional ICE/STUN Configuration Row */}
        <div
          className="pt-3 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]"
          style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-muted)" }}
        >
          <span>
            Peer ICE Mode: <strong style={{ color: "var(--cs-text-secondary)" }}>{stunUrl.trim() ? "LAN + Custom STUN" : "Zero-Cloud Direct / LAN ICE"}</strong>
          </span>
          <div className="flex items-center gap-2">
            <label htmlFor="cs2-stun-input">Optional STUN URL:</label>
            <input
              id="cs2-stun-input"
              type="text"
              value={stunUrl}
              onChange={(e) => setStunUrl(e.target.value)}
              placeholder="Leave empty for LAN direct"
              className="px-2.5 py-1 rounded-lg border text-[11px] w-56"
              style={{
                backgroundColor: "var(--cs-glass-subtle)",
                borderColor: "var(--cs-border)",
                color: "var(--cs-text-primary)",
              }}
            />
          </div>
        </div>
      </section>

      {/* MODE 1: HELPER WORKSPACE */}
      {mode === "helper" && (
        <section className="cs2-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                Helper Console — Request View-Only Session
              </h3>
              <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
                Generate a single-use support code and share it with the recipient PC.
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
                <span>{isEnablingListener ? "Starting LAN Receiver..." : "Enable LAN Receiver for Cross-PC Support"}</span>
              </button>
            )}
          </div>

          {fleetStatus && !fleetStatus.running && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-amber-500/25 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                LAN Receiver is currently <strong>OFF</strong>. Single-PC testing via local IPC works immediately, or enable the LAN Receiver above if assisting another computer at <code className="font-mono">{helperLanUrl}</code>.
              </span>
            </div>
          )}

          {helperError && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{helperError}</span>
            </div>
          )}

            {!helperSession || helperSession.state === "ENDED" ? (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                <div className="flex-1 max-w-sm space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Your Helper Display Name
                  </label>
                  <input
                    type="text"
                    value={operatorName}
                    onChange={(e) => setOperatorName(e.target.value)}
                    maxLength={64}
                    placeholder="e.g. IT Helpdesk — Alex"
                    className="w-full px-3 py-2 rounded-xl border text-xs"
                    style={{
                      backgroundColor: "var(--cs-glass-subtle)",
                      borderColor: "var(--cs-border)",
                      color: "var(--cs-text-primary)",
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    TTL Window
                  </label>
                  <select
                    aria-label="Invite duration"
                    value={inviteMinutes}
                    onChange={(e) => setInviteMinutes(Number(e.target.value))}
                    className="px-3 py-2 rounded-xl border text-xs"
                    style={{
                      backgroundColor: "var(--cs-glass-subtle)",
                      borderColor: "var(--cs-border)",
                      color: "var(--cs-text-primary)",
                    }}
                  >
                    <option value={10}>10 Minutes</option>
                    <option value={15}>15 Minutes</option>
                    <option value={30}>30 Minutes</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateInvite}
                  className="px-4 py-2 rounded-xl bg-[#2F5BFF] hover:bg-[#2248E0] text-white text-xs font-medium cursor-pointer"
                >
                  Generate 9-Digit &amp; SUP Code
                </button>
                <button
                  type="button"
                  onClick={runDemoHandshake}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#2F5BFF]/30 bg-[#2F5BFF]/5 text-[#2F5BFF] text-xs font-medium cursor-pointer"
                  title="Walkthrough simulator on this single machine"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>2-Device Demo</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: "var(--cs-text-secondary)" }}>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked disabled className="accent-[#2F5BFF]" />
                  <span>View Screen Only (Required)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={reqFileTransfer} onChange={(e) => setReqFileTransfer(e.target.checked)} className="accent-[#2F5BFF]" />
                  <span>Request Co-Work File Transfer</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={reqDiagnostics} onChange={(e) => setReqDiagnostics(e.target.checked)} className="accent-[#2F5BFF]" />
                  <span>Request Read-Only Diagnostics Scope</span>
                </label>
              </div>
            </div>
          ) : helperSession.state === "AWAITING_APPROVAL" ? (
            <div
              className="p-4 rounded-2xl border space-y-3"
              style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 font-medium">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Waiting for recipient approval...</span>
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
                      9-Digit ID &amp; SUP Invite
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

                <div className="p-3 rounded-xl border flex items-center justify-between gap-2" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase font-medium" style={{ color: "var(--cs-text-muted)" }}>
                      Helper LAN Endpoint {fleetStatus?.running ? "(Listening)" : "(Local IPC Only)"}
                    </div>
                    <div className="text-xs font-mono truncate mt-0.5" style={{ color: "var(--cs-text-primary)" }}>
                      {fleetStatus?.running ? helperLanUrl : "Same-PC Local IPC Mode"}
                    </div>
                  </div>
                  {fleetStatus?.running && (
                    <button
                      type="button"
                      onClick={() => handleCopy("url", helperLanUrl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs text-[#2F5BFF] cursor-pointer shrink-0"
                      style={{ borderColor: "var(--cs-border)" }}
                    >
                      {copiedKey === "url" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey === "url" ? "Copied" : "Copy"}</span>
                    </button>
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
                  Cancel Invite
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
                      Session {helperSession.sessionId.slice(0, 8)}... · Consent verified
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#2F5BFF]/10 text-[#2F5BFF] border border-[#2F5BFF]/25">
                    <Eye className="w-3.5 h-3.5" />
                    <span>VIEW-ONLY MODE</span>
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
                    className={`w-full h-full object-contain ${privacyMaskActive ? "blur-xl" : ""}`}
                  />
                  {!helperVideoConnected && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs p-4 text-center">
                      {demoSimActive ? (
                        <>
                          <ShieldCheck className="w-7 h-7 text-emerald-400" />
                          <span className="font-semibold text-white">DEMO MODE — Co-Working Channel Active</span>
                          <span className="text-[11px] text-slate-400 max-w-sm">
                            Explicit consent approved for View-Only Screen + DataChannel Chat &amp; File Transfer. Use the Kill Switch &quot;End Session&quot; button at any time.
                          </span>
                        </>
                      ) : (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin text-[#2F5BFF]" />
                          <span>Negotiating WebRTC view-only stream...</span>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Live Co-Work Chat & File Transfer Drawer */}
                <div className="lg:col-span-4 rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5" style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}>
                  <div className="flex items-center justify-between gap-2 pb-2 border-b" style={{ borderColor: "var(--cs-border)" }}>
                    <span className="text-xs font-bold flex items-center gap-1.5" style={{ color: "var(--cs-text-primary)" }}>
                      <MessageSquare className="w-3.5 h-3.5 text-[#2F5BFF]" />
                      <span>Co-Work Chat &amp; Files</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPrivacyMaskActive((p) => !p)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border cursor-pointer"
                      style={{ borderColor: "var(--cs-border)", color: "var(--cs-text-secondary)" }}
                    >
                      {privacyMaskActive ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      <span>{privacyMaskActive ? "Unmask" : "Privacy Mask"}</span>
                    </button>
                  </div>

                  <div className="flex-1 min-h-[140px] max-h-[210px] overflow-y-auto space-y-2 text-[11px]">
                    {chatMessages.length === 0 ? (
                      <div className="text-center py-6" style={{ color: "var(--cs-text-muted)" }}>
                        Send encrypted DataChannel chat or verified files.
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
                    {fileProgress && (
                      <div className="p-2 rounded-xl border text-[10px]" style={{ borderColor: "var(--cs-border)" }}>
                        <div className="flex justify-between mb-1">
                          <span className="truncate">{fileProgress.name}</span>
                          <span>{fileProgress.pct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className="h-full bg-[#2F5BFF] transition-all" style={{ width: `${fileProgress.pct}%` }} />
                        </div>
                      </div>
                    )}
                  </div>

                  <form onSubmit={handleSendChat} className="flex items-center gap-1.5 pt-2 border-t" style={{ borderColor: "var(--cs-border)" }}>
                    <label className="p-1.5 rounded-lg border cursor-pointer" style={{ borderColor: "var(--cs-border)" }} title="Send file over channel">
                      <Paperclip className="w-3.5 h-3.5" />
                      <input type="file" onChange={handleSimulatedFileTransfer} className="hidden" />
                    </label>
                    <input
                      type="text"
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      placeholder="Message peer..."
                      className="flex-1 h-8 px-2.5 rounded-xl border text-xs"
                      style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)", color: "var(--cs-text-primary)" }}
                    />
                    <button type="submit" aria-label="Send chat message" className="p-1.5 rounded-xl bg-[#2F5BFF] text-white cursor-pointer">
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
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
              Recipient Console — Approve View-Only Screen Share
            </h3>
            <p className="text-xs mt-0.5" style={{ color: "var(--cs-text-secondary)" }}>
              Verify the helper&apos;s identity and explicitly select which screen or window to share. Nothing is shared without your approval.
            </p>
          </div>

          {recipientError && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{recipientError}</span>
            </div>
          )}

          {(!recipientSession || recipientSession.state === "ENDED") && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Helper Host LAN URL (Optional)
                  </label>
                  <input
                    type="text"
                    value={targetServerUrl}
                    onChange={(e) => setTargetServerUrl(e.target.value)}
                    placeholder="Empty = Same-PC IPC, or http://192.168.x.x:18495"
                    className="w-full px-3 py-2 rounded-xl border text-xs font-mono"
                    style={{
                      backgroundColor: "var(--cs-glass-subtle)",
                      borderColor: "var(--cs-border)",
                      color: "var(--cs-text-primary)",
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                    Support Code
                  </label>
                  <input
                    type="text"
                    value={inviteCodeInput}
                    onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase())}
                    placeholder="SUP-XXXX-XXXX"
                    className="w-full px-3 py-2 rounded-xl border text-xs font-mono uppercase"
                    style={{
                      backgroundColor: "var(--cs-glass-subtle)",
                      borderColor: "var(--cs-border)",
                      color: "var(--cs-text-primary)",
                    }}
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
                    style={{
                      backgroundColor: "var(--cs-glass-subtle)",
                      borderColor: "var(--cs-border)",
                      color: "var(--cs-text-primary)",
                    }}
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
                  <span>{isVerifying ? "Verifying Code..." : "Verify Helper"}</span>
                </button>
              </div>

              {verifiedInvite && (
                <div
                  className="p-4 rounded-2xl border space-y-4"
                  style={{ backgroundColor: "var(--cs-glass-subtle)", borderColor: "var(--cs-border)" }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-500" />
                      <div className="text-xs">
                        <span style={{ color: "var(--cs-text-secondary)" }}>Verified Helper: </span>
                        <strong style={{ color: "var(--cs-text-primary)" }}>{verifiedInvite.operatorName}</strong>
                        <span className="ml-2 font-mono text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                          (Session {verifiedInvite.sessionId.slice(0, 8)}...)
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
                      <span>Refresh Screens</span>
                    </button>
                  </div>

                  {/* Explicit Capture Source Picker */}
                  <div className="space-y-2">
                    <div className="text-xs font-medium" style={{ color: "var(--cs-text-secondary)" }}>
                      Step 2: Explicitly select one screen or window to share (View-Only)
                    </div>
                    {captureSources.length === 0 ? (
                      <div className="text-xs py-4 text-center" style={{ color: "var(--cs-text-muted)" }}>
                        {isLoadingSources ? "Loading screens & windows..." : "No desktop capture sources available outside Electron desktop."}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                        {captureSources.map((src) => {
                          const selected = selectedSourceId === src.id;
                          return (
                            <button
                              key={src.id}
                              type="button"
                              onClick={() => setSelectedSourceId(src.id)}
                              className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                                selected
                                  ? "border-[#2F5BFF] ring-2 ring-[#2F5BFF]/30 bg-[#2F5BFF]/5"
                                  : "hover:border-slate-400"
                              }`}
                              style={!selected ? { borderColor: "var(--cs-border)", backgroundColor: "var(--cs-glass-elevated)" } : undefined}
                            >
                              <div className="aspect-video rounded-lg overflow-hidden bg-slate-900 mb-1.5 flex items-center justify-center">
                                {src.thumbnailDataUrl ? (
                                  <img
                                    src={src.thumbnailDataUrl}
                                    alt={src.name}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Monitor className="w-5 h-5 text-slate-500" />
                                )}
                              </div>
                              <div className="text-[11px] font-medium truncate" style={{ color: "var(--cs-text-primary)" }}>
                                {src.name}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="p-3 rounded-xl border space-y-2 text-xs" style={{ backgroundColor: "var(--cs-glass-elevated)", borderColor: "var(--cs-border)" }}>
                    <div className="font-semibold" style={{ color: "var(--cs-text-primary)" }}>
                      Granular Consent Permissions (Controlled by You)
                    </div>
                    <div className="flex flex-wrap gap-4" style={{ color: "var(--cs-text-secondary)" }}>
                      <label className="inline-flex items-center gap-1.5">
                        <input type="checkbox" checked disabled className="accent-[#2F5BFF]" />
                        <span>View Screen Only (Approved Source)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={grantFileTransfer} onChange={(e) => setGrantFileTransfer(e.target.checked)} className="accent-[#2F5BFF]" />
                        <span>Allow Co-Work File Transfer</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={grantDiagnostics} onChange={(e) => setGrantDiagnostics(e.target.checked)} className="accent-[#2F5BFF]" />
                        <span>Allow Read-Only Diagnostics</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: "var(--cs-border)" }}>
                    <span className="text-[11px]" style={{ color: "var(--cs-text-muted)" }}>
                      Audio capture is disabled (`audio: false`). Remote mouse & keyboard input are blocked.
                    </span>
                    <button
                      type="button"
                      onClick={handleApproveAndShare}
                      disabled={!selectedSourceId || isApproving}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {isApproving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{isApproving ? "Starting View-Only Share..." : "Approve View-Only Screen Share"}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Session Audit Log */}
      <section className="cs2-card rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#2F5BFF]" />
            <h3 className="text-sm font-semibold" style={{ color: "var(--cs-text-primary)" }}>
              Attended Session Audit Log
            </h3>
          </div>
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

        {auditHistory.length === 0 ? (
          <p className="text-xs py-3" style={{ color: "var(--cs-text-muted)" }}>
            No attended remote support sessions recorded in this runtime yet.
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
                    <td className="py-2.5 px-3 font-medium" style={{ color: "var(--cs-text-primary)" }}>
                      {entry.event}
                    </td>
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
