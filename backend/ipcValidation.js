const net = require('net');
const { z } = require('zod');
const { deepLinkUrlSchema } = require('./deepLink');

const nonEmptySafeStr = (max = 512) => z.string().trim().min(1).max(max);

const filePathSchema = z.preprocess(
  (val) => (typeof val === 'string' ? val : val && typeof val === 'object' ? val.filePath : ''),
  z.string().trim().min(1).max(1024)
);

const dirScanSchema = z.preprocess(
  (val) => (typeof val === 'string' ? { dirPath: val } : val),
  z.object({
    dirPath: nonEmptySafeStr(1024),
    maxFiles: z.number().int().min(1).max(250).optional(),
  })
);

const blockIpSchema = z.object({
  ip: z
    .string()
    .trim()
    .refine((val) => net.isIP(val) !== 0, { message: 'Must be a valid IPv4 or IPv6 address' }),
  reason: z.string().trim().max(300).optional(),
  incidentId: z.string().trim().max(128).nullable().optional(),
});

const killProcessSchema = z.object({
  pid: z.number().int().min(5).max(4194304),
  processName: z.string().trim().max(260).optional(),
  expectedExePath: z.string().trim().max(1024).optional(),
  expectedStartTime: z.string().trim().max(64).optional(),
  reason: z.string().trim().max(300).optional(),
});

const allowlistSchema = z.object({
  kind: z.enum(['HASH', 'PATH', 'PROCESS', 'IP', 'SENDER']),
  value: nonEmptySafeStr(1024),
  reason: z.string().trim().max(300).optional(),
});

const blockSenderSchema = z.object({
  sender: z.string().trim().min(3).max(255),
  reason: z.string().trim().max(300).optional(),
});

const computeJobSchema = z.object({
  workloadType: z.string().trim().min(1).max(64),
  owner: z.string().trim().max(64).optional(),
  items: z.array(z.any()).min(1).max(500),
  timeoutMs: z.number().int().min(1000).max(15000).optional(),
});

const remoteSupportRequestSchema = z.object({
  baseUrl: nonEmptySafeStr(512),
  endpoint: nonEmptySafeStr(256).refine((ep) => ep.startsWith('/api/support/') && !ep.includes('..'), {
    message: 'Endpoint must target /api/support/*',
  }),
  method: z.enum(['GET', 'POST']).optional(),
  body: z.any().optional(),
  token: z.string().trim().max(512).optional(),
  tlsFingerprint: z.string().trim().max(256).optional(),
});

const backupPassphraseSchema = z.preprocess(
  (val) => (typeof val === 'string' ? val : val && typeof val === 'object' ? val.passphrase : ''),
  z.string().min(6, 'Passphrase must be at least 6 characters').max(256)
);

const scheduleScanSchema = z.object({
  id: z.string().trim().max(64).optional(),
  folderPath: z.string().trim().max(1024).optional().default(''),
  frequency: z.enum(['OFF', 'DAILY', 'WEEKLY']),
  runHour: z.number().int().min(0).max(23).optional(),
  runMinute: z.number().int().min(0).max(59).optional(),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  enabled: z.boolean().optional(),
});

const userSettingsSchema = z.object({
  retentionDays: z.number().int().min(7).max(365).optional(),
  cpuAlertThreshold: z.number().min(10).max(99).optional(),
  ramAlertThreshold: z.number().min(10).max(99).optional(),
  scheduledScanInterval: z.enum(['OFF', 'DAILY', 'WEEKLY']).optional(),
  privacyMasking: z.boolean().optional(),
  stunUrl: z.string().trim().max(512).optional(),
  turnUrl: z.string().trim().max(512).optional(),
  turnUsername: z.string().trim().max(128).optional(),
  maxTransferMb: z.number().int().min(5).max(250).optional(),
  notifyDesktop: z.boolean().optional(),
  webhookUrl: z.string().trim().max(512).optional(),
  telegramChatId: z.string().trim().max(128).optional(),
  smtpHost: z.string().trim().max(256).optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  smtpUser: z.string().trim().max(256).optional(),
  smtpTo: z.string().trim().max(256).optional(),
  geoIpCsvPath: z.string().trim().max(1024).optional(),
  weeklyReportEnabled: z.boolean().optional(),
  outboundAlertThresholdMbps: z.number().min(1).max(10000).optional(),
  onboardingCompleted: z.boolean().optional(),
});

