const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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
      } catch (_) {}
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
];

class PersistenceStore {
  constructor() {
    this.prisma = null;
    this.ownsPrisma = false;
    this.dbPath = null;
    this.ready = false;
    this._auditWriteQueue = Promise.resolve();
  }

  isReady() {
    return Boolean(this.ready && this.prisma);
  }

  async init(targetOrPrisma) {
    if (targetOrPrisma && typeof targetOrPrisma.$executeRawUnsafe === 'function') {
      this.prisma = targetOrPrisma;
      this.ownsPrisma = false;
      this.dbPath = null;
    } else if (typeof targetOrPrisma === 'string' && targetOrPrisma.trim()) {
      const resolved = path.resolve(targetOrPrisma.trim());
      const parent = path.dirname(resolved);
      if (!fs.existsSync(parent)) {
        fs.mkdirSync(parent, { recursive: true });
      }
      const PrismaClient = loadPrismaClientCtor();
      const dbUrl = 'file:' + resolved.replace(/\\/g, '/');
      this.prisma = new PrismaClient({
        datasources: { db: { url: dbUrl } },
      });
      this.ownsPrisma = true;
      this.dbPath = resolved;
    } else {
      throw new Error('PersistenceStore.init requires a PrismaClient instance or SQLite file path');
    }

    await this._runMigrations();
    this.ready = true;
    return this;
  }

