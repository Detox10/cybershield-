const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  formatSqliteUrl,
  applySqlitePragmas,
  getSqlitePragmaStatusFromClient,
} = require('./db');
const {
  AuditAnchorStore,
  createEmptyAnchorPayload,
  normalizeAnchorPayload,
} = require('./auditAnchorStore');

const BACKUP_KDF_V2 = Object.freeze({
  algorithm: 'scrypt',
  N: 131072,
  r: 8,
  p: 1,
  keyLen: 32,
});

const BACKUP_KDF_V1_LEGACY = Object.freeze({
  algorithm: 'scrypt',
  N: 16384,
  r: 8,
  p: 1,
  keyLen: 32,
});

const BACKUP_SCRYPT_MAXMEM = 256 * 1024 * 1024;

let APP_VERSION = '1.0.0';
try {
  const pkg = require('../package.json');
  if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
    APP_VERSION = pkg.version.trim();
  }
} catch (_) {}

function validateScryptKdfParams(kdf) {
  if (!kdf || typeof kdf !== 'object' || Array.isArray(kdf)) {
    return { ok: false, error: 'Backup header is missing valid KDF parameters' };
  }
  if (kdf.algorithm !== 'scrypt') {
    return { ok: false, error: `Unsupported backup KDF algorithm: ${String(kdf.algorithm || 'unknown')}` };
  }
  const N = kdf.N;
  const r = kdf.r;
  const p = kdf.p;
  const keyLen = kdf.keyLen;
  if (typeof N === 'number' && typeof r === 'number' && typeof p === 'number' && 128 * N * r * p > BACKUP_SCRYPT_MAXMEM) {
    return { ok: false, error: 'Backup KDF parameters exceed safe memory bounds' };
  }
  if (!Number.isInteger(N) || N < 16384 || N > 262144 || (N & (N - 1)) !== 0) {
    return { ok: false, error: 'Backup KDF cost N must be a power of 2 between 16384 and 262144' };
  }
  if (!Number.isInteger(r) || r < 1 || r > 16) {
    return { ok: false, error: 'Backup KDF block size r must be between 1 and 16' };
  }
  if (!Number.isInteger(p) || p < 1 || p > 4) {
    return { ok: false, error: 'Backup KDF parallelization p must be between 1 and 4' };
  }
  if (keyLen !== 32) {
    return { ok: false, error: 'Backup KDF keyLen must be 32 bytes' };
  }
  if (128 * N * r * p > BACKUP_SCRYPT_MAXMEM) {
    return { ok: false, error: 'Backup KDF parameters exceed safe memory bounds' };
  }
  return { ok: true, params: { algorithm: 'scrypt', N, r, p, keyLen } };
}

let PrismaClientCtor = null;
function loadPrismaClientCtor() {
  if (PrismaClientCtor) return PrismaClientCtor;
  try {
    PrismaClientCtor = require('@prisma/client').PrismaClient;
    return PrismaClientCtor;
  } catch (err) {
    const candidatePaths = [
      path.join(process.resourcesPath || '', 'app', 'node_modules', '.prisma', 'client'),
      path.join(process.resourcesPath || '', 'node_modules', '.prisma', 'client'),
      path.join(__dirname, '..', 'node_modules', '.prisma', 'client'),
    ];
    for (const cand of candidatePaths) {
      try {
        if (cand && fs.existsSync(cand)) {
          PrismaClientCtor = require(cand).PrismaClient;
          if (PrismaClientCtor) return PrismaClientCtor;
        }
      } catch (_) { }
    }
    throw err;
  }
}

function canonicalJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  return (
    '{' +
    keys
      .map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k]))
      .join(',') +
    '}'
  );
}

function computeChainHash(prevHash, payloadObj) {
  const canonical = canonicalJson(payloadObj);
  return crypto
    .createHash('sha256')
    .update(`${String(prevHash || 'GENESIS')}|${canonical}`, 'utf8')
    .digest('hex');
}