const alertIdSchema = z.object({
  id: nonEmptySafeStr(128),
});

const alertSnoozeSchema = z.object({
  id: nonEmptySafeStr(128),
  minutes: z.number().int().min(5).max(10080).optional().default(60),
});

const alertTestSchema = z.object({
  channel: z.enum(['desktop', 'webhook', 'telegram', 'smtp']),
});

const eventLogQuerySchema = z.object({
  logName: z.enum(['Application', 'System', 'Security']).optional().default('Application'),
  level: z.enum(['ALL', 'CRITICAL', 'ERROR', 'WARNING', 'INFO']).optional().default('ALL'),
  hours: z.number().int().min(1).max(720).optional().default(48),
  limit: z.number().int().min(10).max(250).optional().default(80),
  search: z.string().trim().max(120).optional().default(''),
});

const startupToggleSchema = z.object({
  itemKind: z.enum(['STARTUP_ITEM', 'SCHEDULED_TASK']),
  id: nonEmptySafeStr(512),
  name: nonEmptySafeStr(256),
  location: z.string().trim().max(512).optional().default(''),
  command: z.string().trim().max(1024).optional().default(''),
  taskPath: z.string().trim().max(512).optional().default('\\'),
  enable: z.boolean(),
});

const wingetUpgradeSchema = z.object({
  packageId: z
    .string()
    .trim()
    .min(2)
    .max(128)
    .regex(/^[A-Za-z0-9._-]+$/, 'Invalid winget package identifier'),
});

const ipLookupSchema = z.object({
  ip: z
    .string()
    .trim()
    .refine((val) => net.isIP(val) !== 0, { message: 'Must be a valid IPv4 or IPv6 address' }),
});

const supportInputLockSchema = z.object({
  lockId: nonEmptySafeStr(128),
  locked: z.boolean(),
  reason: z.string().trim().max(120).optional().default('consent-dialog'),
});

const VK_TO_KEY_CODE = Object.freeze({
  8: 'Backspace',
  9: 'Tab',
  13: 'Enter',
  16: 'ShiftLeft',
  17: 'ControlLeft',
  18: 'AltLeft',
  20: 'CapsLock',
  27: 'Escape',
  32: 'Space',
  33: 'PageUp',
  34: 'PageDown',
  35: 'End',
  36: 'Home',
  37: 'ArrowLeft',
  38: 'ArrowUp',
  39: 'ArrowRight',
  40: 'ArrowDown',
  45: 'Insert',
  46: 'Delete',
  91: 'MetaLeft',
  92: 'MetaRight',
  93: 'ContextMenu',
  112: 'F1',
  113: 'F2',
  114: 'F3',
  115: 'F4',
  116: 'F5',
  117: 'F6',
  118: 'F7',
  119: 'F8',
  120: 'F9',
  121: 'F10',
  122: 'F11',
  123: 'F12',
  144: 'NumLock',
  145: 'ScrollLock',
  186: 'Semicolon',
  187: 'Equal',
  188: 'Comma',
  189: 'Minus',
  190: 'Period',
  191: 'Slash',
  192: 'Backquote',
  219: 'BracketLeft',
  220: 'Backslash',
  221: 'BracketRight',
  222: 'Quote',
});