  async close() {
    this.ready = false;
    await this._auditWriteQueue.catch(() => {});
    if (this.prisma && this.ownsPrisma) {
      try {
        await this.prisma.$disconnect();
      } catch (_) {}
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
    this._auditWriteQueue = next.catch(() => {});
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
        await p.$executeRawUnsafe(stmt);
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
        } catch (_) {}
      }
      let parsedItems = null;
      if (r.payload_json) {
        try {
          parsedItems = JSON.parse(r.payload_json);
        } catch (_) {}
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
        try { details = JSON.parse(r.details_json); } catch (_) {}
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
    const p = this._requireClient();
    await p.$executeRawUnsafe(
      `INSERT INTO remote_support_sessions (
        session_id, code, numeric_id, operator_name, target_name, state,
        view_only, remote_control_allowed, requested_scopes_json, granted_scopes_json,
        created_at, expires_at, approved_at, ended_at, end_reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        target_name = excluded.target_name,
        state = excluded.state,
        view_only = excluded.view_only,
        remote_control_allowed = excluded.remote_control_allowed,
        granted_scopes_json = excluded.granted_scopes_json,
        approved_at = excluded.approved_at,
        ended_at = excluded.ended_at,
        end_reason = excluded.end_reason`,
      String(session.sessionId),
      session.code ? String(session.code) : null,
      session.numericId ? String(session.numericId) : null,
      String(session.operatorName || 'Helper'),
      session.targetName ? String(session.targetName) : null,
      String(session.state || 'AWAITING_APPROVAL'),
      session.viewOnly === false ? 0 : 1,
      session.remoteControlAllowed ? 1 : 0,
      session.requestedScopes ? JSON.stringify(session.requestedScopes) : null,
      session.grantedScopes ? JSON.stringify(session.grantedScopes) : null,
      String(session.createdAt || new Date().toISOString()),
      String(session.expiresAt || new Date().toISOString()),
      session.approvedAt ? String(session.approvedAt) : null,
      session.endedAt ? String(session.endedAt) : null,
      session.endReason ? String(session.endReason) : null
    );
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
      requestedScopes: r.requested_scopes_json ? JSON.parse(r.requested_scopes_json) : null,
      grantedScopes: r.granted_scopes_json ? JSON.parse(r.granted_scopes_json) : null,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      approvedAt: r.approved_at,
      endedAt: r.ended_at,
      endReason: r.end_reason,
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
      reason: r.reason,
      timestamp: r.timestamp,
      prevHash: r.prev_hash,
      rowHash: r.row_hash,
    }));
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
      } catch (_) {}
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
      return { count: 0, valid: true, brokenSeq: null, brokenRowId: null, reason: null };
    }

    let expectedPrev = 'GENESIS';
    for (const r of rows) {
      if (r.prev_hash !== expectedPrev) {
        return {
          count: rows.length,
          valid: false,
          brokenSeq: Number(r.seq),
          brokenRowId: r.id,
          reason: `Chain break at seq ${r.seq}: prev_hash mismatch`,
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
        };
      }
      expectedPrev = r.row_hash;
    }

    return {
      count: rows.length,
      valid: true,
      brokenSeq: null,
      brokenRowId: null,
      reason: null,
    };
  }

  async verifyAuditIntegrity() {
    if (!this.isReady()) {
      return {
        valid: false,
        checkedAt: new Date().toISOString(),
        remoteSupportAudit: { count: 0, valid: false, brokenSeq: null, brokenRowId: null, reason: 'DB not initialized' },
        policyAudit: { count: 0, valid: false, brokenSeq: null, brokenRowId: null, reason: 'DB not initialized' },
      };
    }

    const remoteSupportAudit = await this._verifySingleChainTable('remote_support_audit', (r) => ({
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
    }));

    const policyAudit = await this._verifySingleChainTable('policy_audit', (r) => {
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
    });

    return {
      valid: Boolean(remoteSupportAudit.valid && policyAudit.valid),
      checkedAt: new Date().toISOString(),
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
      } catch (_) {}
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
      } catch (_) {}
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

  // --- Encrypted .csbackup Export & Restore (AES-256-GCM + scryptSync) ---
  async exportEncryptedBackup(passphrase) {
    if (!this.isReady()) return { ok: false, error: 'Database not initialized' };
    if (typeof passphrase !== 'string' || passphrase.length < 6) {
      return { ok: false, error: 'Passphrase must be at least 6 characters long' };
    }

    const p = this._requireClient();
    const snapshot = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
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
        policy_audit_count: (await p.$queryRawUnsafe(`SELECT COUNT(*) AS c FROM policy_audit`))[0]?.c || 0,
      },
    };

    const plaintext = Buffer.from(
      JSON.stringify(snapshot, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)),
      'utf8'
    );
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    const envelope = {
      format: 'cybershield-backup',
      version: 1,
      kdf: 'scrypt',
      cipher: 'aes-256-gcm',
      saltHex: salt.toString('hex'),
      ivHex: iv.toString('hex'),
      tagHex: tag.toString('hex'),
      ciphertextBase64: ciphertext.toString('base64'),
      createdAt: new Date().toISOString(),
    };

    return { ok: true, content: JSON.stringify(envelope, null, 2), envelope };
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

    if (!envelope || envelope.format !== 'cybershield-backup' || !envelope.saltHex || !envelope.ivHex || !envelope.tagHex || !envelope.ciphertextBase64) {
      return { ok: false, error: 'Unsupported or corrupted .csbackup envelope' };
    }

    let snapshot;
    try {
      const salt = Buffer.from(envelope.saltHex, 'hex');
      const iv = Buffer.from(envelope.ivHex, 'hex');
      const tag = Buffer.from(envelope.tagHex, 'hex');
      const ciphertext = Buffer.from(envelope.ciphertextBase64, 'base64');
      const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });

      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      snapshot = JSON.parse(plaintext);
    } catch (_) {
      return { ok: false, error: 'Wrong passphrase or tampered .csbackup integrity check failed' };
    }

    const t = snapshot?.tables;
    if (!t || typeof t !== 'object') {
      return { ok: false, error: 'Decrypted backup is missing table payload' };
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
          `INSERT OR REPLACE INTO remote_support_sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r.session_id, r.code, r.numeric_id, r.operator_name, r.target_name, r.state,
          r.view_only, r.remote_control_allowed, r.requested_scopes_json, r.granted_scopes_json,
          r.created_at, r.expires_at, r.approved_at, r.ended_at, r.end_reason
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

    await this.appendPolicyAudit({
      itemId: 'system-backup',
      status: 'ACKNOWLEDGED',
      actionLabel: 'Restored encrypted .csbackup archive',
      details: { restoredCounts, backupExportedAt: snapshot.exportedAt || null },
    });

    return { ok: true, restoredCounts };
  }

  // --- Wipe All User Data ---
  async deleteAllUserData() {
    if (!this.isReady()) return { ok: false, error: 'Database not initialized' };
    const p = this._requireClient();

    const tablesToClear = [
      'compute_jobs',
      'credit_ledger',
      'compute_rejected_log',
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

    // Write a fresh genesis audit event proving intentional user data deletion
    await this.appendPolicyAudit({
      itemId: 'system-privacy',
      status: 'ACKNOWLEDGED',
      actionLabel: 'Deleted all local CyberShield operational data',
      details: { scope: 'SQLite tables reset to clean state' },
    });

    return { ok: true, wipedAt: new Date().toISOString() };
  }
}

const persistenceStore = new PersistenceStore();

module.exports = {
  PersistenceStore,
  persistenceStore,
  canonicalJson,
  computeChainHash,
};