const MIGRATIONS = [
  {
    version: 1,
    name: 'create_cs2_persistence_tables',
    statements: [
      `CREATE TABLE IF NOT EXISTS compute_jobs (
        id TEXT PRIMARY KEY,
        workload_type TEXT NOT NULL,
        owner TEXT NOT NULL,
        item_count INTEGER NOT NULL,
        timeout_ms INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        duration_ms INTEGER,
        batch_digest TEXT,
        digest_verified INTEGER NOT NULL DEFAULT 0,
        result_json TEXT,
        error TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_compute_jobs_created ON compute_jobs(created_at DESC)`,

      `CREATE TABLE IF NOT EXISTS credit_ledger (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        owner TEXT NOT NULL,
        workload_type TEXT NOT NULL,
        credits_earned INTEGER NOT NULL,
        pool_scope TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_credit_ledger_created ON credit_ledger(created_at DESC)`,

      `CREATE TABLE IF NOT EXISTS remote_support_sessions (
        session_id TEXT PRIMARY KEY,
        code TEXT,
        numeric_id TEXT,
        operator_name TEXT NOT NULL,
        target_name TEXT,
        state TEXT NOT NULL,
        view_only INTEGER NOT NULL DEFAULT 1,
        remote_control_allowed INTEGER NOT NULL DEFAULT 0,
        requested_scopes_json TEXT,
        granted_scopes_json TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        approved_at TEXT,
        ended_at TEXT,
        end_reason TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_rs_sessions_created ON remote_support_sessions(created_at DESC)`,

      `CREATE TABLE IF NOT EXISTS remote_support_audit (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        event TEXT NOT NULL,
        session_id TEXT NOT NULL,
        operator_name TEXT NOT NULL,
        target_name TEXT,
        state TEXT NOT NULL,
        view_only INTEGER NOT NULL DEFAULT 1,
        remote_control_allowed INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        timestamp TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        row_hash TEXT NOT NULL
      )`,

      `CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        stage TEXT NOT NULL DEFAULT 'NEW',
        vector TEXT,
        target_host TEXT,
        description TEXT,
        source_kind TEXT NOT NULL DEFAULT 'incident',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_cs2_incidents_created ON incidents(created_at DESC)`,

      `CREATE TABLE IF NOT EXISTS incident_notes (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        note_text TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT 'local-owner',
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_incident_notes_inc ON incident_notes(incident_id, created_at ASC)`,

      `CREATE TABLE IF NOT EXISTS incident_stage_history (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        from_stage TEXT,
        to_stage TEXT NOT NULL,
        actor TEXT NOT NULL DEFAULT 'local-owner',
        changed_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_incident_stage_inc ON incident_stage_history(incident_id, changed_at DESC)`,

      `CREATE TABLE IF NOT EXISTS device_tags (
        device_id TEXT PRIMARY KEY,
        tag TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,

      `CREATE TABLE IF NOT EXISTS graph_views (
        name TEXT PRIMARY KEY,
        preset_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,

      `CREATE TABLE IF NOT EXISTS policy_audit (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        item_id TEXT NOT NULL,
        status TEXT NOT NULL,
        action_label TEXT NOT NULL,
        actor TEXT NOT NULL DEFAULT 'local-owner',
        details_json TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        row_hash TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_policy_audit_item ON policy_audit(item_id, seq DESC)`,

      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    version: 2,
    name: 'add_compute_prompt3_fields',
    statements: [
      `ALTER TABLE compute_jobs ADD COLUMN payload_json TEXT`,
      `ALTER TABLE compute_jobs ADD COLUMN cpu_seconds REAL`,
      `ALTER TABLE credit_ledger ADD COLUMN cpu_seconds REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE credit_ledger ADD COLUMN thread_weight REAL NOT NULL DEFAULT 1`,
      `CREATE TABLE IF NOT EXISTS compute_rejected_log (
        id TEXT PRIMARY KEY,
        workload_type TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        message TEXT NOT NULL,
        details_json TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_compute_rejected_created ON compute_rejected_log(created_at DESC)`,
    ],
  },
  {
    version: 3,
    name: 'add_scheduler_retention_remediation_tables',
    statements: [
      `CREATE TABLE IF NOT EXISTS scheduled_scans (
        id TEXT PRIMARY KEY,
        folder_path TEXT NOT NULL,
        frequency TEXT NOT NULL DEFAULT 'OFF',
        run_hour INTEGER NOT NULL DEFAULT 2,
        run_minute INTEGER NOT NULL DEFAULT 0,
        day_of_week INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 0,
        last_run_at TEXT,
        next_run_at TEXT,
        last_status TEXT,
        last_summary_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sched_scans_next ON scheduled_scans(enabled, next_run_at)`,

      `CREATE TABLE IF NOT EXISTS retention_history (
        id TEXT PRIMARY KEY,
        ran_at TEXT NOT NULL,
        retention_days INTEGER NOT NULL,
        deleted_scans INTEGER NOT NULL DEFAULT 0,
        deleted_alerts INTEGER NOT NULL DEFAULT 0,
        deleted_emails INTEGER NOT NULL DEFAULT 0,
        deleted_telemetry INTEGER NOT NULL DEFAULT 0,
        vacuumed INTEGER NOT NULL DEFAULT 0,
        summary TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_retention_ran_at ON retention_history(ran_at DESC)`,

      `CREATE TABLE IF NOT EXISTS allowlist_entries (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
      )`,
      `CREATE INDEX IF NOT EXISTS idx_allowlist_kind_val ON allowlist_entries(kind, value, active)`,

      `CREATE TABLE IF NOT EXISTS blocked_senders (
        id TEXT PRIMARY KEY,
        sender TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
      )`,
      `CREATE INDEX IF NOT EXISTS idx_blocked_senders_active ON blocked_senders(sender, active)`,

      `CREATE TABLE IF NOT EXISTS remediation_actions (
        id TEXT PRIMARY KEY,
        action_type TEXT NOT NULL,
        target TEXT NOT NULL,
        metadata_json TEXT,
        status TEXT NOT NULL,
        error_message TEXT,
        created_at TEXT NOT NULL,
        undone_at TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_remediation_created ON remediation_actions(created_at DESC)`,
    ],
  },
  {
    version: 4,
    name: 'add_correlated_alerts_table',
    statements: [
      `CREATE TABLE IF NOT EXISTS correlated_alerts (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        dedupe_key TEXT NOT NULL UNIQUE,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        target TEXT,
        source TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'OPEN',
        snoozed_until TEXT,
        occurrence_count INTEGER NOT NULL DEFAULT 1,
        metadata_json TEXT,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        acknowledged_at TEXT,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_correlated_alerts_status ON correlated_alerts(status, last_seen_at DESC)`,
    ],
  },
  {
    version: 5,
    name: 'add_remote_support_control_epoch',
    statements: [
      `ALTER TABLE remote_support_sessions ADD COLUMN control_epoch INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    version: 6,
    name: 'add_remote_support_transport_binding',
    statements: [
      `ALTER TABLE remote_support_sessions ADD COLUMN transport TEXT NOT NULL DEFAULT 'lan'`,
      `ALTER TABLE remote_support_sessions ADD COLUMN sas_verified INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE remote_support_sessions ADD COLUMN ice_path TEXT`,
      `ALTER TABLE remote_support_sessions ADD COLUMN peer_pub TEXT`,
    ],
  },
];

function resolveDirFromSqliteUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('file:')) return null;
  let rest = rawUrl.slice('file:'.length);
  const qIdx = rest.indexOf('?');
  if (qIdx >= 0) rest = rest.slice(0, qIdx);
  rest = rest.trim();
  if (!rest) return null;
  if (/^\/[A-Za-z]:/.test(rest)) {
    rest = rest.slice(1);
  }
  return path.dirname(path.resolve(rest));
}

function buildRemoteSupportPayloadFromRow(r) {
  return {
    id: r.id,
    event: r.event,
    sessionId: r.session_id,
    operatorName: r.operator_name,
    targetName: r.target_name ?? null,
    state: r.state,
    viewOnly: Boolean(r.view_only),
    remoteControlAllowed: Boolean(r.remote_control_allowed),
    reason: r.reason ?? null,
    timestamp: r.timestamp,
  };
}

function buildPolicyPayloadFromRow(r) {
  let details = {};
  try {
    details = JSON.parse(r.details_json || '{}');
  } catch (_) {
    details = { __corrupted_details__: r.details_json };
  }
  return {
    id: r.id,
    itemId: r.item_id,
    status: r.status,
    actionLabel: r.action_label,
    actor: r.actor,
    details,
    timestamp: r.timestamp,
  };
}

function verifyArrayChainInMemory(rows, buildPayloadFromColumns) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      ok: true,
      head: { seq: 0, rowHash: 'GENESIS', count: 0 },
      reason: null,
    };
  }
  const sorted = [...rows].sort((a, b) => Number(a.seq) - Number(b.seq));
  let expectedPrev = 'GENESIS';
  for (const r of sorted) {
    if (r.prev_hash !== expectedPrev) {
      return {
        ok: false,
        head: null,
        reason: `Backup chain break at seq ${r.seq}: prev_hash mismatch`,
      };
    }
    const payload = buildPayloadFromColumns(r);
    const expectedHash = computeChainHash(expectedPrev, payload);
    if (r.row_hash !== expectedHash || r.payload_json !== canonicalJson(payload)) {
      return {
        ok: false,
        head: null,
        reason: `Backup row tamper at seq ${r.seq}: SHA-256 mismatch`,
      };
    }
    expectedPrev = r.row_hash;
  }
  const last = sorted[sorted.length - 1];
  return {
    ok: true,
    head: { seq: Number(last.seq), rowHash: last.row_hash, count: sorted.length },
    reason: null,
  };
}

class PersistenceStore {
  constructor(options = {}) {
    this.prisma = null;
    this.ownsPrisma = false;
    this.dbPath = null;
    this.datasourceUrl = null;
    this.ready = false;
    this._auditWriteQueue = Promise.resolve();
    this.explicitAnchorDir = options.anchorDir ? path.resolve(options.anchorDir) : null;
    this.anchorStore = new AuditAnchorStore({
      anchorDir: this.explicitAnchorDir || undefined,
      safeStorage: options.safeStorage,
    });
  }

  setSafeStorage(ss) {
    this.anchorStore.setSafeStorage(ss);
  }

  setAnchorDir(dir) {
    if (typeof dir === 'string' && dir.trim()) {
      this.explicitAnchorDir = path.resolve(dir.trim());
      this.anchorStore.setAnchorDir(this.explicitAnchorDir);
    }
  }

  isReady() {
    return Boolean(this.ready && this.prisma);
  }

  async init(targetOrPrisma) {
    if (targetOrPrisma && typeof targetOrPrisma.$executeRawUnsafe === 'function') {
      this.prisma = targetOrPrisma;
      this.ownsPrisma = false;
      this.dbPath = null;
      this.datasourceUrl = process.env.DATABASE_URL || null;
      if (!this.explicitAnchorDir) {
        const derivedDir = resolveDirFromSqliteUrl(this.datasourceUrl);
        if (derivedDir) this.anchorStore.setAnchorDir(derivedDir);
      }
    } else if (typeof targetOrPrisma === 'string' && targetOrPrisma.trim()) {
      const resolved = path.resolve(targetOrPrisma.trim());
      const parent = path.dirname(resolved);
      if (!fs.existsSync(parent)) {
        fs.mkdirSync(parent, { recursive: true });
      }
      const PrismaClient = loadPrismaClientCtor();
      const dbUrl = formatSqliteUrl(resolved);
      this.prisma = new PrismaClient({
        datasources: { db: { url: dbUrl } },
      });
      this.ownsPrisma = true;
      this.dbPath = resolved;
      this.datasourceUrl = dbUrl;
      if (!this.explicitAnchorDir) {
        this.anchorStore.setAnchorDir(parent);
      }
    } else {
      throw new Error('PersistenceStore.init requires a PrismaClient instance or SQLite file path');
    }

    await applySqlitePragmas(this.prisma);
    await this._runMigrations();
    this.ready = true;
    await this._bootstrapAuditAnchor();
    return this;
  }

  async _isAnchorInitializedInDb() {
    const val = await this.getSetting('audit_anchor_initialized', null);
    return val === '1' || val === 1 || val === true;
  }

  async _bootstrapAuditAnchor() {
    const isInitialized = await this._isAnchorInitializedInDb();
    const anchorRead = this.anchorStore.readAnchor();

    if (anchorRead.exists && anchorRead.readable && anchorRead.migratedFromFallback && !isInitialized) {
      await this.setSetting('audit_anchor_initialized', '1').catch(() => {});
      return;
    }

    // Upgrade bootstrap (Case A): first run on fresh DB or existing valid v1.0.0 DB without anchor sidecar
    if (!isInitialized && !anchorRead.exists) {
      const [remoteRes, policyRes] = await Promise.all([
        this._verifySingleChainTable('remote_support_audit', buildRemoteSupportPayloadFromRow),
        this._verifySingleChainTable('policy_audit', buildPolicyPayloadFromRow),
      ]);

      // Refuse to bless an already-tampered database with a trusted anchor
      if (!remoteRes.valid || !policyRes.valid) {
        return;
      }

      const initialAnchor = normalizeAnchorPayload({
        chains: {
          policy_audit: policyRes.head,
          remote_support_audit: remoteRes.head,
        },
      });
      const writeRes = this.anchorStore.writeAnchor(initialAnchor);
      if (writeRes.ok) {
        await this.setSetting('audit_anchor_initialized', '1').catch(() => {});
      }
    }
    // Case B (isInitialized && !anchorRead.exists): sidecar deleted -> intentionally do NOT recreate
  }

  async _updateAnchorAfterInsert(tableName) {
    const p = this._requireClient();
    const [headRows, countRows, initRows] = await Promise.all([
      p.$queryRawUnsafe(`SELECT seq, row_hash FROM ${tableName} ORDER BY seq DESC LIMIT 1`),
      p.$queryRawUnsafe(`SELECT COUNT(*) AS cnt FROM ${tableName}`),
      p.$queryRawUnsafe(`SELECT value_json FROM settings WHERE key = 'audit_anchor_initialized'`),
    ]);

    const headRow = headRows && headRows[0];
    const head = {
      seq: headRow ? Number(headRow.seq) : 0,
      rowHash: headRow ? headRow.row_hash : 'GENESIS',
      count: Number(countRows?.[0]?.cnt || 0),
    };

    let isInit = false;
    if (initRows && initRows[0] && initRows[0].value_json !== undefined) {
      try {
        const parsed = JSON.parse(initRows[0].value_json);
        isInit = parsed === '1' || parsed === 1 || parsed === true;
      } catch (_) {}
    }

    const curAnchor = this.anchorStore.readAnchor();
    if (curAnchor.exists && !curAnchor.readable) {
      return; // Never overwrite unreadable encrypted sidecar
    }
    if (!curAnchor.exists && isInit) {
      return; // Never silently recreate a deleted anchor sidecar
    }

    const res = this.anchorStore.updateChainHead(tableName, head);
    if (res.ok && !isInit) {
      await p.$executeRawUnsafe(
        `INSERT INTO settings (key, value_json, updated_at)
         VALUES ('audit_anchor_initialized', '"1"', ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
        new Date().toISOString()
      );
    }
  }

  async getSqlitePragmaStatus() {
    if (!this.prisma) {
      return {
        journalMode: null,
        busyTimeout: null,
        synchronous: null,
        connectionLimit: 1,
        datasourceUrl: this.datasourceUrl,
      };
    }
    const status = await getSqlitePragmaStatusFromClient(this.prisma);
    return {
      ...status,
      datasourceUrl: this.datasourceUrl,
    };
  }

  async executeSerializedVacuum({ vacuumExecutor = null } = {}) {
    if (!this.isReady()) return { ok: false, error: 'Database not initialized' };
    return this._enqueueAuditWrite(async () => {
      if (!this.prisma) return { ok: false, error: 'Database closed' };
      try {
        if (typeof vacuumExecutor === 'function') {
          await vacuumExecutor(this.prisma);
        } else {
          await this.prisma.$executeRawUnsafe(`VACUUM`);
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: String(err && err.message ? err.message : err) };
      }
    });
  }

  async close() {
    this.ready = false;
    await this._auditWriteQueue.catch(() => { });
    if (this.prisma && this.ownsPrisma) {
      try {
        await this.prisma.$disconnect();
      } catch (_) { }
    }
    this.prisma = null;
    this.ownsPrisma = false;
  }

  _requireClient() {
    if (!this.prisma) {
      throw new Error('PersistenceStore not initialized');
    }
    return this.prisma;
  }

  _enqueueAuditWrite(fn) {
    const next = this._auditWriteQueue.then(fn, fn);
    this._auditWriteQueue = next.catch(() => { });
    return next;
  }

  async _runMigrations() {
    const p = this._requireClient();
    await p.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      )`
    );

    const appliedRows = await p.$queryRawUnsafe(`SELECT version FROM schema_migrations`);
    const appliedSet = new Set((appliedRows || []).map((r) => Number(r.version)));

    for (const mig of MIGRATIONS) {
      if (appliedSet.has(mig.version)) continue;
      for (const stmt of mig.statements) {
        const alterMatch = stmt.match(/^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)\s+/i);
        if (alterMatch) {
          const [, tblName, colName] = alterMatch;
          const cols = await p.$queryRawUnsafe(`PRAGMA table_info("${tblName}")`);
          if (Array.isArray(cols) && cols.some((c) => c.name === colName)) {
            continue;
          }
        }
        try {
          await p.$executeRawUnsafe(stmt);
        } catch (err) {
          const msg = String(err && err.message ? err.message : err);
          if (/duplicate column name/i.test(msg)) continue;
          throw err;
        }
      }
      await p.$executeRawUnsafe(
        `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`,
        mig.version,
        mig.name,
        new Date().toISOString()
      );
    }
  }

  // --- Compute Pool ---
  async upsertComputeJob(job) {
    if (!this.isReady() || !job || !job.id) return;
    const p = this._requireClient();
    const payloadJson = Array.isArray(job.items) ? JSON.stringify(job.items) : null;
    await p.$executeRawUnsafe(
      `INSERT INTO compute_jobs (
        id, workload_type, owner, item_count, timeout_ms, status,
        created_at, started_at, completed_at, duration_ms,
        batch_digest, digest_verified, result_json, error, payload_json, cpu_seconds
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        started_at = excluded.started_at,
        completed_at = excluded.completed_at,
        duration_ms = excluded.duration_ms,
        batch_digest = excluded.batch_digest,
        digest_verified = excluded.digest_verified,
        result_json = excluded.result_json,
        error = excluded.error,
        cpu_seconds = excluded.cpu_seconds`,
      String(job.id),
      String(job.workloadType),
      String(job.owner || 'local-owner'),
      Number(job.itemCount || 0),
      Number(job.timeoutMs || 10000),
      String(job.status || 'QUEUED'),
      String(job.createdAt || new Date().toISOString()),
      job.startedAt ? String(job.startedAt) : null,
      job.completedAt ? String(job.completedAt) : null,
      job.durationMs !== null && job.durationMs !== undefined ? Number(job.durationMs) : null,
      job.batchDigest ? String(job.batchDigest) : null,
      job.digestVerified ? 1 : 0,
      job.result !== undefined && job.result !== null ? JSON.stringify(job.result) : null,
      job.error ? String(job.error) : null,
      payloadJson,
      job.cpuSeconds !== null && job.cpuSeconds !== undefined ? Number(job.cpuSeconds) : null
    );
  }

  async listComputeJobs(limit = 100) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM compute_jobs ORDER BY created_at DESC LIMIT ?`,
      Math.max(1, Math.min(200, Number(limit) || 100))
    );
    return (rows || []).map((r) => {
      let parsedResult = null;
      if (r.result_json) {
        try {
          parsedResult = JSON.parse(r.result_json);
        } catch (_) { }
      }
      let parsedItems = null;
      if (r.payload_json) {
        try {
          parsedItems = JSON.parse(r.payload_json);
        } catch (_) { }
      }
      return {
        id: r.id,
        workloadType: r.workload_type,
        owner: r.owner,
        itemCount: Number(r.item_count),
        timeoutMs: Number(r.timeout_ms),
        status: r.status,
        createdAt: r.created_at,
        startedAt: r.started_at,
        completedAt: r.completed_at,
        durationMs: r.duration_ms !== null && r.duration_ms !== undefined ? Number(r.duration_ms) : null,
        cpuSeconds: r.cpu_seconds !== null && r.cpu_seconds !== undefined ? Number(r.cpu_seconds) : null,
        batchDigest: r.batch_digest,
        digestVerified: Boolean(r.digest_verified),
        result: parsedResult,
        items: parsedItems,
        error: r.error,
      };
    });
  }

  async appendCreditEntry(entry) {
    if (!this.isReady() || !entry || !entry.id) return;
    const p = this._requireClient();
    await p.$executeRawUnsafe(
      `INSERT OR IGNORE INTO credit_ledger (
        id, job_id, owner, workload_type, credits_earned, pool_scope, created_at, cpu_seconds, thread_weight
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      String(entry.id),
      String(entry.jobId),
      String(entry.owner || 'local-owner'),
      String(entry.workloadType),
      Number(entry.creditsEarned || 0),
      String(entry.poolScope || 'PRIVATE'),
      String(entry.timestamp || new Date().toISOString()),
      Number(entry.cpuSeconds || 0),
      Number(entry.threadWeight || 1)
    );
  }

  async listCreditLedger(limit = 100) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM credit_ledger ORDER BY created_at DESC LIMIT ?`,
      Math.max(1, Math.min(200, Number(limit) || 100))
    );
    return (rows || []).map((r) => ({
      id: r.id,
      jobId: r.job_id,
      owner: r.owner,
      workloadType: r.workload_type,
      creditsEarned: Number(r.credits_earned),
      cpuSeconds: Number(r.cpu_seconds || 0),
      threadWeight: Number(r.thread_weight || 1),
      poolScope: r.pool_scope,
      timestamp: r.created_at,
    }));
  }

  async appendComputeRejection(entry) {
    if (!this.isReady() || !entry || !entry.id) return;
    const p = this._requireClient();
    await p.$executeRawUnsafe(
      `INSERT OR IGNORE INTO compute_rejected_log (
        id, workload_type, reason_code, message, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      String(entry.id),
      String(entry.workloadType || 'UNKNOWN'),
      String(entry.reasonCode || 'POLICY_REJECTED'),
      String(entry.message || 'Rejected by policy'),
      entry.details ? JSON.stringify(entry.details) : null,
      String(entry.timestamp || new Date().toISOString())
    );
  }

  async listComputeRejections(limit = 50) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM compute_rejected_log ORDER BY created_at DESC LIMIT ?`,
      Math.max(1, Math.min(100, Number(limit) || 50))
    );
    return (rows || []).map((r) => {
      let details = null;
      if (r.details_json) {
        try { details = JSON.parse(r.details_json); } catch (_) { }
      }
      return {
        id: r.id,
        workloadType: r.workload_type,
        reasonCode: r.reason_code,
        message: r.message,
        details,
        timestamp: r.created_at,
      };
    });
  }

  async getCreditsTotal() {
    if (!this.isReady()) return 0;
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(`SELECT COALESCE(SUM(credits_earned), 0) AS total FROM credit_ledger`);
    return Number(rows?.[0]?.total || 0);
  }

  // --- Remote Support Sessions & Tamper-Evident Audit ---
  async upsertRemoteSupportSession(session) {
    if (!this.isReady() || !session || !session.sessionId) return;
    const snapshot = {
      sessionId: String(session.sessionId),
      code: session.code ? String(session.code) : null,
      numericId: session.numericId ? String(session.numericId) : null,
      operatorName: String(session.operatorName || 'Helper'),
      targetName: session.targetName ? String(session.targetName) : null,
      state: String(session.state || 'AWAITING_APPROVAL'),
      viewOnly: session.viewOnly === false ? 0 : 1,
      remoteControlAllowed: session.remoteControlAllowed ? 1 : 0,
      controlEpoch: Number.isInteger(Number(session.controlEpoch)) ? Math.max(0, Number(session.controlEpoch)) : 0,
      requestedScopesJson: session.requestedScopes ? JSON.stringify(session.requestedScopes) : null,
      grantedScopesJson: session.grantedScopes ? JSON.stringify(session.grantedScopes) : null,
      createdAt: String(session.createdAt || new Date().toISOString()),
      expiresAt: String(session.expiresAt || new Date().toISOString()),
      approvedAt: session.approvedAt ? String(session.approvedAt) : null,
      endedAt: session.endedAt ? String(session.endedAt) : null,
      endReason: session.endReason ? String(session.endReason) : null,
      transport: session.transport === 'relay' ? 'relay' : 'lan',
      sasVerified: session.sasVerified ? 1 : 0,
      icePath: session.icePath ? String(session.icePath).slice(0, 64) : null,
      peerPub: session.peerPub ? String(session.peerPub).slice(0, 256) : null,
    };
    return this._enqueueAuditWrite(async () => {
      if (!this.prisma) return;
      const p = this._requireClient();
      await p.$executeRawUnsafe(
        `INSERT INTO remote_support_sessions (
          session_id, code, numeric_id, operator_name, target_name, state,
          view_only, remote_control_allowed, control_epoch, requested_scopes_json, granted_scopes_json,
          created_at, expires_at, approved_at, ended_at, end_reason,
          transport, sas_verified, ice_path, peer_pub
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          target_name = excluded.target_name,
          state = excluded.state,
          view_only = excluded.view_only,
          remote_control_allowed = excluded.remote_control_allowed,
          control_epoch = excluded.control_epoch,
          granted_scopes_json = excluded.granted_scopes_json,
          approved_at = excluded.approved_at,
          ended_at = excluded.ended_at,
          end_reason = excluded.end_reason,
          transport = excluded.transport,
          sas_verified = excluded.sas_verified,
          ice_path = excluded.ice_path,
          peer_pub = excluded.peer_pub`,
        snapshot.sessionId,
        snapshot.code,
        snapshot.numericId,
        snapshot.operatorName,
        snapshot.targetName,
        snapshot.state,
        snapshot.viewOnly,
        snapshot.remoteControlAllowed,
        snapshot.controlEpoch,
        snapshot.requestedScopesJson,
        snapshot.grantedScopesJson,
        snapshot.createdAt,
        snapshot.expiresAt,
        snapshot.approvedAt,
        snapshot.endedAt,
        snapshot.endReason,
        snapshot.transport,
        snapshot.sasVerified,
        snapshot.icePath,
        snapshot.peerPub
      );
    });
  }

  async listRemoteSupportSessions(limit = 50) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM remote_support_sessions ORDER BY created_at DESC LIMIT ?`,
      Math.max(1, Math.min(200, Number(limit) || 50))
    );
    return (rows || []).map((r) => ({
      sessionId: r.session_id,
      code: r.code,
      numericId: r.numeric_id,
      operatorName: r.operator_name,
      targetName: r.target_name,
      state: r.state,
      viewOnly: Boolean(r.view_only),
      remoteControlAllowed: Boolean(r.remote_control_allowed),
      controlEpoch: Number(r.control_epoch || 0),
      requestedScopes: r.requested_scopes_json ? JSON.parse(r.requested_scopes_json) : null,
      grantedScopes: r.granted_scopes_json ? JSON.parse(r.granted_scopes_json) : null,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      approvedAt: r.approved_at,
      endedAt: r.ended_at,
      endReason: r.end_reason,
      transport: r.transport || 'lan',
      sasVerified: Boolean(r.sas_verified),
      icePath: r.ice_path ?? null,
      peerPub: r.peer_pub ?? null,
    }));
  }

  async appendRemoteSupportAudit(entry) {
    if (!this.isReady() || !entry) return null;
    return this._enqueueAuditWrite(async () => {
      const p = this._requireClient();
      const prevRows = await p.$queryRawUnsafe(
        `SELECT row_hash FROM remote_support_audit ORDER BY seq DESC LIMIT 1`
      );
      const prevHash = prevRows?.[0]?.row_hash || 'GENESIS';

      const id = String(entry.id || crypto.randomUUID());
      const timestamp = String(entry.timestamp || new Date().toISOString());
      const payload = {
        id,
        event: String(entry.event || 'EVENT'),
        sessionId: String(entry.sessionId || ''),
        operatorName: String(entry.operatorName || ''),
        targetName: entry.targetName ? String(entry.targetName) : null,
        state: String(entry.state || ''),
        viewOnly: entry.viewOnly === false ? false : true,
        remoteControlAllowed: Boolean(entry.remoteControlAllowed),
        reason: entry.reason ? String(entry.reason) : null,
        timestamp,
      };

      const payloadJson = canonicalJson(payload);
      const rowHash = computeChainHash(prevHash, payload);

      await p.$executeRawUnsafe(
        `INSERT INTO remote_support_audit (
          id, event, session_id, operator_name, target_name, state,
          view_only, remote_control_allowed, reason, timestamp,
          payload_json, prev_hash, row_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        payload.id,
        payload.event,
        payload.sessionId,
        payload.operatorName,
        payload.targetName,
        payload.state,
        payload.viewOnly ? 1 : 0,
        payload.remoteControlAllowed ? 1 : 0,
        payload.reason,
        payload.timestamp,
        payloadJson,
        prevHash,
        rowHash
      );

      await this._updateAnchorAfterInsert('remote_support_audit');
      return { ...payload, prevHash, rowHash };
    });
  }

  async listRemoteSupportAudit(limit = 100) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM remote_support_audit ORDER BY seq DESC LIMIT ?`,
      Math.max(1, Math.min(200, Number(limit) || 100))
    );
    return (rows || []).map((r) => ({
      seq: Number(r.seq),
      id: r.id,
      event: r.event,
      sessionId: r.session_id,
      operatorName: r.operator_name,
      targetName: r.target_name,
      state: r.state,
      viewOnly: Boolean(r.view_only),
      remoteControlAllowed: Boolean(r.remote_control_allowed),
      scamWarningAcknowledged: typeof r.reason === 'string' && r.reason.includes('scamWarningAcknowledged=true'),
      reason: r.reason,
      timestamp: r.timestamp,
      prevHash: r.prev_hash,
      rowHash: r.row_hash,
    }));
  }

  async getRemoteSupportAuditHead() {
    if (!this.isReady()) {
      return { headSeq: 0, headHash: 'GENESIS', eventCount: 0 };
    }
    return this._enqueueAuditWrite(async () => {
      const p = this._requireClient();
      const [headRows, countRows] = await Promise.all([
        p.$queryRawUnsafe(`SELECT seq, row_hash FROM remote_support_audit ORDER BY seq DESC LIMIT 1`),
        p.$queryRawUnsafe(`SELECT COUNT(*) AS cnt FROM remote_support_audit`),
      ]);
      const headRow = headRows && headRows[0];
      return {
        headSeq: headRow ? Number(headRow.seq) : 0,
        headHash: headRow ? String(headRow.row_hash) : 'GENESIS',
        eventCount: Number(countRows?.[0]?.cnt || 0),
      };
    });
  }

  // --- Tamper-Evident Policy Audit ---
  async appendPolicyAudit({ id, itemId, status, actionLabel, actor = 'local-owner', details = {}, timestamp }) {
    if (!this.isReady()) return null;
    return this._enqueueAuditWrite(async () => {
      const p = this._requireClient();
      const prevRows = await p.$queryRawUnsafe(
        `SELECT row_hash FROM policy_audit ORDER BY seq DESC LIMIT 1`
      );
      const prevHash = prevRows?.[0]?.row_hash || 'GENESIS';

      const cleanId = String(id || `pol-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
      const cleanTs = String(timestamp || new Date().toISOString());
      const cleanDetails = details && typeof details === 'object' ? details : {};
      const payload = {
        id: cleanId,
        itemId: String(itemId || 'system'),
        status: String(status || 'ACKNOWLEDGED'),
        actionLabel: String(actionLabel || 'Policy Action'),
        actor: String(actor || 'local-owner'),
        details: cleanDetails,
        timestamp: cleanTs,
      };
      const payloadJson = canonicalJson(payload);
      const detailsJson = canonicalJson(cleanDetails);
      const rowHash = computeChainHash(prevHash, payload);

      await p.$executeRawUnsafe(
        `INSERT INTO policy_audit (
          id, item_id, status, action_label, actor, details_json,
          timestamp, payload_json, prev_hash, row_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        payload.id,
        payload.itemId,
        payload.status,
        payload.actionLabel,
        payload.actor,
        detailsJson,
        payload.timestamp,
        payloadJson,
        prevHash,
        rowHash
      );

      await this._updateAnchorAfterInsert('policy_audit');
      return { ...payload, prevHash, rowHash };
    });
  }

  async listPolicyAuditMapAndHistory(limit = 100) {
    if (!this.isReady()) return { latestByItem: {}, history: [] };
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM policy_audit ORDER BY seq DESC LIMIT ?`,
      Math.max(1, Math.min(300, Number(limit) || 100))
    );

    const latestByItem = {};
    const history = (rows || []).map((r) => {
      let parsedDetails = {};
      try {
        parsedDetails = r.details_json ? JSON.parse(r.details_json) : {};
      } catch (_) { }
      const entry = {
        seq: Number(r.seq),
        id: r.id,
        itemId: r.item_id,
        status: r.status,
        actionLabel: r.action_label,
        actor: r.actor,
        details: parsedDetails,
        timestamp: r.timestamp,
        prevHash: r.prev_hash,
        rowHash: r.row_hash,
      };
      if (!latestByItem[r.item_id]) {
        latestByItem[r.item_id] = {
          status: r.status,
          actionLabel: r.action_label,
          timestamp: r.timestamp,
        };
      }
      return entry;
    });

    return { latestByItem, history };
  }

  async _verifySingleChainTable(tableName, buildPayloadFromColumns) {
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(`SELECT * FROM ${tableName} ORDER BY seq ASC`);
    if (!rows || rows.length === 0) {
      return {
        count: 0,
        valid: true,
        brokenSeq: null,
        brokenRowId: null,
        reason: null,
        head: { seq: 0, rowHash: 'GENESIS', count: 0 },
        seqToHash: new Map(),
      };
    }

    const seqToHash = new Map();
    let expectedPrev = 'GENESIS';
    for (const r of rows) {
      if (r.prev_hash !== expectedPrev) {
        return {
          count: rows.length,
          valid: false,
          brokenSeq: Number(r.seq),
          brokenRowId: r.id,
          reason: `Chain break at seq ${r.seq}: prev_hash mismatch`,
          head: {
            seq: Number(rows[rows.length - 1].seq),
            rowHash: rows[rows.length - 1].row_hash,
            count: rows.length,
          },
          seqToHash,
        };
      }
      const reconstructedPayload = buildPayloadFromColumns(r);
      const expectedHash = computeChainHash(expectedPrev, reconstructedPayload);
      if (r.row_hash !== expectedHash || r.payload_json !== canonicalJson(reconstructedPayload)) {
        return {
          count: rows.length,
          valid: false,
          brokenSeq: Number(r.seq),
          brokenRowId: r.id,
          reason: `Row tamper detected at seq ${r.seq} (id ${r.id}): SHA-256 mismatch`,
          head: {
            seq: Number(rows[rows.length - 1].seq),
            rowHash: rows[rows.length - 1].row_hash,
            count: rows.length,
          },
          seqToHash,
        };
      }
      seqToHash.set(Number(r.seq), r.row_hash);
      expectedPrev = r.row_hash;
    }

    const last = rows[rows.length - 1];
    return {
      count: rows.length,
      valid: true,
      brokenSeq: null,
      brokenRowId: null,
      reason: null,
      head: {
        seq: Number(last.seq),
        rowHash: last.row_hash,
        count: rows.length,
      },
      seqToHash,
    };
  }

  _evaluateChainAnchor({ chainKey, chainRes, anchorRead }) {
    const dbHeadSeq = chainRes.head.seq;
    const dbHeadHash = chainRes.head.rowHash;
    const dbCount = chainRes.head.count;

    if (!anchorRead.exists) {
      return {
        anchorOk: false,
        anchorStatus: 'ANCHOR_FILE_MISSING',
        anchorMessage: 'Anchor file missing: trusted audit head sidecar was deleted or never initialized.',
        anchoredSeq: null,
        anchoredHash: null,
        anchoredCount: null,
        dbHeadSeq,
        dbHeadHash,
      };
    }

    if (!anchorRead.readable || !anchorRead.anchor) {
      return {
        anchorOk: false,
        anchorStatus: 'ANCHOR_UNREADABLE',
        anchorMessage:
          anchorRead.reason === 'ANCHOR_UNREADABLE_SAFESTORAGE_UNAVAILABLE'
            ? 'Encrypted anchor unreadable: OS safeStorage keychain cannot decrypt audit_anchor.enc.'
            : `Anchor unreadable (${anchorRead.reason || 'decrypt failed'})`,
        anchoredSeq: null,
        anchoredHash: null,
        anchoredCount: null,
        dbHeadSeq,
        dbHeadHash,
      };
    }

    const anchored = anchorRead.anchor.chains[chainKey] || { seq: 0, rowHash: 'GENESIS', count: 0 };

    if (dbHeadSeq === anchored.seq && dbHeadHash === anchored.rowHash && dbCount === anchored.count) {
      return {
        anchorOk: true,
        anchorStatus: 'MATCHES_ANCHOR',
        anchorMessage:
          anchored.seq === 0
            ? 'Matches anchor (GENESIS / 0 rows)'
            : `Matches anchor (seq ${anchored.seq}, ${anchored.count} row${anchored.count === 1 ? '' : 's'})`,
        anchoredSeq: anchored.seq,
        anchoredHash: anchored.rowHash,
        anchoredCount: anchored.count,
        dbHeadSeq,
        dbHeadHash,
      };
    }

    if (dbHeadSeq < anchored.seq || dbCount < anchored.count) {
      return {
        anchorOk: false,
        anchorStatus: 'TAIL_TRUNCATED_SINCE_ANCHOR',
        anchorMessage: `Tail missing since anchor: anchored at seq ${anchored.seq} (${anchored.count} rows), database ends at seq ${dbHeadSeq} (${dbCount} rows).`,
        anchoredSeq: anchored.seq,
        anchoredHash: anchored.rowHash,
        anchoredCount: anchored.count,
        dbHeadSeq,
        dbHeadHash,
      };
    }

    if (dbHeadSeq === anchored.seq) {
      return {
        anchorOk: false,
        anchorStatus: 'ANCHOR_MISMATCH_REWRITTEN',
        anchorMessage: `Chain diverged from anchor at seq ${anchored.seq}: head digest does not match anchored value.`,
        anchoredSeq: anchored.seq,
        anchoredHash: anchored.rowHash,
        anchoredCount: anchored.count,
        dbHeadSeq,
        dbHeadHash,
      };
    }

    // dbHeadSeq > anchored.seq
    if (anchored.seq > 0) {
      const ancestorHash = chainRes.seqToHash.get(anchored.seq);
      if (!ancestorHash || ancestorHash !== anchored.rowHash) {
        return {
          anchorOk: false,
          anchorStatus: 'ANCHOR_MISMATCH_REWRITTEN',
          anchorMessage: `Chain diverged from anchor: database history at anchored seq ${anchored.seq} was rewritten or forged.`,
          anchoredSeq: anchored.seq,
          anchoredHash: anchored.rowHash,
          anchoredCount: anchored.count,
          dbHeadSeq,
          dbHeadHash,
        };
      }
    }

    return {
      anchorOk: false,
      anchorStatus: 'ANCHOR_BEHIND_VALID_ANCESTOR',
      anchorMessage: `Anchor behind database: anchor matches valid ancestor at seq ${anchored.seq}, but database continued to seq ${dbHeadSeq}.`,
      anchoredSeq: anchored.seq,
      anchoredHash: anchored.rowHash,
      anchoredCount: anchored.count,
      dbHeadSeq,
      dbHeadHash,
    };
  }

  async verifyAuditIntegrity() {
    if (!this.isReady()) {
      return {
        ok: false,
        valid: false,
        checkedAt: new Date().toISOString(),
        anchorProtection: this.anchorStore.getProtectionInfo(),
        anchorStatus: 'ANCHOR_FILE_MISSING',
        anchorSummary: 'Database not initialized.',
        remoteSupportAudit: {
          count: 0,
          valid: false,
          chainOk: false,
          anchorOk: false,
          anchorStatus: 'ANCHOR_FILE_MISSING',
          anchorMessage: 'DB not initialized',
          brokenSeq: null,
          brokenRowId: null,
          reason: 'DB not initialized',
        },
        policyAudit: {
          count: 0,
          valid: false,
          chainOk: false,
          anchorOk: false,
          anchorStatus: 'ANCHOR_FILE_MISSING',
          anchorMessage: 'DB not initialized',
          brokenSeq: null,
          brokenRowId: null,
          reason: 'DB not initialized',
        },
      };
    }

    const [remoteChain, policyChain] = await Promise.all([
      this._verifySingleChainTable('remote_support_audit', buildRemoteSupportPayloadFromRow),
      this._verifySingleChainTable('policy_audit', buildPolicyPayloadFromRow),
    ]);

    const anchorRead = this.anchorStore.readAnchor();
    const remoteEval = this._evaluateChainAnchor({
      chainKey: 'remote_support_audit',
      chainRes: remoteChain,
      anchorRead,
    });
    const policyEval = this._evaluateChainAnchor({
      chainKey: 'policy_audit',
      chainRes: policyChain,
      anchorRead,
    });

    const remoteSupportAudit = {
      count: remoteChain.count,
      chainOk: remoteChain.valid,
      anchorOk: remoteEval.anchorOk,
      valid: Boolean(remoteChain.valid && remoteEval.anchorOk),
      ok: Boolean(remoteChain.valid && remoteEval.anchorOk),
      brokenSeq: remoteChain.brokenSeq,
      brokenRowId: remoteChain.brokenRowId,
      reason: remoteChain.valid ? (remoteEval.anchorOk ? null : remoteEval.anchorMessage) : remoteChain.reason,
      anchorStatus: remoteEval.anchorStatus,
      anchorMessage: remoteEval.anchorMessage,
      anchoredSeq: remoteEval.anchoredSeq,
      anchoredHash: remoteEval.anchoredHash,
      anchoredCount: remoteEval.anchoredCount,
      dbHeadSeq: remoteEval.dbHeadSeq,
      dbHeadHash: remoteEval.dbHeadHash,
    };

    const policyAudit = {
      count: policyChain.count,
      chainOk: policyChain.valid,
      anchorOk: policyEval.anchorOk,
      valid: Boolean(policyChain.valid && policyEval.anchorOk),
      ok: Boolean(policyChain.valid && policyEval.anchorOk),
      brokenSeq: policyChain.brokenSeq,
      brokenRowId: policyChain.brokenRowId,
      reason: policyChain.valid ? (policyEval.anchorOk ? null : policyEval.anchorMessage) : policyChain.reason,
      anchorStatus: policyEval.anchorStatus,
      anchorMessage: policyEval.anchorMessage,
      anchoredSeq: policyEval.anchoredSeq,
      anchoredHash: policyEval.anchoredHash,
      anchoredCount: policyEval.anchoredCount,
      dbHeadSeq: policyEval.dbHeadSeq,
      dbHeadHash: policyEval.dbHeadHash,
    };

    const statusPriority = [
      'ANCHOR_UNREADABLE',
      'ANCHOR_FILE_MISSING',
      'ANCHOR_MISMATCH_REWRITTEN',
      'TAIL_TRUNCATED_SINCE_ANCHOR',
      'ANCHOR_BEHIND_VALID_ANCESTOR',
      'MATCHES_ANCHOR',
    ];
    let aggregateAnchorStatus = 'MATCHES_ANCHOR';
    for (const candidate of statusPriority) {
      if (policyAudit.anchorStatus === candidate || remoteSupportAudit.anchorStatus === candidate) {
        aggregateAnchorStatus = candidate;
        break;
      }
    }

    const overallValid = Boolean(remoteSupportAudit.valid && policyAudit.valid);
    let anchorSummary = 'Both audit chains match their encrypted head anchors.';
    if (!overallValid) {
      const issues = [];
      if (!policyAudit.valid) issues.push(`Policy Audit: ${policyAudit.reason}`);
      if (!remoteSupportAudit.valid) issues.push(`Remote Support Audit: ${remoteSupportAudit.reason}`);
      anchorSummary = issues.join(' | ');
    }

    return {
      ok: overallValid,
      valid: overallValid,
      checkedAt: new Date().toISOString(),
      anchorProtection: anchorRead.protection || this.anchorStore.getProtectionInfo(),
      anchorStatus: aggregateAnchorStatus,
      anchorSummary,
      remoteSupportAudit,
      policyAudit,
    };
  }

  // --- Incidents, Notes, Stages ---
  async upsertIncident(inc) {
    if (!this.isReady() || !inc || !inc.id) return;
    const p = this._requireClient();
    const now = new Date().toISOString();
    await p.$executeRawUnsafe(
      `INSERT INTO incidents (
        id, title, severity, status, stage, vector, target_host, description, source_kind, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        severity = excluded.severity,
        status = excluded.status,
        stage = excluded.stage,
        vector = excluded.vector,
        target_host = excluded.target_host,
        description = excluded.description,
        updated_at = excluded.updated_at`,
      String(inc.id),
      String(inc.title || inc.threatName || 'Incident'),
      String(inc.severity || 'MEDIUM'),
      String(inc.status || 'INVESTIGATING'),
      String(inc.stage || 'NEW'),
      inc.vector ? String(inc.vector) : null,
      inc.targetHost ? String(inc.targetHost) : null,
      inc.description ? String(inc.description) : null,
      String(inc.sourceKind || 'incident'),
      String(inc.createdAt || now),
      now
    );
  }

  async listIncidents() {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(`SELECT * FROM incidents ORDER BY created_at DESC LIMIT 200`);
    return (rows || []).map((r) => ({
      id: r.id,
      title: r.title,
      threatName: r.title,
      severity: r.severity,
      status: r.status,
      stage: r.stage,
      vector: r.vector,
      targetHost: r.target_host,
      description: r.description,
      sourceKind: r.source_kind,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async getIncidentStagesMap() {
    if (!this.isReady()) return {};
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT incident_id, to_stage FROM incident_stage_history ORDER BY changed_at ASC`
    );
    const map = {};
    for (const r of rows || []) {
      map[r.incident_id] = r.to_stage;
    }
    return map;
  }

  async listIncidentStageHistory(limit = 100) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM incident_stage_history ORDER BY changed_at DESC LIMIT ?`,
      Math.max(1, Math.min(200, Number(limit) || 100))
    );
    return (rows || []).map((r) => ({
      id: r.id,
      incidentId: r.incident_id,
      fromStage: r.from_stage,
      toStage: r.to_stage,
      actor: r.actor,
      changedAt: r.changed_at,
    }));
  }

  async setIncidentStage({ incidentId, fromStage = null, toStage, actor = 'local-owner' }) {
    if (!this.isReady() || !incidentId || !toStage) return null;
    const p = this._requireClient();
    const id = `stg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const changedAt = new Date().toISOString();

    await p.$executeRawUnsafe(
      `INSERT INTO incident_stage_history (id, incident_id, from_stage, to_stage, actor, changed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      String(incidentId),
      fromStage ? String(fromStage) : null,
      String(toStage),
      String(actor),
      changedAt
    );

    // Also update CS2 incidents row if it exists
    await p.$executeRawUnsafe(
      `UPDATE incidents SET stage = ?, updated_at = ? WHERE id = ? OR ('inc-' || id) = ?`,
      String(toStage),
      changedAt,
      String(incidentId),
      String(incidentId)
    );

    const policyStatus =
      toStage === 'CONTAINED'
        ? 'QUARANTINE_QUEUED'
        : toStage === 'RESOLVED'
          ? 'IGNORED'
          : 'ACKNOWLEDGED';

    await this.appendPolicyAudit({
      itemId: String(incidentId),
      status: policyStatus,
      actionLabel: `Moved incident stage to ${toStage}`,
      actor,
      details: { fromStage, toStage },
    });

    return { ok: true, id, incidentId, toStage, changedAt };
  }

  async getIncidentNotesMap() {
    if (!this.isReady()) return {};
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM incident_notes ORDER BY created_at ASC`
    );
    const map = {};
    for (const r of rows || []) {
      if (!map[r.incident_id]) map[r.incident_id] = [];
      map[r.incident_id].push(r.note_text);
    }
    return map;
  }

  async addIncidentNote({ incidentId, noteText, author = 'local-owner', id = null, createdAt = null }) {
    if (!this.isReady() || !incidentId || !noteText) return null;
    const p = this._requireClient();
    const cleanId = String(id || `note-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
    const cleanTs = String(createdAt || new Date().toISOString());
    await p.$executeRawUnsafe(
      `INSERT OR IGNORE INTO incident_notes (id, incident_id, note_text, author, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      cleanId,
      String(incidentId),
      String(noteText),
      String(author),
      cleanTs
    );
    return { ok: true, id: cleanId, incidentId, noteText, createdAt: cleanTs };
  }

  // --- Device Tags ---
  async setDeviceTag({ deviceId, tag }) {
    if (!this.isReady() || !deviceId) return null;
    const p = this._requireClient();
    const updatedAt = new Date().toISOString();
    const cleanTag = String(tag || 'Endpoint').trim().slice(0, 48);
    await p.$executeRawUnsafe(
      `INSERT INTO device_tags (device_id, tag, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         tag = excluded.tag,
         updated_at = excluded.updated_at`,
      String(deviceId),
      cleanTag,
      updatedAt
    );
    return { ok: true, deviceId, tag: cleanTag, updatedAt };
  }

  async getDeviceTagsMap() {
    if (!this.isReady()) return {};
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(`SELECT device_id, tag FROM device_tags`);
    const map = {};
    for (const r of rows || []) {
      map[r.device_id] = r.tag;
    }
    return map;
  }

  // --- Graph Views ---
  async saveGraphView({ name, preset }) {
    if (!this.isReady() || !name || !preset) return null;
    const p = this._requireClient();
    const updatedAt = new Date().toISOString();
    await p.$executeRawUnsafe(
      `INSERT INTO graph_views (name, preset_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         preset_json = excluded.preset_json,
         updated_at = excluded.updated_at`,
      String(name),
      JSON.stringify(preset),
      updatedAt
    );
    return { ok: true, name, updatedAt };
  }

  async listGraphViewsMap() {
    if (!this.isReady()) return {};
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(`SELECT * FROM graph_views ORDER BY updated_at DESC`);
    const map = {};
    for (const r of rows || []) {
      try {
        map[r.name] = JSON.parse(r.preset_json);
      } catch (_) { }
    }
    return map;
  }

  // --- Settings ---
  async setSetting(key, value) {
    if (!this.isReady() || !key) return null;
    const p = this._requireClient();
    const updatedAt = new Date().toISOString();
    await p.$executeRawUnsafe(
      `INSERT INTO settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`,
      String(key),
      JSON.stringify(value),
      updatedAt
    );
    return { ok: true, key, updatedAt };
  }

  async getSetting(key, fallback = null) {
    if (!this.isReady() || !key) return fallback;
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(`SELECT value_json FROM settings WHERE key = ?`, String(key));
    if (!rows || !rows[0]) return fallback;
    try {
      return JSON.parse(rows[0].value_json);
    } catch (_) {
      return fallback;
    }
  }

  async getAllSettingsMap() {
    if (!this.isReady()) return {};
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(`SELECT key, value_json FROM settings`);
    const map = {};
    for (const r of rows || []) {
      try {
        map[r.key] = JSON.parse(r.value_json);
      } catch (_) { }
    }
    return map;
  }

  // --- One-time localStorage Migration ---
  async migrateLocalStoragePayload(payload = {}) {
    if (!this.isReady()) return { ok: false, error: 'Persistence store unavailable' };
    const counts = {
      stages: 0,
      notes: 0,
      tags: 0,
      graphViews: 0,
      policyActions: 0,
    };

    if (payload.incidentStages && typeof payload.incidentStages === 'object') {
      for (const [incId, stage] of Object.entries(payload.incidentStages)) {
        if (typeof stage === 'string' && stage) {
          await this.setIncidentStage({
            incidentId: incId,
            toStage: stage,
            actor: 'localStorage-migration',
          });
          counts.stages += 1;
        }
      }
    }

    if (payload.incidentNotes && typeof payload.incidentNotes === 'object') {
      for (const [incId, notesArr] of Object.entries(payload.incidentNotes)) {
        if (Array.isArray(notesArr)) {
          for (let i = 0; i < notesArr.length; i += 1) {
            const noteText = notesArr[i];
            if (typeof noteText === 'string' && noteText.trim()) {
              await this.addIncidentNote({
                id: `mig-note-${incId}-${i}`,
                incidentId: incId,
                noteText,
                author: 'localStorage-migration',
              });
              counts.notes += 1;
            }
          }
        }
      }
    }

    if (payload.deviceTags && typeof payload.deviceTags === 'object') {
      for (const [deviceId, tag] of Object.entries(payload.deviceTags)) {
        if (typeof tag === 'string' && tag.trim()) {
          await this.setDeviceTag({ deviceId, tag });
          counts.tags += 1;
        }
      }
    }

    if (payload.graphViews && typeof payload.graphViews === 'object') {
      for (const [name, preset] of Object.entries(payload.graphViews)) {
        if (preset && typeof preset === 'object') {
          await this.saveGraphView({ name, preset });
          counts.graphViews += 1;
        }
      }
    }

    if (payload.policyAudit && typeof payload.policyAudit === 'object') {
      for (const [itemId, entry] of Object.entries(payload.policyAudit)) {
        if (entry && typeof entry === 'object' && entry.status) {
          await this.appendPolicyAudit({
            itemId,
            status: String(entry.status),
            actionLabel: String(entry.actionLabel || 'Migrated policy decision'),
            actor: 'localStorage-migration',
            timestamp: entry.timestamp || new Date().toISOString(),
          });
          counts.policyActions += 1;
        }
      }
    }

    await this.setSetting('localstorage_migrated_at', new Date().toISOString());
    return { ok: true, counts };
  }

  // --- Encrypted .csbackup Export & Restore (v2: AES-256-GCM AAD + scrypt N=131072, v1 legacy N=16384 supported) ---
  async exportEncryptedBackup(passphrase) {
    if (!this.isReady()) return { ok: false, error: 'Database not initialized' };
    if (typeof passphrase !== 'string' || passphrase.length < 6) {
      return { ok: false, error: 'Passphrase must be at least 6 characters long' };
    }

    const p = this._requireClient();
    const exportedAt = new Date().toISOString();
    const anchorRead = this.anchorStore.readAnchor();
    const policyAuditRows = await p.$queryRawUnsafe(`SELECT * FROM policy_audit ORDER BY seq ASC`);
    const remoteSupportAuditRows = await p.$queryRawUnsafe(`SELECT * FROM remote_support_audit ORDER BY seq ASC`);
    const currentAnchor = anchorRead.readable && anchorRead.anchor ? anchorRead.anchor : null;

    const snapshot = {
      schemaVersion: 2,
      exportedAt,
      auditAnchor: currentAnchor,
      tables: {
        compute_jobs: await p.$queryRawUnsafe(`SELECT * FROM compute_jobs`),
        credit_ledger: await p.$queryRawUnsafe(`SELECT * FROM credit_ledger`),
        remote_support_sessions: await p.$queryRawUnsafe(`SELECT * FROM remote_support_sessions`),
        incidents: await p.$queryRawUnsafe(`SELECT * FROM incidents`),
        incident_notes: await p.$queryRawUnsafe(`SELECT * FROM incident_notes`),
        incident_stage_history: await p.$queryRawUnsafe(`SELECT * FROM incident_stage_history`),
        device_tags: await p.$queryRawUnsafe(`SELECT * FROM device_tags`),
        graph_views: await p.$queryRawUnsafe(`SELECT * FROM graph_views`),
        settings: await p.$queryRawUnsafe(`SELECT * FROM settings`),
        policy_audit: policyAuditRows,
        remote_support_audit: remoteSupportAuditRows,
        policy_audit_count: policyAuditRows.length,
      },
    };

    const plaintext = Buffer.from(
      JSON.stringify(snapshot, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)),
      'utf8'
    );
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const header = {
      format: 'cybershield-backup',
      formatVersion: 2,
      cipher: 'aes-256-gcm',
      kdf: {
        algorithm: BACKUP_KDF_V2.algorithm,
        N: BACKUP_KDF_V2.N,
        r: BACKUP_KDF_V2.r,
        p: BACKUP_KDF_V2.p,
        keyLen: BACKUP_KDF_V2.keyLen,
      },
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      exportedAt,
      appVersion: APP_VERSION,
      auditAnchorSummary: currentAnchor
        ? {
            policyAuditSeq: currentAnchor.chains.policy_audit.seq,
            policyAuditCount: currentAnchor.chains.policy_audit.count,
            remoteSupportAuditSeq: currentAnchor.chains.remote_support_audit.seq,
            remoteSupportAuditCount: currentAnchor.chains.remote_support_audit.count,
          }
        : null,
    };

    const key = crypto.scryptSync(passphrase, salt, BACKUP_KDF_V2.keyLen, {
      N: BACKUP_KDF_V2.N,
      r: BACKUP_KDF_V2.r,
      p: BACKUP_KDF_V2.p,
      maxmem: BACKUP_SCRYPT_MAXMEM,
    });

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(canonicalJson(header), 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    const envelope = {
      ...header,
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };

    return {
      ok: true,
      formatVersion: 2,
      kdf: { ...BACKUP_KDF_V2 },
      content: JSON.stringify(envelope, null, 2),
      envelope,
    };
  }

  async restoreEncryptedBackup(rawContent, passphrase) {
    if (!this.isReady()) return { ok: false, error: 'Database not initialized' };
    if (typeof passphrase !== 'string' || !passphrase) {
      return { ok: false, error: 'Passphrase is required to decrypt backup' };
    }

    let envelope;
    try {
      envelope = typeof rawContent === 'string' ? JSON.parse(rawContent) : rawContent;
    } catch (_) {
      return { ok: false, error: 'Malformed .csbackup file (invalid JSON)' };
    }

    if (!envelope || typeof envelope !== 'object') {
      return { ok: false, error: 'Unsupported or corrupted .csbackup envelope' };
    }

    const isV2 =
      envelope.formatVersion === 2 ||
      envelope.version === 2 ||
      (envelope.header && envelope.header.formatVersion === 2);
    const isV1Legacy =
      !isV2 &&
      envelope.format === 'cybershield-backup' &&
      (envelope.version === 1 || envelope.version === undefined) &&
      typeof envelope.saltHex === 'string' &&
      typeof envelope.ivHex === 'string' &&
      typeof envelope.tagHex === 'string' &&
      typeof envelope.ciphertextBase64 === 'string';

    let snapshot;
    let detectedFormatVersion;
    let detectedKdf;

    if (isV2) {
      const hdrSource = envelope.header && typeof envelope.header === 'object' ? envelope.header : envelope;
      if (hdrSource.format !== 'cybershield-backup' || hdrSource.cipher !== 'aes-256-gcm') {
        return { ok: false, error: 'Unsupported v2 .csbackup format or cipher' };
      }
      if (
        typeof hdrSource.salt !== 'string' ||
        typeof hdrSource.iv !== 'string' ||
        typeof envelope.tag !== 'string' ||
        typeof envelope.ciphertext !== 'string'
      ) {
        return { ok: false, error: 'Corrupted v2 .csbackup header fields' };
      }

      const kdfCheck = validateScryptKdfParams(hdrSource.kdf);
      if (!kdfCheck.ok) {
        return { ok: false, error: kdfCheck.error };
      }
      detectedFormatVersion = 2;
      detectedKdf = kdfCheck.params;

      const aadHeader = {
        format: hdrSource.format,
        formatVersion: hdrSource.formatVersion,
        cipher: hdrSource.cipher,
        kdf: hdrSource.kdf,
        salt: hdrSource.salt,
        iv: hdrSource.iv,
        exportedAt: hdrSource.exportedAt,
        ...(hdrSource.appVersion !== undefined ? { appVersion: hdrSource.appVersion } : {}),
        ...(hdrSource.auditAnchorSummary !== undefined ? { auditAnchorSummary: hdrSource.auditAnchorSummary } : {}),
      };

      try {
        const salt = Buffer.from(hdrSource.salt, 'base64');
        const iv = Buffer.from(hdrSource.iv, 'base64');
        const tag = Buffer.from(envelope.tag, 'base64');
        const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
        if (salt.length < 8 || iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
          return { ok: false, error: 'Invalid binary lengths in v2 .csbackup envelope' };
        }
        const key = crypto.scryptSync(passphrase, salt, detectedKdf.keyLen, {
          N: detectedKdf.N,
          r: detectedKdf.r,
          p: detectedKdf.p,
          maxmem: BACKUP_SCRYPT_MAXMEM,
        });
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(Buffer.from(canonicalJson(aadHeader), 'utf8'));
        decipher.setAuthTag(tag);
        const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
        snapshot = JSON.parse(plaintext);
      } catch (_) {
        return { ok: false, error: 'Wrong passphrase or tampered .csbackup integrity check failed' };
      }
    } else if (isV1Legacy) {
      detectedFormatVersion = 1;
      detectedKdf = { ...BACKUP_KDF_V1_LEGACY };
      try {
        const salt = Buffer.from(envelope.saltHex, 'hex');
        const iv = Buffer.from(envelope.ivHex, 'hex');
        const tag = Buffer.from(envelope.tagHex, 'hex');
        const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
        const key = crypto.scryptSync(passphrase, salt, BACKUP_KDF_V1_LEGACY.keyLen, {
          N: BACKUP_KDF_V1_LEGACY.N,
          r: BACKUP_KDF_V1_LEGACY.r,
          p: BACKUP_KDF_V1_LEGACY.p,
          maxmem: BACKUP_SCRYPT_MAXMEM,
        });
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
        snapshot = JSON.parse(plaintext);
      } catch (_) {
        return { ok: false, error: 'Wrong passphrase or tampered .csbackup integrity check failed' };
      }
    } else {
      return { ok: false, error: 'Unsupported or corrupted .csbackup envelope' };
    }

    const t = snapshot?.tables;
    if (!t || typeof t !== 'object') {
      return { ok: false, error: 'Decrypted backup is missing table payload' };
    }

    // Verify embedded audit chains and auditAnchor before mutating local SQLite state
    const hasPolicyRows = Array.isArray(t.policy_audit);
    const hasSupportRows = Array.isArray(t.remote_support_audit);
    let verifiedBackupAnchor = null;

    if (hasPolicyRows || hasSupportRows) {
      const polCheck = hasPolicyRows
        ? verifyArrayChainInMemory(t.policy_audit, buildPolicyPayloadFromRow)
        : { ok: true, head: { seq: 0, rowHash: 'GENESIS', count: 0 } };
      if (!polCheck.ok) {
        return { ok: false, error: `Backup policy_audit integrity error: ${polCheck.reason}` };
      }
      const supCheck = hasSupportRows
        ? verifyArrayChainInMemory(t.remote_support_audit, buildRemoteSupportPayloadFromRow)
        : { ok: true, head: { seq: 0, rowHash: 'GENESIS', count: 0 } };
      if (!supCheck.ok) {
        return { ok: false, error: `Backup remote_support_audit integrity error: ${supCheck.reason}` };
      }

      if (snapshot.auditAnchor && snapshot.auditAnchor.chains) {
        const embeddedPol = snapshot.auditAnchor.chains.policy_audit;
        const embeddedSup = snapshot.auditAnchor.chains.remote_support_audit;
        if (
          hasPolicyRows &&
          embeddedPol &&
          (polCheck.head.seq !== Number(embeddedPol.seq) ||
            polCheck.head.rowHash !== embeddedPol.rowHash ||
            polCheck.head.count !== Number(embeddedPol.count))
        ) {
          return { ok: false, error: 'Backup policy_audit rows do not match embedded auditAnchor' };
        }
        if (
          hasSupportRows &&
          embeddedSup &&
          (supCheck.head.seq !== Number(embeddedSup.seq) ||
            supCheck.head.rowHash !== embeddedSup.rowHash ||
            supCheck.head.count !== Number(embeddedSup.count))
        ) {
          return { ok: false, error: 'Backup remote_support_audit rows do not match embedded auditAnchor' };
        }
      }

      verifiedBackupAnchor = normalizeAnchorPayload({
        chains: {
          policy_audit: polCheck.head,
          remote_support_audit: supCheck.head,
        },
      });
    }

    const p = this._requireClient();
    const restoredCounts = {};

    if (Array.isArray(t.compute_jobs)) {
      for (const r of t.compute_jobs) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO compute_jobs (
            id, workload_type, owner, item_count, timeout_ms, status,
            created_at, started_at, completed_at, duration_ms,
            batch_digest, digest_verified, result_json, error, payload_json, cpu_seconds
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r.id, r.workload_type, r.owner, r.item_count, r.timeout_ms, r.status,
          r.created_at, r.started_at, r.completed_at, r.duration_ms,
          r.batch_digest, r.digest_verified, r.result_json, r.error,
          r.payload_json ?? null, r.cpu_seconds ?? null
        );
      }
      restoredCounts.compute_jobs = t.compute_jobs.length;
    }

    if (Array.isArray(t.credit_ledger)) {
      for (const r of t.credit_ledger) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO credit_ledger (
            id, job_id, owner, workload_type, credits_earned, pool_scope, created_at, cpu_seconds, thread_weight
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r.id, r.job_id, r.owner, r.workload_type, r.credits_earned, r.pool_scope, r.created_at,
          r.cpu_seconds ?? 0, r.thread_weight ?? 1
        );
      }
      restoredCounts.credit_ledger = t.credit_ledger.length;
    }

    if (Array.isArray(t.remote_support_sessions)) {
      for (const r of t.remote_support_sessions) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO remote_support_sessions (
            session_id, code, numeric_id, operator_name, target_name, state,
            view_only, remote_control_allowed, requested_scopes_json, granted_scopes_json,
            created_at, expires_at, approved_at, ended_at, end_reason, control_epoch,
            transport, sas_verified, ice_path, peer_pub
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r.session_id, r.code, r.numeric_id, r.operator_name, r.target_name, r.state,
          r.view_only, r.remote_control_allowed, r.requested_scopes_json, r.granted_scopes_json,
          r.created_at, r.expires_at, r.approved_at, r.ended_at, r.end_reason,
          Number.isInteger(Number(r.control_epoch)) ? Number(r.control_epoch) : 0,
          r.transport === 'relay' ? 'relay' : 'lan',
          Number(r.sas_verified) ? 1 : 0,
          r.ice_path ?? null,
          r.peer_pub ?? null
        );
      }
      restoredCounts.remote_support_sessions = t.remote_support_sessions.length;
    }

    if (Array.isArray(t.incidents)) {
      for (const r of t.incidents) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO incidents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r.id, r.title, r.severity, r.status, r.stage, r.vector, r.target_host, r.description, r.source_kind, r.created_at, r.updated_at
        );
      }
      restoredCounts.incidents = t.incidents.length;
    }

    if (Array.isArray(t.incident_notes)) {
      for (const r of t.incident_notes) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO incident_notes VALUES (?, ?, ?, ?, ?)`,
          r.id, r.incident_id, r.note_text, r.author, r.created_at
        );
      }
      restoredCounts.incident_notes = t.incident_notes.length;
    }

    if (Array.isArray(t.incident_stage_history)) {
      for (const r of t.incident_stage_history) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO incident_stage_history VALUES (?, ?, ?, ?, ?, ?)`,
          r.id, r.incident_id, r.from_stage, r.to_stage, r.actor, r.changed_at
        );
      }
      restoredCounts.incident_stage_history = t.incident_stage_history.length;
    }

    if (Array.isArray(t.device_tags)) {
      for (const r of t.device_tags) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO device_tags VALUES (?, ?, ?)`,
          r.device_id, r.tag, r.updated_at
        );
      }
      restoredCounts.device_tags = t.device_tags.length;
    }

    if (Array.isArray(t.graph_views)) {
      for (const r of t.graph_views) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO graph_views VALUES (?, ?, ?)`,
          r.name, r.preset_json, r.updated_at
        );
      }
      restoredCounts.graph_views = t.graph_views.length;
    }

    if (Array.isArray(t.settings)) {
      for (const r of t.settings) {
        await p.$executeRawUnsafe(
          `INSERT OR REPLACE INTO settings VALUES (?, ?, ?)`,
          r.key, r.value_json, r.updated_at
        );
      }
      restoredCounts.settings = t.settings.length;
    }

    if (hasPolicyRows) {
      await p.$executeRawUnsafe(`DELETE FROM policy_audit`);
      for (const r of t.policy_audit) {
        await p.$executeRawUnsafe(
          `INSERT INTO policy_audit (
            seq, id, item_id, status, action_label, actor, details_json, timestamp, payload_json, prev_hash, row_hash
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          Number(r.seq), r.id, r.item_id, r.status, r.action_label, r.actor,
          r.details_json, r.timestamp, r.payload_json, r.prev_hash, r.row_hash
        );
      }
      restoredCounts.policy_audit = t.policy_audit.length;
    }

    if (hasSupportRows) {
      await p.$executeRawUnsafe(`DELETE FROM remote_support_audit`);
      for (const r of t.remote_support_audit) {
        await p.$executeRawUnsafe(
          `INSERT INTO remote_support_audit (
            seq, id, event, session_id, operator_name, target_name, state,
            view_only, remote_control_allowed, reason, timestamp, payload_json, prev_hash, row_hash
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          Number(r.seq), r.id, r.event, r.session_id, r.operator_name, r.target_name ?? null,
          r.state, r.view_only, r.remote_control_allowed, r.reason ?? null,
          r.timestamp, r.payload_json, r.prev_hash, r.row_hash
        );
      }
      restoredCounts.remote_support_audit = t.remote_support_audit.length;
    }

    await applySqlitePragmas(p).catch(() => {});

    // Reconcile encrypted anchor sidecar cleanly with restored chains before appending restore log
    if (verifiedBackupAnchor) {
      this.anchorStore.writeAnchor(verifiedBackupAnchor);
      await this.setSetting('audit_anchor_initialized', '1');
    } else {
      const [polLive, supLive] = await Promise.all([
        this._verifySingleChainTable('policy_audit', buildPolicyPayloadFromRow),
        this._verifySingleChainTable('remote_support_audit', buildRemoteSupportPayloadFromRow),
      ]);
      if (polLive.valid && supLive.valid) {
        this.anchorStore.writeAnchor(
          normalizeAnchorPayload({
            chains: {
              policy_audit: polLive.head,
              remote_support_audit: supLive.head,
            },
          })
        );
        await this.setSetting('audit_anchor_initialized', '1');
      }
    }

    await this.appendPolicyAudit({
      itemId: 'system-backup',
      status: 'ACKNOWLEDGED',
      actionLabel: `Restored encrypted .csbackup archive (v${detectedFormatVersion})`,
      details: {
        restoredCounts,
        formatVersion: detectedFormatVersion,
        kdf: detectedKdf,
        backupExportedAt: snapshot.exportedAt || null,
      },
    });

    return {
      ok: true,
      formatVersion: detectedFormatVersion,
      kdf: detectedKdf,
      restoredCounts,
    };
  }

  // --- Wipe All User Data ---
  async deleteAllUserData() {
    if (!this.isReady()) return { ok: false, error: 'Database not initialized' };
    const p = this._requireClient();

    const tablesToClear = [
      'compute_jobs',
      'credit_ledger',
      'compute_rejected_log',
      'scheduled_scans',
      'retention_history',
      'allowlist_entries',
      'blocked_senders',
      'remediation_actions',
      'correlated_alerts',
      'remote_support_sessions',
      'remote_support_audit',
      'incidents',
      'incident_notes',
      'incident_stage_history',
      'device_tags',
      'graph_views',
      'policy_audit',
      'settings',
      'ScannedFileRecord',
      'CyberEvent',
      'EmailHeader',
      'EmailUrl',
      'EmailAttachment',
      'ThreatIndicator',
      'EmailAnalysis',
      'Incident',
      'AgentCommand',
    ];

    for (const tbl of tablesToClear) {
      try {
        await p.$executeRawUnsafe(`DELETE FROM "${tbl}"`);
      } catch (_) {
        // Table may not exist in an isolated unit test SQLite DB without Prisma model tables
      }
    }

    await applySqlitePragmas(p).catch(() => {});

    // Re-anchor cleanly to GENESIS after explicit user-confirmed wipe
    this.anchorStore.deleteAnchorFiles();
    this.anchorStore.writeAnchor(createEmptyAnchorPayload());
    await this.setSetting('audit_anchor_initialized', '1');

    // Write a fresh genesis audit event proving intentional user data deletion
    await this.appendPolicyAudit({
      itemId: 'system-privacy',
      status: 'ACKNOWLEDGED',
      actionLabel: 'Deleted all local CyberShield operational data',
      details: { scope: 'SQLite tables reset to clean state' },
    });

    return { ok: true, wipedAt: new Date().toISOString() };
  }

  // --- Prompt 4: Scheduled Scans ---
  async upsertScheduledScan(sched) {
    if (!this.isReady() || !sched || !sched.id) return null;
    const p = this._requireClient();
    const now = new Date().toISOString();
    await p.$executeRawUnsafe(
      `INSERT INTO scheduled_scans (
        id, folder_path, frequency, run_hour, run_minute, day_of_week,
        enabled, last_run_at, next_run_at, last_status, last_summary_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        folder_path = excluded.folder_path,
        frequency = excluded.frequency,
        run_hour = excluded.run_hour,
        run_minute = excluded.run_minute,
        day_of_week = excluded.day_of_week,
        enabled = excluded.enabled,
        last_run_at = excluded.last_run_at,
        next_run_at = excluded.next_run_at,
        last_status = excluded.last_status,
        last_summary_json = excluded.last_summary_json,
        updated_at = excluded.updated_at`,
      String(sched.id),
      String(sched.folderPath || ''),
      String(sched.frequency || 'OFF').toUpperCase(),
      Number(sched.runHour ?? 2),
      Number(sched.runMinute ?? 0),
      Number(sched.dayOfWeek ?? 0),
      sched.enabled ? 1 : 0,
      sched.lastRunAt ? String(sched.lastRunAt) : null,
      sched.nextRunAt ? String(sched.nextRunAt) : null,
      sched.lastStatus ? String(sched.lastStatus) : null,
      sched.lastSummary ? JSON.stringify(sched.lastSummary) : null,
      String(sched.createdAt || now),
      now
    );
    return { ok: true, id: sched.id, updatedAt: now };
  }

  async listScheduledScans() {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(`SELECT * FROM scheduled_scans ORDER BY created_at DESC`);
    return (rows || []).map((r) => {
      let lastSummary = null;
      if (r.last_summary_json) {
        try { lastSummary = JSON.parse(r.last_summary_json); } catch (_) { }
      }
      return {
        id: r.id,
        folderPath: r.folder_path,
        frequency: r.frequency,
        runHour: Number(r.run_hour),
        runMinute: Number(r.run_minute),
        dayOfWeek: Number(r.day_of_week),
        enabled: Boolean(r.enabled),
        lastRunAt: r.last_run_at,
        nextRunAt: r.next_run_at,
        lastStatus: r.last_status,
        lastSummary,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });
  }

  async deleteScheduledScan(id) {
    if (!this.isReady() || !id) return { ok: false };
    const p = this._requireClient();
    await p.$executeRawUnsafe(`DELETE FROM scheduled_scans WHERE id = ?`, String(id));
    return { ok: true };
  }

  // --- Prompt 4: Retention Pruning & History ---
  async listRetentionHistory(limit = 30) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM retention_history ORDER BY ran_at DESC LIMIT ?`,
      Math.max(1, Math.min(100, Number(limit) || 30))
    );
    return (rows || []).map((r) => ({
      id: r.id,
      ranAt: r.ran_at,
      retentionDays: Number(r.retention_days),
      deletedScans: Number(r.deleted_scans),
      deletedAlerts: Number(r.deleted_alerts),
      deletedEmails: Number(r.deleted_emails),
      deletedTelemetry: Number(r.deleted_telemetry),
      vacuumed: Boolean(r.vacuumed),
      summary: r.summary,
    }));
  }

  async runRetentionPrune({
    retentionDays = 30,
    pruneOpenIncidents = false,
    pruneAuditLogs = false,
    nowMs = Date.now(),
    isSupportSessionActive = false,
    allowVacuum = true,
    vacuumSkipReason = null,
    vacuumExecutor = null,
  } = {}) {
    if (!this.isReady()) return { ok: false, error: 'Database not initialized' };
    const p = this._requireClient();
    const days = Math.max(1, Math.min(365, Math.round(Number(retentionDays) || 30)));
    const cutoffDate = new Date(nowMs - days * 24 * 60 * 60 * 1000);
    const cutoffIso = cutoffDate.toISOString();

    let deletedScans = 0;
    let deletedAlerts = 0;
    let deletedEmails = 0;
    let deletedTelemetry = 0;
    let deletedClosedIncidents = 0;
    let deletedAuditRows = 0;

    // 1. Prune old ScannedFileRecord rows
    if (p.scannedFileRecord && typeof p.scannedFileRecord.deleteMany === 'function') {
      try {
        const res = await p.scannedFileRecord.deleteMany({
          where: { createdAt: { lt: cutoffDate } },
        });
        deletedScans = Number(res?.count || 0);
      } catch (_) { }
    }

    // 2. Prune old CyberEvent timeline/alerts (NEVER delete events linked to OPEN/non-RESOLVED incidents unless opted in)
    if (p.cyberEvent && typeof p.cyberEvent.deleteMany === 'function') {
      try {
        const whereClause = pruneOpenIncidents
          ? { timestamp: { lt: cutoffDate } }
          : {
            timestamp: { lt: cutoffDate },
            OR: [{ incidentId: null }, { incident: { status: 'RESOLVED' } }],
          };
        const res = await p.cyberEvent.deleteMany({ where: whereClause });
        deletedAlerts = Number(res?.count || 0);
      } catch (_) { }
    }

    // 3. Prune old EmailAnalysis records (preserve analyses tied to non-RESOLVED incidents unless opted in)
    if (p.emailAnalysis && typeof p.emailAnalysis.deleteMany === 'function') {
      try {
        const whereClause = pruneOpenIncidents
          ? { date: { lt: cutoffDate } }
          : {
            date: { lt: cutoffDate },
            OR: [{ incidentId: null }, { incident: { status: 'RESOLVED' } }],
          };
        const res = await p.emailAnalysis.deleteMany({ where: whereClause });
        deletedEmails = Number(res?.count || 0);
      } catch (_) { }
    }

    // 4. Prune old TelemetrySnapshot rows
    if (p.telemetrySnapshot && typeof p.telemetrySnapshot.deleteMany === 'function') {
      try {
        const res = await p.telemetrySnapshot.deleteMany({
          where: { timestamp: { lt: cutoffDate } },
        });
        deletedTelemetry = Number(res?.count || 0);
      } catch (_) { }
    }

    // 5. Prune RESOLVED incidents if older than cutoff (NEVER touch open/un-resolved incidents unless explicit opt-in)
    if (p.incident && typeof p.incident.deleteMany === 'function') {
      try {
        const res = await p.incident.deleteMany({
          where: pruneOpenIncidents
            ? { updatedAt: { lt: cutoffDate } }
            : { updatedAt: { lt: cutoffDate }, status: 'RESOLVED' },
        });
        deletedClosedIncidents += Number(res?.count || 0);
      } catch (_) { }
    }
    try {
      const sql = pruneOpenIncidents
        ? `DELETE FROM incidents WHERE updated_at < ?`
        : `DELETE FROM incidents WHERE updated_at < ? AND status = 'RESOLVED'`;
      const cnt = await p.$executeRawUnsafe(sql, cutoffIso);
      deletedClosedIncidents += Number(cnt || 0);
    } catch (_) { }

    // 6. Audit logs remain untouched unless explicit pruneAuditLogs=true after confirmation
    if (pruneAuditLogs === true) {
      try {
        const c1 = await p.$executeRawUnsafe(`DELETE FROM policy_audit WHERE timestamp < ?`, cutoffIso);
        const c2 = await p.$executeRawUnsafe(`DELETE FROM remote_support_audit WHERE timestamp < ?`, cutoffIso);
        deletedAuditRows = Number(c1 || 0) + Number(c2 || 0);
      } catch (_) { }
    }

    const totalDeleted =
      deletedScans + deletedAlerts + deletedEmails + deletedTelemetry + deletedClosedIncidents + deletedAuditRows;
    let vacuumed = false;
    let vacuumDeferred = false;
    let resolvedVacuumReason = null;

    if (isSupportSessionActive === true) {
      vacuumDeferred = true;
      resolvedVacuumReason = 'VACUUM deferred: remote support session is active';
    } else if (allowVacuum === false) {
      vacuumDeferred = true;
      resolvedVacuumReason = vacuumSkipReason || 'VACUUM deferred: waiting for system idle';
    } else if (totalDeleted > 0) {
      const vacRes = await this.executeSerializedVacuum({ vacuumExecutor });
      vacuumed = Boolean(vacRes && vacRes.ok);
      if (!vacuumed) {
        vacuumDeferred = true;
        resolvedVacuumReason = vacRes?.error || 'VACUUM deferred';
      }
    }

    const ranAt = new Date(nowMs).toISOString();
    const vacNote = vacuumed
      ? ' (VACUUM complete)'
      : vacuumDeferred && resolvedVacuumReason
      ? ` (${resolvedVacuumReason})`
      : '';
    const entry = {
      id: `ret-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      ranAt,
      retentionDays: days,
      deletedScans,
      deletedAlerts,
      deletedEmails,
      deletedTelemetry,
      deletedClosedIncidents,
      deletedAuditRows,
      vacuumed,
      vacuumDeferred,
      vacuumSkipReason: resolvedVacuumReason,
      summary: `Pruned ${totalDeleted} record(s) older than ${days}d${vacNote}; open incidents & audit logs protected`,
    };

    await p.$executeRawUnsafe(
      `INSERT INTO retention_history (
        id, ran_at, retention_days, deleted_scans, deleted_alerts, deleted_emails, deleted_telemetry, vacuumed, summary
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.id,
      entry.ranAt,
      entry.retentionDays,
      entry.deletedScans,
      entry.deletedAlerts,
      entry.deletedEmails,
      entry.deletedTelemetry,
      entry.vacuumed ? 1 : 0,
      entry.summary
    );

    return { ok: true, ...entry };
  }

  // --- Prompt 4: Allowlist Entries ---
  async addAllowlistEntry({ id, kind, value, reason = '' }) {
    if (!this.isReady() || !kind || !value) return null;
    const p = this._requireClient();
    const cleanKind = String(kind).trim().toUpperCase();
    const cleanVal = String(value).trim();
    const cleanId = String(id || `alw-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
    const createdAt = new Date().toISOString();

    // Prevent duplicate active allowlist records for same kind+value
    await p.$executeRawUnsafe(
      `UPDATE allowlist_entries SET active = 0 WHERE kind = ? AND lower(value) = lower(?) AND active = 1`,
      cleanKind,
      cleanVal
    );
    await p.$executeRawUnsafe(
      `INSERT INTO allowlist_entries (id, kind, value, reason, created_at, active) VALUES (?, ?, ?, ?, ?, 1)`,
      cleanId,
      cleanKind,
      cleanVal,
      String(reason || 'Added by local owner'),
      createdAt
    );
    return { ok: true, id: cleanId, kind: cleanKind, value: cleanVal, reason, createdAt, active: true };
  }

  async deactivateAllowlistEntry(idOrMatch) {
    if (!this.isReady()) return { ok: false };
    const p = this._requireClient();
    if (typeof idOrMatch === 'string') {
      await p.$executeRawUnsafe(`UPDATE allowlist_entries SET active = 0 WHERE id = ?`, idOrMatch);
    } else if (idOrMatch && idOrMatch.kind && idOrMatch.value) {
      await p.$executeRawUnsafe(
        `UPDATE allowlist_entries SET active = 0 WHERE kind = ? AND lower(value) = lower(?)`,
        String(idOrMatch.kind).toUpperCase(),
        String(idOrMatch.value).trim()
      );
    }
    return { ok: true };
  }

  async listAllowlistEntries({ activeOnly = true } = {}) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const sql = activeOnly
      ? `SELECT * FROM allowlist_entries WHERE active = 1 ORDER BY created_at DESC`
      : `SELECT * FROM allowlist_entries ORDER BY created_at DESC LIMIT 200`;
    const rows = await p.$queryRawUnsafe(sql);
    return (rows || []).map((r) => ({
      id: r.id,
      kind: r.kind,
      value: r.value,
      reason: r.reason,
      createdAt: r.created_at,
      active: Boolean(r.active),
    }));
  }

  // --- Prompt 4: Blocked Senders ---
  async addBlockedSender({ id, sender, reason = '' }) {
    if (!this.isReady() || !sender) return null;
    const p = this._requireClient();
    const cleanSender = String(sender).trim().toLowerCase();
    const cleanId = String(id || `blk-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
    const createdAt = new Date().toISOString();

    await p.$executeRawUnsafe(
      `UPDATE blocked_senders SET active = 0 WHERE lower(sender) = ? AND active = 1`,
      cleanSender
    );
    await p.$executeRawUnsafe(
      `INSERT INTO blocked_senders (id, sender, reason, created_at, active) VALUES (?, ?, ?, ?, 1)`,
      cleanId,
      cleanSender,
      String(reason || 'Blocked by analyst'),
      createdAt
    );
    return { ok: true, id: cleanId, sender: cleanSender, reason, createdAt, active: true };
  }

  async deactivateBlockedSender(idOrSender) {
    if (!this.isReady() || !idOrSender) return { ok: false };
    const p = this._requireClient();
    const val = String(idOrSender).trim();
    await p.$executeRawUnsafe(
      `UPDATE blocked_senders SET active = 0 WHERE id = ? OR lower(sender) = lower(?)`,
      val,
      val
    );
    return { ok: true };
  }

  async listBlockedSenders({ activeOnly = true } = {}) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const sql = activeOnly
      ? `SELECT * FROM blocked_senders WHERE active = 1 ORDER BY created_at DESC`
      : `SELECT * FROM blocked_senders ORDER BY created_at DESC LIMIT 200`;
    const rows = await p.$queryRawUnsafe(sql);
    return (rows || []).map((r) => ({
      id: r.id,
      sender: r.sender,
      reason: r.reason,
      createdAt: r.created_at,
      active: Boolean(r.active),
    }));
  }

  // --- Prompt 4: Remediation Actions ---
  async upsertRemediationAction(action) {
    if (!this.isReady() || !action || !action.id) return null;
    const p = this._requireClient();
    await p.$executeRawUnsafe(
      `INSERT INTO remediation_actions (
        id, action_type, target, metadata_json, status, error_message, created_at, undone_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        error_message = excluded.error_message,
        undone_at = excluded.undone_at,
        metadata_json = excluded.metadata_json`,
      String(action.id),
      String(action.actionType),
      String(action.target),
      action.metadata ? JSON.stringify(action.metadata) : null,
      String(action.status || 'ACTIVE'),
      action.errorMessage ? String(action.errorMessage) : null,
      String(action.createdAt || new Date().toISOString()),
      action.undoneAt ? String(action.undoneAt) : null
    );
    return { ok: true, id: action.id };
  }

  async listRemediationActions(limit = 100) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const rows = await p.$queryRawUnsafe(
      `SELECT * FROM remediation_actions ORDER BY created_at DESC LIMIT ?`,
      Math.max(1, Math.min(200, Number(limit) || 100))
    );
    return (rows || []).map((r) => {
      let metadata = null;
      if (r.metadata_json) {
        try { metadata = JSON.parse(r.metadata_json); } catch (_) { }
      }
      return {
        id: r.id,
        actionType: r.action_type,
        target: r.target,
        metadata,
        status: r.status,
        errorMessage: r.error_message,
        createdAt: r.created_at,
        undoneAt: r.undone_at,
      };
    });
  }

  // --- Prompt 6: Correlated Alerts ---
  async upsertCorrelatedAlert(alert) {
    if (!this.isReady() || !alert || !alert.dedupeKey) return null;
    return this._enqueueAuditWrite(async () => {
      const p = this._requireClient();
      const now = String(alert.timestamp || new Date().toISOString());
      const cleanDedupe = String(alert.dedupeKey).trim();
      const existing = await p.$queryRawUnsafe(
        `SELECT id, status, snoozed_until, occurrence_count, first_seen_at FROM correlated_alerts WHERE dedupe_key = ? LIMIT 1`,
        cleanDedupe
      );

      const metadataJson = alert.metadata ? JSON.stringify(alert.metadata) : null;
      if (existing && existing[0]) {
        const row = existing[0];
        let nextStatus = row.status;
        if (row.status === 'SNOOZED' && row.snoozed_until && new Date(row.snoozed_until).getTime() <= Date.now()) {
          nextStatus = 'OPEN';
        } else if (row.status === 'CLEARED') {
          nextStatus = 'OPEN';
        }
        const nextCount = Number(row.occurrence_count || 1) + 1;
        await p.$executeRawUnsafe(
          `UPDATE correlated_alerts
           SET severity = ?, title = ?, description = ?, target = ?, source = ?, status = ?,
               occurrence_count = ?, metadata_json = ?, last_seen_at = ?, updated_at = ?
           WHERE id = ?`,
          String(alert.severity || 'MEDIUM'),
          String(alert.title || ''),
          String(alert.description || ''),
          alert.target ? String(alert.target) : null,
          String(alert.source || 'alert-engine'),
          nextStatus,
          nextCount,
          metadataJson,
          now,
          now,
          row.id
        );
        return {
          id: row.id,
          isNew: false,
          status: nextStatus,
          occurrenceCount: nextCount,
          snoozedUntil: row.snoozed_until || null,
        };
      }

      const id = String(alert.id || `calert-${crypto.randomUUID()}`);
      await p.$executeRawUnsafe(
        `INSERT INTO correlated_alerts (
          id, rule_id, dedupe_key, severity, title, description, target, source,
          status, snoozed_until, occurrence_count, metadata_json, first_seen_at, last_seen_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', NULL, 1, ?, ?, ?, ?)`,
        id,
        String(alert.ruleId || 'CUSTOM'),
        cleanDedupe,
        String(alert.severity || 'MEDIUM'),
        String(alert.title || ''),
        String(alert.description || ''),
        alert.target ? String(alert.target) : null,
        String(alert.source || 'alert-engine'),
        metadataJson,
        now,
        now,
        now
      );
      return { id, isNew: true, status: 'OPEN', occurrenceCount: 1, snoozedUntil: null };
    });
  }

  async listCorrelatedAlerts({ limit = 150, status = null } = {}) {
    if (!this.isReady()) return [];
    const p = this._requireClient();
    const safeLimit = Math.max(1, Math.min(300, Number(limit) || 150));
    const nowIso = new Date().toISOString();
    // Auto-unsnooze expired snoozed alerts
    await p.$executeRawUnsafe(
      `UPDATE correlated_alerts SET status = 'OPEN', snoozed_until = NULL, updated_at = ?
       WHERE status = 'SNOOZED' AND snoozed_until IS NOT NULL AND snoozed_until <= ?`,
      nowIso,
      nowIso
    );
    const rows = status
      ? await p.$queryRawUnsafe(
        `SELECT * FROM correlated_alerts WHERE status = ? ORDER BY last_seen_at DESC LIMIT ?`,
        String(status).toUpperCase(),
        safeLimit
      )
      : await p.$queryRawUnsafe(
        `SELECT * FROM correlated_alerts WHERE status != 'CLEARED' ORDER BY last_seen_at DESC LIMIT ?`,
        safeLimit
      );

    return (rows || []).map((r) => {
      let metadata = null;
      if (r.metadata_json) {
        try { metadata = JSON.parse(r.metadata_json); } catch (_) { }
      }
      return {
        id: r.id,
        ruleId: r.rule_id,
        dedupeKey: r.dedupe_key,
        severity: r.severity,
        title: r.title,
        description: r.description,
        target: r.target,
        source: r.source,
        status: r.status,
        snoozedUntil: r.snoozed_until,
        occurrenceCount: Number(r.occurrence_count || 1),
        metadata,
        firstSeenAt: r.first_seen_at,
        lastSeenAt: r.last_seen_at,
        acknowledgedAt: r.acknowledged_at,
        updatedAt: r.updated_at,
      };
    });
  }

  async acknowledgeCorrelatedAlert(id) {
    if (!this.isReady() || !id) return { ok: false, error: 'Invalid alert ID' };
    const p = this._requireClient();
    const now = new Date().toISOString();
    await p.$executeRawUnsafe(
      `UPDATE correlated_alerts SET status = 'ACKNOWLEDGED', snoozed_until = NULL, acknowledged_at = ?, updated_at = ? WHERE id = ?`,
      now,
      now,
      String(id).trim()
    );
    return { ok: true, id, status: 'ACKNOWLEDGED', acknowledgedAt: now };
  }

  async snoozeCorrelatedAlert(id, minutes = 60) {
    if (!this.isReady() || !id) return { ok: false, error: 'Invalid alert ID' };
    const p = this._requireClient();
    const clampedMin = Math.max(5, Math.min(10080, Number(minutes) || 60));
    const until = new Date(Date.now() + clampedMin * 60 * 1000).toISOString();
    const now = new Date().toISOString();
    await p.$executeRawUnsafe(
      `UPDATE correlated_alerts SET status = 'SNOOZED', snoozed_until = ?, updated_at = ? WHERE id = ?`,
      until,
      now,
      String(id).trim()
    );
    return { ok: true, id, status: 'SNOOZED', snoozedUntil: until };
  }

  async clearCorrelatedAlert(id) {
    if (!this.isReady() || !id) return { ok: false };
    const p = this._requireClient();
    const now = new Date().toISOString();
    await p.$executeRawUnsafe(
      `UPDATE correlated_alerts SET status = 'CLEARED', updated_at = ? WHERE id = ?`,
      now,
      String(id).trim()
    );
    return { ok: true, id, status: 'CLEARED' };
  }

  async clearAcknowledgedCorrelatedAlerts() {
    if (!this.isReady()) return { ok: false, cleared: 0 };
    const p = this._requireClient();
    const now = new Date().toISOString();
    const rows = await p.$queryRawUnsafe(
      `SELECT COUNT(*) as cnt FROM correlated_alerts WHERE status = 'ACKNOWLEDGED'`
    );
    const count = Number(rows?.[0]?.cnt || 0);
    await p.$executeRawUnsafe(
      `UPDATE correlated_alerts SET status = 'CLEARED', updated_at = ? WHERE status = 'ACKNOWLEDGED'`,
      now
    );
    return { ok: true, cleared: count };
  }
}

const persistenceStore = new PersistenceStore();

module.exports = {
  PersistenceStore,
  persistenceStore,
  canonicalJson,
  computeChainHash,
  BACKUP_KDF_V2,
  BACKUP_KDF_V1_LEGACY,
  BACKUP_SCRYPT_MAXMEM,
  validateScryptKdfParams,
};