function vkToKeyCode(vk) {
  const num = Number(vk);
  if (!Number.isInteger(num) || num < 0 || num > 255) return null;
  if (num >= 65 && num <= 90) return `Key${String.fromCharCode(num)}`;
  if (num >= 48 && num <= 57) return `Digit${String.fromCharCode(num)}`;
  if (num >= 96 && num <= 105) return `Numpad${num - 96}`;
  return VK_TO_KEY_CODE[num] || null;
}

const supportV3InputSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('mv'),
    d: z.string().trim().max(64).optional(),
    x: z.number().finite().min(0).max(1),
    y: z.number().finite().min(0).max(1),
    e: z.number().int().min(1),
    s: z.number().int().min(0).optional(),
    sessionId: nonEmptySafeStr(128).optional(),
    targetToken: z.string().trim().max(256).optional(),
  }),
  z.object({
    op: z.literal('btn'),
    b: z.enum(['l', 'r', 'm', 'x1', 'x2']),
    dn: z.boolean(),
    d: z.string().trim().max(64).optional(),
    x: z.number().finite().min(0).max(1).optional(),
    y: z.number().finite().min(0).max(1).optional(),
    e: z.number().int().min(1),
    s: z.number().int().min(0).optional(),
    sessionId: nonEmptySafeStr(128).optional(),
    targetToken: z.string().trim().max(256).optional(),
  }),
  z.object({
    op: z.literal('wh'),
    dx: z.number().finite().min(-2400).max(2400).optional().default(0),
    dy: z.number().finite().min(-2400).max(2400).optional().default(0),
    d: z.string().trim().max(64).optional(),
    x: z.number().finite().min(0).max(1).optional(),
    y: z.number().finite().min(0).max(1).optional(),
    e: z.number().int().min(1),
    s: z.number().int().min(0).optional(),
    sessionId: nonEmptySafeStr(128).optional(),
    targetToken: z.string().trim().max(256).optional(),
  }),
  z.object({
    op: z.literal('key'),
    code: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[A-Za-z0-9]+$/, 'Key code must be alphanumeric'),
    dn: z.boolean(),
    e: z.number().int().min(1),
    s: z.number().int().min(0).optional(),
    sessionId: nonEmptySafeStr(128).optional(),
    targetToken: z.string().trim().max(256).optional(),
  }),
  z.object({
    op: z.literal('txt'),
    s: z
      .string()
      .min(1)
      .max(64)
      .refine((v) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v), {
        message: 'Text contains forbidden control characters',
      }),
    e: z.number().int().min(1),
    seq: z.number().int().min(0).optional(),
    sessionId: nonEmptySafeStr(128).optional(),
    targetToken: z.string().trim().max(256).optional(),
  }),
]);

const legacySupportInjectInputSchema = z.object({
  sessionId: nonEmptySafeStr(128),
  targetToken: z.string().trim().max(256).optional(),
  controlEpoch: z.number().int().nonnegative(),
  kind: z.enum(['move', 'click', 'dblclick', 'rightclick', 'mousedown', 'mouseup', 'wheel', 'key', 'keydown', 'keyup', 'text']),
  d: z.string().trim().max(64).optional(),
  nx: z.number().min(0).max(1).optional(),
  ny: z.number().min(0).max(1).optional(),
  vk: z.number().int().min(0).max(255).optional(),
  deltaX: z.number().min(-2400).max(2400).optional(),
  deltaY: z.number().min(-2400).max(2400).optional(),
  button: z.enum(['l', 'r', 'm', 'x1', 'x2']).optional(),
  code: z.string().trim().min(1).max(32).regex(/^[A-Za-z0-9]+$/).optional(),
  dn: z.boolean().optional(),
  text: z.string().min(1).max(64).optional(),
  s: z.number().int().min(0).optional(),
});

const supportInjectInputSchema = z.union([supportV3InputSchema, legacySupportInjectInputSchema]);

