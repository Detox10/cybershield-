const net = require('net');
const { z } = require('zod');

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
});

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
  validateIpcPayload,
};