function normalizeInputPayloadToV3(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Invalid input payload object' };
  }

  if (typeof payload.op === 'string') {
    const res = validateIpcPayload(supportV3InputSchema, payload);
    if (!res.ok) return res;
    return {
      ok: true,
      ops: [res.data],
      sessionId: res.data.sessionId || null,
      targetToken: res.data.targetToken || null,
      controlEpoch: res.data.e,
    };
  }

  const leg = validateIpcPayload(legacySupportInjectInputSchema, payload);
  if (!leg.ok) return leg;
  const d = leg.data;
  if (d.controlEpoch < 1) {
    return { ok: false, error: 'Invalid IPC payload (controlEpoch must be >= 1)' };
  }

  const epoch = d.controlEpoch;
  const coords =
    d.nx !== undefined && d.ny !== undefined
      ? { x: d.nx, y: d.ny, ...(d.d ? { d: d.d } : {}) }
      : {};
  const seqPart = d.s !== undefined ? { s: d.s } : {};
  const ops = [];

  if (d.kind === 'move') {
    if (d.nx === undefined || d.ny === undefined) {
      return { ok: false, error: 'Invalid IPC payload (move requires nx and ny)' };
    }
    ops.push({ op: 'mv', ...coords, e: epoch, ...seqPart });
  } else if (d.kind === 'mousedown' || d.kind === 'mouseup') {
    ops.push({ op: 'btn', b: d.button || 'l', dn: d.kind === 'mousedown', ...coords, e: epoch, ...seqPart });
  } else if (d.kind === 'click' || d.kind === 'rightclick') {
    const btn = d.kind === 'rightclick' ? 'r' : d.button || 'l';
    ops.push({ op: 'btn', b: btn, dn: true, ...coords, e: epoch, ...seqPart });
    ops.push({ op: 'btn', b: btn, dn: false, ...coords, e: epoch });
  } else if (d.kind === 'dblclick') {
    const btn = d.button || 'l';
    ops.push({ op: 'btn', b: btn, dn: true, ...coords, e: epoch, ...seqPart });
    ops.push({ op: 'btn', b: btn, dn: false, ...coords, e: epoch });
    ops.push({ op: 'btn', b: btn, dn: true, ...coords, e: epoch });
    ops.push({ op: 'btn', b: btn, dn: false, ...coords, e: epoch });
  } else if (d.kind === 'wheel') {
    ops.push({
      op: 'wh',
      dx: d.deltaX || 0,
      dy: d.deltaY || 0,
      ...coords,
      e: epoch,
      ...seqPart,
    });
  } else if (d.kind === 'key' || d.kind === 'keydown' || d.kind === 'keyup') {
    const resolvedCode = d.code || vkToKeyCode(d.vk);
    if (!resolvedCode) {
      return { ok: false, error: 'Invalid IPC payload (missing key code or unsupported vk)' };
    }
    if (d.kind === 'key' && d.dn === undefined) {
      ops.push({ op: 'key', code: resolvedCode, dn: true, e: epoch, ...seqPart });
      ops.push({ op: 'key', code: resolvedCode, dn: false, e: epoch });
    } else {
      const dn = d.kind === 'keydown' ? true : d.kind === 'keyup' ? false : Boolean(d.dn);
      ops.push({ op: 'key', code: resolvedCode, dn, e: epoch, ...seqPart });
    }
  } else if (d.kind === 'text') {
    if (!d.text) {
      return { ok: false, error: 'Invalid IPC payload (text payload missing)' };
    }
    ops.push({ op: 'txt', s: d.text, e: epoch });
  }

  for (const opObj of ops) {
    const chk = validateIpcPayload(supportV3InputSchema, opObj);
    if (!chk.ok) return chk;
  }

  return {
    ok: true,
    ops,
    sessionId: d.sessionId,
    targetToken: d.targetToken || null,
    controlEpoch: epoch,
  };
}

const supportControlConsentSchema = z.object({
  sessionId: nonEmptySafeStr(128),
  remoteControlAllowed: z.boolean(),
});

const supportStopSessionSchema = z.object({
  sessionId: nonEmptySafeStr(128),
  reason: z.string().trim().max(200).optional(),
});

const supportCreateInviteSchema = z.object({
  operatorName: z.string().trim().max(80).optional(),
  expiresInMs: z.number().finite().positive().max(60 * 60 * 1000).optional(),
  scamWarningAcknowledged: z.literal(true, {
    errorMap: () => ({
      message: 'You must confirm the scam safety check before creating a help invite.',
    }),
  }),
  requestedScopes: z
    .object({
      viewOnly: z.boolean().optional(),
      remoteControl: z.boolean().optional(),
      fileTransfer: z.boolean().optional(),
      diagnostics: z.boolean().optional(),
    })
    .nullable()
    .optional(),
});

const supportApproveSessionSchema = z.object({
  code: z.string().trim().max(64).optional(),
  sessionId: z.string().trim().max(128).optional(),
  targetName: z.string().trim().max(80).optional(),
  sasConfirmed: z.boolean().optional(),
  scamWarningAcknowledged: z.literal(true, {
    errorMap: () => ({
      message: 'You must confirm you know the caller and accept the scam warning before approving.',
    }),
  }),
  grantedScopes: z
    .object({
      viewOnly: z.boolean().optional(),
      remoteControl: z.boolean().optional(),
      fileTransfer: z.boolean().optional(),
      diagnostics: z.boolean().optional(),
    })
    .nullable()
    .optional(),
}).refine((val) => Boolean((val.code && val.code.length > 0) || (val.sessionId && val.sessionId.length > 0)), {
  message: 'Support invite code or sessionId is required',
});

const retentionPruneSchema = z.object({
  retentionDays: z.number().int().min(1).max(365).optional(),
  pruneOpenIncidents: z.boolean().optional(),
  pruneAuditLogs: z.boolean().optional(),
  scheduled: z.boolean().optional(),
});

const deepLinkResolutionSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(['dismiss', 'review']),
});

const fleetStartListenerSchema = z
  .object({
    port: z.number().int().min(1024).max(65535).optional(),
    host: z.string().trim().max(64).optional(),
    idleAutoOffMinutes: z.number().int().min(5).max(240).optional(),
  })
  .optional();

const fleetSetListenerSchema = z.object({
  enabled: z.boolean(),
  port: z.number().int().min(1024).max(65535).optional(),
  host: z.string().trim().max(64).optional(),
  idleAutoOffMinutes: z.number().int().min(5).max(240).optional(),
});

const fleetIdleConfigSchema = z.object({
  minutes: z.number().int().min(5).max(240),
});

const fleetGenerateCodeSchema = z
  .object({
    label: z.string().trim().max(64).optional(),
    expiresInMs: z.number().int().min(1000).max(3600000).optional(),
  })
  .optional();

const labsFlagsUpdateSchema = z.object({
  computePoolEnabled: z.boolean(),
});

const inviteInputSchema = z.object({
  input: z.string().trim().min(1).max(2048),
});

const sasConfirmationSchema = z.object({
  sessionId: z.string().trim().min(1).max(128),
  sasCode: z.string().trim().regex(/^[0-9]{3}\s?[0-9]{3}$/, 'SAS code must be 6 digits'),
  confirmed: z.literal(true),
});

const lanCandidateV2Schema = z.object({
  ip: z.string().trim().min(1).max(64),
  port: z.number().int().min(1).max(65535),
});

const supportCreateV2InviteSchema = z.object({
  targetName: z.string().trim().max(80).optional(),
  operatorName: z.string().trim().max(80).optional(),
  relayUrl: z.string().trim().max(256).nullable().optional(),
  lanCandidates: z.array(lanCandidateV2Schema).max(8).optional(),
  certFp: z.string().trim().max(128).nullable().optional(),
  forceRelay: z.boolean().optional(),
  privacyMode: z.boolean().optional(),
  allowInsecureLocalRelay: z.boolean().optional(),
  expiresInMs: z.number().finite().positive().max(60 * 60 * 1000).optional(),
  connectSignaling: z.boolean().optional(),
  scamWarningAcknowledged: z.literal(true, {
    errorMap: () => ({
      message: 'You must confirm the scam safety check before creating a help invite.',
    }),
  }),
  requestedScopes: z
    .object({
      viewOnly: z.boolean().optional(),
      remoteControl: z.boolean().optional(),
      fileTransfer: z.boolean().optional(),
      diagnostics: z.boolean().optional(),
    })
    .nullable()
    .optional(),
});

const supportJoinV2Schema = z.object({
  inviteInput: z.string().trim().min(1).max(2048),
  relayUrl: z.string().trim().max(256).nullable().optional(),
  displayName: z.string().trim().max(80).optional(),
  forceRelay: z.boolean().optional(),
  privacyMode: z.boolean().optional(),
  allowInsecureLocalRelay: z.boolean().optional(),
  lanTimeoutMs: z.number().int().min(100).max(15000).optional(),
});

const supportChannelHelloSchema = z.object({
  sessionId: nonEmptySafeStr(128),
  localSdp: z.string().min(1).max(65536),
});

const supportChannelAuthSchema = z.object({
  sessionId: nonEmptySafeStr(128),
  remoteSdp: z.string().min(1).max(65536).optional(),
  hello: z.object({
    type: z.literal('HELLO'),
    v: z.number().int().optional(),
    role: z.enum(['host', 'helper']).optional(),
    name: z.string().max(128).optional(),
    pub: z.string().min(1).max(256),
    nonce: z.string().min(1).max(256),
  }).optional(),
  auth: z.object({
    type: z.literal('HELLO_AUTH'),
    v: z.number().int().optional(),
    sig: z.string().min(1).max(256),
    mac: z.string().max(256).nullable().optional(),
  }).optional(),
});

const supportSignalV2Schema = z.object({
  sessionId: nonEmptySafeStr(128),
  type: z.enum(['offer', 'answer', 'ice', 'bye', 'auth_fail']),
  kind: z.string().trim().max(64).optional(),
  sdp: z.string().max(65536).optional(),
  candidate: z.unknown().optional(),
  payload: z.unknown().optional(),
  stage: z.enum(['binding', 'media']).optional(),
});

const supportUpdateIcePathSchema = z.object({
  sessionId: nonEmptySafeStr(128),
  icePath: z.enum(['host', 'srflx', 'prflx', 'relay']),
});

const supportSessionIdOnlySchema = z.object({
  sessionId: nonEmptySafeStr(128),
  sinceIndex: z.number().int().min(0).max(100000).optional(),
});

const supportNetworkSettingsSchema = z.object({
  relayEnabled: z.boolean().optional(),
  relayUrl: z.string().trim().max(256).optional(),
  privacyRelayOnly: z.boolean().optional(),
});

const supportWebRtcPolicySchema = z.object({
  mode: z.enum(['idle', 'lan', 'internet', 'privacy_relay']),
  privacyRelayOnly: z.boolean().optional(),
});

const supportTestRelaySchema = z.object({
  relayUrl: z.string().trim().max(256).optional(),
});

const supportReleaseAllInputSchema = z.object({
  reason: z.string().trim().min(1).max(120).optional().default('ICE_RECONNECTING'),
}).optional().default({ reason: 'ICE_RECONNECTING' });

const supportReconnectEventSchema = z.object({
  sessionId: nonEmptySafeStr(128),
  outcome: z.enum(['attempt', 'reconnected', 'failed']),
  attempt: z.number().int().min(0).max(10).optional().default(0),
  reason: z.string().trim().max(240).optional().default(''),
});

const supportSyncPillSchema = z.object({
  active: z.boolean().optional().default(true),
  sessionId: nonEmptySafeStr(128).optional(),
  helperName: z.string().trim().max(64).optional().default('Remote Helper'),
  remoteControlEnabled: z.boolean().optional().default(false),
  controlPaused: z.boolean().optional().default(false),
  reconnecting: z.boolean().optional().default(false),
  connectionPathLabel: z.string().trim().max(64).optional().default(''),
  displayId: z.string().trim().max(64).optional(),
});

const supportClipboardReadSchema = z.object({}).strict().optional().default({});

const supportClipboardWriteSchema = z
  .object({
    text: z
      .string()
      .min(1, 'Clipboard text is empty')
      .max(16384, 'Clipboard text exceeds 16,384 character cap')
      .refine((v) => v.trim().length > 0, 'Clipboard text cannot be whitespace only'),
  })
  .strict();

const supportClipboardAuditSchema = z
  .object({
    sessionId: nonEmptySafeStr(128),
    direction: z.enum(['sent', 'accepted']),
    charCount: z.number().int().min(1).max(16384),
    sha256Prefix: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{8,16}$/i, 'Invalid sha256Prefix')
      .optional(),
  })
  .strict();

const supportPeerAuditWitnessSchema = z
  .object({
    sessionId: nonEmptySafeStr(128),
    receipt: z
      .object({
        type: z.literal('AUDIT_WITNESS'),
        v: z.literal(1),
        sessionId: nonEmptySafeStr(128),
        role: z.enum(['host', 'helper']),
        headSeq: z.number().int().min(0).max(100000000),
        headHash: z.string().trim().regex(/^([a-f0-9]{64}|GENESIS)$/i, 'Invalid audit headHash'),
        eventCount: z.number().int().min(0).max(100000000),
        timestamp: z.string().trim().min(1).max(64),
        pub: z.string().trim().min(16).max(256),
        sig: z.string().trim().min(16).max(256),
      })
      .strict(),
  })
  .strict();

function validateIpcPayload(schema, payload) {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const field = first && first.path && first.path.length ? `${first.path.join('.')}: ` : '';
    return {
      ok: false,
      error: `Invalid IPC payload (${field}${first ? first.message : 'schema validation failed'})`,
    };
  }
  return { ok: true, data: parsed.data };
}

module.exports = {
  filePathSchema,
  dirScanSchema,
  blockIpSchema,
  killProcessSchema,
  allowlistSchema,
  blockSenderSchema,
  computeJobSchema,
  remoteSupportRequestSchema,
  backupPassphraseSchema,
  scheduleScanSchema,
  userSettingsSchema,
  alertIdSchema,
  alertSnoozeSchema,
  alertTestSchema,
  eventLogQuerySchema,
  startupToggleSchema,
  wingetUpgradeSchema,
  ipLookupSchema,
  supportInputLockSchema,
  supportInjectInputSchema,
  supportV3InputSchema,
  legacySupportInjectInputSchema,
  normalizeInputPayloadToV3,
  vkToKeyCode,
  supportControlConsentSchema,
  supportStopSessionSchema,
  supportCreateInviteSchema,
  supportApproveSessionSchema,
  retentionPruneSchema,
  deepLinkUrlSchema,
  deepLinkResolutionSchema,
  fleetStartListenerSchema,
  fleetSetListenerSchema,
  fleetIdleConfigSchema,
  fleetGenerateCodeSchema,
  labsFlagsUpdateSchema,
  inviteInputSchema,
  sasConfirmationSchema,
  supportCreateV2InviteSchema,
  supportJoinV2Schema,
  supportChannelHelloSchema,
  supportChannelAuthSchema,
  supportSignalV2Schema,
  supportUpdateIcePathSchema,
  supportSessionIdOnlySchema,
  supportNetworkSettingsSchema,
  supportWebRtcPolicySchema,
  supportTestRelaySchema,
  supportReleaseAllInputSchema,
  supportReconnectEventSchema,
  supportSyncPillSchema,
  supportClipboardReadSchema,
  supportClipboardWriteSchema,
  supportClipboardAuditSchema,
  supportPeerAuditWitnessSchema,
  validateIpcPayload,
};
