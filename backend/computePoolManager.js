const { Worker } = require('worker_threads');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resourceGovernor } = require('./resourceGovernor');
const { persistenceStore } = require('./persistenceStore');

const ALLOWED_COMPUTE_WORKLOADS = Object.freeze(
  new Set([
    'SHA256_BATCH_VERIFY',
    'ENTROPY_INDICATOR_SCAN',
    'FILE_HASH_MANIFEST',
    'LOG_PATTERN_SCAN',
  ])
);
const PROHIBITED_ABUSE_PATTERNS = [/crack/i, /brute[_-]?force/i, /wordlist/i, /miner/i, /stratum/i];
const MAX_JOB_HISTORY = 100;
const MAX_ITEMS_PER_JOB = 50;
const MAX_LOG_LINES_PER_JOB = 500;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_REJECTED_HISTORY = 50;
const WORKER_SCRIPT_PATH = path.join(__dirname, 'computeWorkerThread.js');
const POLICY_SETTING_KEY = 'compute_pool_policy';

function clampInt(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function clampFloat(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num * 100) / 100));
}

function sha256HexJson(value) {
  return crypto.createHash('sha256').update(Buffer.from(JSON.stringify(value), 'utf8')).digest('hex');
}

/**
 * Token-bucket byte-rate limiter enforcing bandwidthCapMbps (0.5 .. 100 Mbps).
 */
class BandwidthLimiter {
  constructor(mbps = 25) {
    this.setCapMbps(mbps);
    this.totalBytesTransferred = 0;
    this.lastThrottleDelayMs = 0;
  }

  setCapMbps(mbps) {
    this.capMbps = clampFloat(mbps, 0.5, 100, 25);
    this.bytesPerSec = (this.capMbps * 1_000_000) / 8;
    // Allow at most a small 100ms burst window so sustained payloads obey the cap smoothly
    this.bucketCapacity = Math.max(4096, Math.round(this.bytesPerSec * 0.1));
    this.tokens = Math.min(this.tokens ?? this.bucketCapacity, this.bucketCapacity);
    this.lastRefillMs = Date.now();
  }

  _refill() {
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - this.lastRefillMs) / 1000);
    if (elapsedSec > 0) {
      this.tokens = Math.min(this.bucketCapacity, this.tokens + elapsedSec * this.bytesPerSec);
      this.lastRefillMs = now;
    }
  }

  tryAcquireSync(byteCount) {
    const bytes = Math.max(0, Number(byteCount) || 0);
    if (bytes === 0) return true;
    this._refill();
    if (this.tokens >= bytes) {
      this.tokens -= bytes;
      this.totalBytesTransferred += bytes;
      this.lastThrottleDelayMs = 0;
      return true;
    }
    return false;
  }

  async acquire(byteCount) {
    const bytes = Math.max(0, Number(byteCount) || 0);
    if (bytes === 0) return 0;

    const startMs = Date.now();
    let remaining = bytes;
    while (remaining > 0) {
      this._refill();
      if (this.tokens >= 1) {
        const take = Math.min(remaining, this.tokens);
        this.tokens -= take;
        remaining -= take;
      }
      if (remaining > 0) {
        const needed = Math.min(remaining, this.bucketCapacity);
        const waitMs = Math.max(10, Math.ceil(((needed - this.tokens) / this.bytesPerSec) * 1000));
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
    const elapsedMs = Date.now() - startMs;
    this.totalBytesTransferred += bytes;
    this.lastThrottleDelayMs = elapsedMs;
    return elapsedMs;
  }
}

class ComputePoolManager {
  constructor(options = {}) {
    this.governor = options.governor || resourceGovernor;
    this.persistence = options.persistence !== undefined ? options.persistence : persistenceStore;
    this.workerScriptPath = options.workerScriptPath || WORKER_SCRIPT_PATH;
    this.minTimeoutMs = Number.isFinite(Number(options.minTimeoutMs))
      ? Math.max(1, Number(options.minTimeoutMs))
      : 5;

    this.powerProvider = options.powerProvider || {
      isOnBatteryPower: () => false,
      getSystemIdleTime: () => 9999,
    };
    this.nowProvider = typeof options.nowProvider === 'function' ? options.nowProvider : () => new Date();

    // Default opt-in contribution MUST be false (OFF)
    this.policy = {
      enabled: false,
      paused: false,
      maxCpuPercent: 50,
      maxConcurrentJobs: 1,
      acPowerOnly: true,
      idleOnly: false,
      idleThresholdSeconds: 120,
      maxRamMb: 512,
      bandwidthCapMbps: 25,
      scheduleEnabled: false,
      allowedDays: [0, 1, 2, 3, 4, 5, 6],
      startHour: 22,
      endHour: 6,
      poolScope: 'PRIVATE',
      maxJobTimeoutMs: 10000,
    };

    this.bandwidthLimiter = new BandwidthLimiter(this.policy.bandwidthCapMbps);
    this.jobs = [];
    this.creditsLedger = [];
    this.rejectedReasons = [];
    this.activeWorkers = new Map(); // jobId -> { worker, timer, settled, startHr }
    this.jobWaiters = new Map(); // jobId -> Array<resolve>
    this._idleMonitorTimer = null;
  }

  setPowerProvider(provider) {
    if (provider && typeof provider === 'object') {
      this.powerProvider = {
        isOnBatteryPower: typeof provider.isOnBatteryPower === 'function' ? provider.isOnBatteryPower : () => false,
        getSystemIdleTime: typeof provider.getSystemIdleTime === 'function' ? provider.getSystemIdleTime : () => 9999,
      };
    }
  }

  startGateMonitor(intervalMs = 3000) {
    if (this._idleMonitorTimer) return;
    this._idleMonitorTimer = setInterval(() => {
      if (this.policy.enabled && !this.policy.paused) {
        this.evaluatePolicyGates();
      }
    }, Math.max(500, intervalMs));
    if (this._idleMonitorTimer.unref) this._idleMonitorTimer.unref();
  }

  stopGateMonitor() {
    if (this._idleMonitorTimer) {
      clearInterval(this._idleMonitorTimer);
      this._idleMonitorTimer = null;
    }
  }

  isOnBatteryPower() {
    try {
      return Boolean(this.powerProvider.isOnBatteryPower && this.powerProvider.isOnBatteryPower());
    } catch (_) {
      return false;
    }
  }

  getSystemIdleTime() {
    try {
      const val = this.powerProvider.getSystemIdleTime ? Number(this.powerProvider.getSystemIdleTime()) : 0;
      return Number.isFinite(val) ? Math.max(0, val) : 0;
    } catch (_) {
      return 0;
    }
  }

  isWithinAllowedSchedule(nowDate = this.nowProvider()) {
    if (!this.policy.scheduleEnabled) return true;
    const days = Array.isArray(this.policy.allowedDays) && this.policy.allowedDays.length > 0
      ? this.policy.allowedDays
      : [];
    if (days.length === 0) return false;

    const d = nowDate instanceof Date ? nowDate : new Date(nowDate);
    const day = d.getDay();
    const hour = d.getHours();
    const startH = clampInt(this.policy.startHour, 0, 23, 22);
    const endH = clampInt(this.policy.endHour, 0, 23, 6);

    if (startH === endH) {
      return days.includes(day);
    }
    if (startH < endH) {
      return days.includes(day) && hour >= startH && hour < endH;
    }
    // Overnight window (e.g., 22:00 -> 06:00): evening segment belongs to today, post-midnight belongs to session started yesterday
    const prevDay = (day + 6) % 7;
    return (hour >= startH && days.includes(day)) || (hour < endH && days.includes(prevDay));
  }

  _persistPolicy() {
    if (this.persistence && typeof this.persistence.isReady === 'function' && this.persistence.isReady()) {
      this.persistence.setSetting(POLICY_SETTING_KEY, this.policy).catch((err) => {
        console.warn('[ComputePoolManager] Policy persist failed:', err.message);
      });
    }
  }

  _persistJob(job) {
    if (this.persistence && typeof this.persistence.isReady === 'function' && this.persistence.isReady()) {
      this.persistence.upsertComputeJob(job).catch((err) => {
        console.warn('[ComputePoolManager] Job persist failed:', err.message);
      });
    }
  }

  _persistCredit(entry) {
    if (this.persistence && typeof this.persistence.isReady === 'function' && this.persistence.isReady()) {
      this.persistence.appendCreditEntry(entry).catch((err) => {
        console.warn('[ComputePoolManager] Credit persist failed:', err.message);
      });
    }
  }

  _recordRejection(workloadType, reasonCode, message, details = null) {
    const entry = {
      id: `rej-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      workloadType: String(workloadType || 'UNKNOWN'),
      reasonCode: String(reasonCode),
      message: String(message),
      details,
      timestamp: new Date().toISOString(),
    };
    this.rejectedReasons.unshift(entry);
    if (this.rejectedReasons.length > MAX_REJECTED_HISTORY) {
      this.rejectedReasons.length = MAX_REJECTED_HISTORY;
    }
    if (this.persistence && typeof this.persistence.isReady === 'function' && this.persistence.isReady()) {
      this.persistence.appendComputeRejection(entry).catch((err) => {
        console.warn('[ComputePoolManager] Rejection log persist failed:', err.message);
      });
    }
    return entry;
  }

  async loadFromPersistence() {
    if (!this.persistence || !this.persistence.isReady()) return;

    const savedPolicy = await this.persistence.getSetting(POLICY_SETTING_KEY, null);
    if (savedPolicy && typeof savedPolicy === 'object') {
      this._applyPolicyFields(savedPolicy);
      this.bandwidthLimiter.setCapMbps(this.policy.bandwidthCapMbps);
    }

    const savedJobs = await this.persistence.listComputeJobs(MAX_JOB_HISTORY);
    const savedCredits = await this.persistence.listCreditLedger(MAX_JOB_HISTORY);
    const savedRejections = typeof this.persistence.listComputeRejections === 'function'
      ? await this.persistence.listComputeRejections(MAX_REJECTED_HISTORY)
      : [];

    for (const job of savedJobs) {
      if (job.status === 'QUEUED' || job.status === 'RUNNING') {
        job.status = 'CANCELLED';
        job.completedAt = new Date().toISOString();
        job.error = 'Interrupted by host restart';
        await this.persistence.upsertComputeJob(job);
      }
    }

    this.jobs = savedJobs;
    this.creditsLedger = savedCredits;
    this.rejectedReasons = savedRejections;
  }

  clearInMemoryHistory() {
    this.terminateAllActive('Cleared by user data wipe');
    this.jobs = [];
    this.creditsLedger = [];
    this.rejectedReasons = [];
  }

  detectCapabilities() {
    const cpus = os.cpus();
    const logicalCores = Array.isArray(cpus) && cpus.length > 0 ? cpus.length : 1;
    const cpuModel = cpus && cpus[0] && cpus[0].model ? cpus[0].model.trim() : 'Generic CPU';
    const cpuBudgetThreads = Math.max(1, Math.floor((logicalCores * this.policy.maxCpuPercent) / 100));
    const effectiveMaxConcurrency = Math.min(this.policy.maxConcurrentJobs, cpuBudgetThreads);

    return {
      cpuModel,
      logicalCores,
      allowedWorkerThreads: effectiveMaxConcurrency,
      onBattery: this.isOnBatteryPower(),
      systemIdleSeconds: this.getSystemIdleTime(),
      withinSchedule: this.isWithinAllowedSchedule(),
      hostCpuPercent: this.governor ? this.governor.systemCpuPercent : 0,
      hostMemPercent: this.governor ? this.governor.systemMemPercent : 0,
      gpu: {
        available: false,
        label: 'GPU COMPUTE UNAVAILABLE',
        reason: 'No supported CUDA/ROCm/OpenCL runtime configured (CPU worker mode active)',
      },
    };
  }

  _applyPolicyFields(partialPolicy) {
    if (typeof partialPolicy.enabled === 'boolean') {
      this.policy.enabled = partialPolicy.enabled;
    }
    if (typeof partialPolicy.paused === 'boolean') {
      this.policy.paused = partialPolicy.paused;
    }
    if (partialPolicy.maxCpuPercent !== undefined) {
      this.policy.maxCpuPercent = clampInt(partialPolicy.maxCpuPercent, 10, 80, this.policy.maxCpuPercent);
    }
    if (partialPolicy.maxConcurrentJobs !== undefined) {
      this.policy.maxConcurrentJobs = clampInt(partialPolicy.maxConcurrentJobs, 1, 2, this.policy.maxConcurrentJobs);
    }
    if (typeof partialPolicy.acPowerOnly === 'boolean') {
      this.policy.acPowerOnly = partialPolicy.acPowerOnly;
    }
    if (typeof partialPolicy.idleOnly === 'boolean') {
      this.policy.idleOnly = partialPolicy.idleOnly;
    }
    if (partialPolicy.idleThresholdSeconds !== undefined) {
      this.policy.idleThresholdSeconds = clampInt(
        partialPolicy.idleThresholdSeconds,
        5,
        3600,
        this.policy.idleThresholdSeconds
      );
    }
    if (partialPolicy.maxRamMb !== undefined) {
      this.policy.maxRamMb = clampInt(partialPolicy.maxRamMb, 16, 4096, this.policy.maxRamMb);
    }
    if (partialPolicy.bandwidthCapMbps !== undefined) {
      this.policy.bandwidthCapMbps = clampFloat(partialPolicy.bandwidthCapMbps, 0.5, 100, this.policy.bandwidthCapMbps);
    }
    if (typeof partialPolicy.scheduleEnabled === 'boolean') {
      this.policy.scheduleEnabled = partialPolicy.scheduleEnabled;
    }
    if (Array.isArray(partialPolicy.allowedDays)) {
      this.policy.allowedDays = Array.from(
        new Set(
          partialPolicy.allowedDays
            .map((d) => Number(d))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        )
      ).sort();
    }
    if (partialPolicy.startHour !== undefined) {
      this.policy.startHour = clampInt(partialPolicy.startHour, 0, 23, this.policy.startHour);
    }
    if (partialPolicy.endHour !== undefined) {
      this.policy.endHour = clampInt(partialPolicy.endHour, 0, 23, this.policy.endHour);
    }
    if (partialPolicy.poolScope === 'PRIVATE' || partialPolicy.poolScope === 'TEAM' || partialPolicy.poolScope === 'PUBLIC') {
      this.policy.poolScope = partialPolicy.poolScope;
    }
    if (partialPolicy.maxJobTimeoutMs !== undefined) {
      this.policy.maxJobTimeoutMs = clampInt(partialPolicy.maxJobTimeoutMs, 1000, 15000, this.policy.maxJobTimeoutMs);
    }
  }

  setPolicy(partialPolicy = {}) {
    if (!partialPolicy || typeof partialPolicy !== 'object') {
      return { ok: false, status: 400, error: 'Invalid compute policy payload' };
    }

    this._applyPolicyFields(partialPolicy);
    this.bandwidthLimiter.setCapMbps(this.policy.bandwidthCapMbps);
    this._persistPolicy();

    if (!this.policy.enabled || this.policy.paused) {
      this.terminateAllActive('Compute contribution disabled or paused by policy');
    } else {
      this.evaluatePolicyGates();
    }

    return {
      ok: true,
      status: 200,
      policy: { ...this.policy },
      state: this.getState(),
    };
  }

  getActiveGatePause() {
    if (!this.policy.enabled) {
      return { blocked: true, status: 403, reasonCode: 'DISABLED', error: 'Compute contribution is OFF. Enable contribution in Resource Policies first.' };
    }
    if (this.policy.paused) {
      return { blocked: true, status: 403, reasonCode: 'PAUSED', error: 'Compute pool is paused. Resume or clear Emergency Stop before submitting jobs.' };
    }
    if (this.policy.acPowerOnly && this.isOnBatteryPower()) {
      return {
        blocked: true,
        status: 403,
        reasonCode: 'BATTERY_POWER',
        error: 'Paused: host is running on battery power (AC-power-only policy)',
      };
    }
    if (!this.isWithinAllowedSchedule()) {
      return {
        blocked: true,
        status: 403,
        reasonCode: 'OUTSIDE_SCHEDULE',
        error: `Paused: outside Allowed Hours schedule (${String(this.policy.startHour).padStart(2, '0')}:00–${String(this.policy.endHour).padStart(2, '0')}:00)`,
      };
    }
    if (this.governor && this.governor.isThrottled) {
      return {
        blocked: true,
        status: 429,
        reasonCode: 'GOVERNOR_THROTTLED',
        error: `Host system under load — Resource Governor paused background compute (${this.governor.throttleReason || 'CPU/RAM threshold exceeded'})`,
      };
    }
    if (this.governor && Number(this.governor.systemMemPercent) >= 95) {
      return {
        blocked: true,
        status: 429,
        reasonCode: 'GOVERNOR_THROTTLED',
        error: 'Host system RAM pressure >= 95% — paused compute dispatch',
      };
    }
    if (this.policy.idleOnly && this.getSystemIdleTime() < this.policy.idleThresholdSeconds) {
      return {
        blocked: true,
        deferrable: true,
        status: 425,
        reasonCode: 'USER_ACTIVE',
        error: `Paused: waiting for system idle threshold (${this.getSystemIdleTime()}s / ${this.policy.idleThresholdSeconds}s)`,
      };
    }
    return { blocked: false };
  }

  /**
   * Re-evaluate AC power, schedule, governor, and idle gates: terminates/pauses running jobs if unsafe,
   * or resumes queued jobs when gates clear.
   */
  evaluatePolicyGates() {
    const gate = this.getActiveGatePause();
    if (gate.blocked) {
      if (gate.reasonCode === 'BATTERY_POWER' || gate.reasonCode === 'OUTSIDE_SCHEDULE' || gate.reasonCode === 'GOVERNOR_THROTTLED') {
        // Stop active workers immediately if power/schedule/governor condition turns unsafe
        for (const [jobId, entry] of Array.from(this.activeWorkers.entries())) {
          if (!entry.settled) {
            entry.settled = true;
            if (entry.timer) clearTimeout(entry.timer);
            this.activeWorkers.delete(jobId);
            const job = this.jobs.find((j) => j.id === jobId);
            if (job) {
              job.status = 'CANCELLED';
              job.completedAt = new Date().toISOString();
              job.durationMs = job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : 0;
              job.error = gate.error;
              this._persistJob(job);
              this.resolveWaiters(job);
            }
            entry.worker.terminate().catch(() => {});
          }
        }
      }
      return gate;
    }

    this.scheduleNext();
    return gate;
  }

  onPowerStateChanged() {
    return this.evaluatePolicyGates();
  }

  submitJob({ workloadType, owner = 'local-owner', items, timeoutMs } = {}) {
    if (PROHIBITED_ABUSE_PATTERNS.some((re) => re.test(String(workloadType || '')))) {
      const msg = `Abuse Scanner Blocked '${String(workloadType)}': Hash cracking, brute-force, and mining workloads are strictly prohibited.`;
      this._recordRejection(workloadType, 'DISALLOWED_WORKLOAD', msg);
      return { ok: false, status: 400, reasonCode: 'DISALLOWED_WORKLOAD', error: msg };
    }

    if (!ALLOWED_COMPUTE_WORKLOADS.has(workloadType)) {
      const msg = `Workload '${String(workloadType)}' is not allowlisted. Allowed: ${Array.from(ALLOWED_COMPUTE_WORKLOADS).join(', ')}`;
      this._recordRejection(workloadType, 'DISALLOWED_WORKLOAD', msg);
      return { ok: false, status: 400, reasonCode: 'DISALLOWED_WORKLOAD', error: msg };
    }

    const gate = this.getActiveGatePause();
    if (gate.blocked && !gate.deferrable) {
      this._recordRejection(workloadType, gate.reasonCode, gate.error);
      return {
        ok: false,
        status: gate.status,
        reasonCode: gate.reasonCode,
        error: gate.error,
      };
    }

    // Workload-specific bounded payload validation
    let normalizedItems = items;
    if (workloadType === 'FILE_HASH_MANIFEST') {
      if (!Array.isArray(items) || items.length !== 1 || typeof items[0]?.directoryPath !== 'string' || !items[0].directoryPath.trim()) {
        return { ok: false, status: 400, error: 'FILE_HASH_MANIFEST requires a single validated directoryPath item' };
      }
      const targetDir = path.resolve(items[0].directoryPath.trim());
      if (!fs.existsSync(targetDir) || !fs.lstatSync(targetDir).isDirectory()) {
        return { ok: false, status: 400, error: 'FILE_HASH_MANIFEST target must be an existing regular directory' };
      }
      normalizedItems = [{ directoryPath: targetDir }];
    } else if (workloadType === 'LOG_PATTERN_SCAN') {
      if (!Array.isArray(items) || items.length < 1 || items.length > MAX_LOG_LINES_PER_JOB) {
        return { ok: false, status: 400, error: `LOG_PATTERN_SCAN items must contain 1 to ${MAX_LOG_LINES_PER_JOB} lines` };
      }
    } else if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS_PER_JOB) {
      return {
        ok: false,
        status: 400,
        error: `Job items must contain between 1 and ${MAX_ITEMS_PER_JOB} bounded entries`,
      };
    }

    let serializedSize = 0;
    let serializedRaw = '';
    try {
      serializedRaw = JSON.stringify(normalizedItems);
      serializedSize = Buffer.byteLength(serializedRaw, 'utf8');
    } catch (_) {
      return { ok: false, status: 400, error: 'Invalid JSON job items' };
    }

    if (PROHIBITED_ABUSE_PATTERNS.some((re) => re.test(serializedRaw))) {
      const msg = 'Abuse Scanner Blocked Payload: Job payload matched prohibited hash-cracking/brute-force indicators.';
      this._recordRejection(workloadType, 'DISALLOWED_WORKLOAD', msg);
      return { ok: false, status: 400, reasonCode: 'DISALLOWED_WORKLOAD', error: msg };
    }

    if (serializedSize > MAX_PAYLOAD_BYTES) {
      const msg = 'Compute job payload exceeds 64 KB cap';
      this._recordRejection(workloadType, 'PAYLOAD_TOO_LARGE', msg, { bytes: serializedSize });
      return { ok: false, status: 413, reasonCode: 'PAYLOAD_TOO_LARGE', error: msg };
    }

    const effectiveTimeout = timeoutMs !== undefined
      ? clampInt(timeoutMs, this.minTimeoutMs, Math.min(this.policy.maxJobTimeoutMs, 15000), this.policy.maxJobTimeoutMs)
      : this.policy.maxJobTimeoutMs;

    const job = {
      id: crypto.randomUUID(),
      workloadType,
      owner: typeof owner === 'string' ? owner.trim().slice(0, 64) || 'local-owner' : 'local-owner',
      itemCount: normalizedItems.length,
      payloadBytes: serializedSize,
      items: normalizedItems,
      timeoutMs: effectiveTimeout,
      status: 'QUEUED',
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      durationMs: null,
      cpuSeconds: null,
      batchDigest: null,
      digestVerified: false,
      result: null,
      error: gate.blocked && gate.deferrable ? gate.error : null,
    };

    if (gate.blocked && gate.deferrable) {
      this._recordRejection(workloadType, gate.reasonCode, `${gate.error} (Job queued until host is idle)`);
    }

    this.jobs.unshift(job);
    if (this.jobs.length > MAX_JOB_HISTORY) {
      this.jobs.length = MAX_JOB_HISTORY;
    }

    this._persistJob(job);
    this.scheduleNext();

    return {
      ok: true,
      status: 200,
      jobId: job.id,
      deferred: Boolean(gate.blocked && gate.deferrable),
      deferredReason: gate.blocked && gate.deferrable ? gate.error : null,
      job: this.sanitizeJob(job),
    };
  }

  retryJob(jobId) {
    const cleanId = typeof jobId === 'string' ? jobId.trim() : '';
    const prev = this.jobs.find((j) => j.id === cleanId);
    if (!prev) {
      return { ok: false, status: 404, error: 'Compute job not found for retry' };
    }
    if (!Array.isArray(prev.items) || prev.items.length === 0) {
      return { ok: false, status: 400, error: 'Original validated payload unavailable for retry' };
    }
    return this.submitJob({
      workloadType: prev.workloadType,
      owner: prev.owner,
      items: prev.items,
      timeoutMs: prev.timeoutMs,
    });
  }

  scheduleNext() {
    const gate = this.getActiveGatePause();
    if (gate.blocked) return;

    const caps = this.detectCapabilities();
    const maxConcurrency = Math.max(1, caps.allowedWorkerThreads);

    while (this.activeWorkers.size < maxConcurrency) {
      const queuedJobs = this.jobs.filter((j) => j.status === 'QUEUED');
      const nextJob = queuedJobs[queuedJobs.length - 1];
      if (!nextJob) break;
      nextJob.error = null;
      this.executeJob(nextJob);
    }
  }

  executeJob(job) {
    if (!job || job.status !== 'QUEUED') return;

    job.status = 'RUNNING';
    job.startedAt = new Date().toISOString();
    const startMs = Date.now();
    const startHr = process.hrtime.bigint();

    // Enforce maxRamMb directly via V8 resourceLimits on worker_threads
    const maxRam = clampInt(this.policy.maxRamMb, 16, 4096, 512);
    const maxOldGenerationSizeMb = Math.max(8, Math.round(maxRam * 0.75));
    const maxYoungGenerationSizeMb = Math.max(4, Math.min(64, Math.round(maxRam * 0.2)));
    const resourceLimits = {
      maxOldGenerationSizeMb,
      maxYoungGenerationSizeMb,
      stackSizeMb: 4,
    };

    const placeholderEntry = { worker: null, timer: null, settled: false, startHr };
    this.activeWorkers.set(job.id, placeholderEntry);

    const finalize = (nextStatus, payload = {}) => {
      if (placeholderEntry.settled) return;
      placeholderEntry.settled = true;
      if (placeholderEntry.timer) {
        clearTimeout(placeholderEntry.timer);
        placeholderEntry.timer = null;
      }
      this.activeWorkers.delete(job.id);

      const elapsedNs = Number(process.hrtime.bigint() - startHr);
      const cpuSeconds = Number(Math.max(0.001, elapsedNs / 1e9).toFixed(4));

      job.status = nextStatus;
      job.completedAt = new Date().toISOString();
      job.durationMs = Date.now() - startMs;
      job.cpuSeconds = cpuSeconds;
      if (payload.result !== undefined) job.result = payload.result;
      if (payload.batchDigest !== undefined) job.batchDigest = payload.batchDigest;
      if (payload.digestVerified !== undefined) job.digestVerified = payload.digestVerified;
      if (payload.error !== undefined) job.error = payload.error;

      this._persistJob(job);
      this.resolveWaiters(job);
      this.scheduleNext();
    };

    const spawnWorker = () => {
      if (placeholderEntry.settled || job.status !== 'RUNNING') return;

      const gateAfterWait = this.getActiveGatePause();
      if (gateAfterWait.blocked) {
        finalize('CANCELLED', { error: gateAfterWait.error });
        return;
      }

      let worker;
      try {
        worker = new Worker(this.workerScriptPath, {
          workerData: {
            workloadType: job.workloadType,
            items: job.items,
          },
          resourceLimits,
        });
      } catch (err) {
        finalize('FAILED', { error: String(err && err.message ? err.message : err) });
        return;
      }

      placeholderEntry.worker = worker;

      placeholderEntry.timer = setTimeout(() => {
        if (placeholderEntry.settled) return;
        finalize('TIMED_OUT', {
          error: `Worker exceeded ${job.timeoutMs}ms timeout and was terminated`,
        });
        worker.terminate().catch(() => {});
      }, job.timeoutMs);

      worker.on('message', async (msg) => {
        if (placeholderEntry.settled) return;
        if (!msg || !msg.ok) {
          finalize('FAILED', {
            error: (msg && msg.error) || 'Worker execution failed',
          });
          return;
        }

        const result = msg.result;
        const expectedDigest = result && Array.isArray(result.items) ? sha256HexJson(result.items) : null;
        const validDigest = Boolean(
          result &&
          typeof result.batchDigest === 'string' &&
          expectedDigest &&
          result.batchDigest === expectedDigest
        );

        if (!validDigest) {
          finalize('FAILED', {
            error: 'Output batch digest SHA-256 verification failed',
          });
          return;
        }

        const outBytes = Buffer.byteLength(JSON.stringify(result), 'utf8');
        if (!this.bandwidthLimiter.tryAcquireSync(outBytes)) {
          try {
            await this.bandwidthLimiter.acquire(outBytes);
          } catch (_) {}
        }

        if (placeholderEntry.settled) return;

        finalize('COMPLETED', {
          result,
          batchDigest: result.batchDigest,
          digestVerified: true,
          error: null,
        });

        const threadWeight = Number(Math.max(0.2, this.policy.maxCpuPercent / 50).toFixed(2));
        const creditsEarned = Number(Math.max(0.01, job.cpuSeconds * threadWeight).toFixed(4));

        const creditEntry = {
          id: crypto.randomUUID(),
          jobId: job.id,
          owner: job.owner,
          workloadType: job.workloadType,
          creditsEarned,
          cpuSeconds: job.cpuSeconds,
          threadWeight,
          poolScope: this.policy.poolScope || 'PRIVATE',
          timestamp: new Date().toISOString(),
        };
        this.creditsLedger.unshift(creditEntry);
        if (this.creditsLedger.length > MAX_JOB_HISTORY) {
          this.creditsLedger.length = MAX_JOB_HISTORY;
        }
        this._persistCredit(creditEntry);
      });

      worker.on('error', (err) => {
        const msg = String(err && err.message ? err.message : err);
        const isOom = err?.code === 'ERR_WORKER_OUT_OF_MEMORY' || /out of memory/i.test(msg);
        finalize('FAILED', {
          error: isOom
            ? `Worker exceeded maxRamMb limit (${this.policy.maxRamMb} MB) [ERR_WORKER_OUT_OF_MEMORY]`
            : msg,
        });
      });

      worker.on('exit', (code) => {
        if (placeholderEntry.settled) return;
        finalize('FAILED', {
          error: `Worker exited unexpectedly with code ${code}`,
        });
      });
    };

    if (this.bandwidthLimiter.tryAcquireSync(job.payloadBytes || 0)) {
      spawnWorker();
    } else {
      this.bandwidthLimiter.acquire(job.payloadBytes || 0).catch(() => {}).finally(() => {
        spawnWorker();
      });
    }
  }

  resolveWaiters(job) {
    const waiters = this.jobWaiters.get(job.id);
    if (!waiters || waiters.length === 0) return;
    this.jobWaiters.delete(job.id);
    const snapshot = this.sanitizeJob(job);
    waiters.forEach((resolve) => resolve(snapshot));
  }

  waitForJob(jobId) {
    const job = this.jobs.find((j) => j.id === jobId);
    if (!job) {
      return Promise.resolve(null);
    }
    if (job.status !== 'QUEUED' && job.status !== 'RUNNING') {
      return Promise.resolve(this.sanitizeJob(job));
    }
    return new Promise((resolve) => {
      const list = this.jobWaiters.get(jobId) || [];
      list.push(resolve);
      this.jobWaiters.set(jobId, list);
    });
  }

  terminateAllActive(reason = 'Terminated') {
    let terminatedCount = 0;

    for (const [jobId, entry] of Array.from(this.activeWorkers.entries())) {
      if (!entry.settled) {
        entry.settled = true;
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        this.activeWorkers.delete(jobId);
        const job = this.jobs.find((j) => j.id === jobId);
        if (job) {
          job.status = 'CANCELLED';
          job.completedAt = new Date().toISOString();
          job.durationMs = job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : 0;
          job.error = reason;
          this._persistJob(job);
          this.resolveWaiters(job);
        }
        if (entry.worker) entry.worker.terminate().catch(() => {});
        terminatedCount += 1;
      }
    }

    for (const job of this.jobs) {
      if (job.status === 'QUEUED') {
        job.status = 'CANCELLED';
        job.completedAt = new Date().toISOString();
        job.error = reason;
        this._persistJob(job);
        this.resolveWaiters(job);
        terminatedCount += 1;
      }
    }

    return terminatedCount;
  }

  cancelJob(jobId) {
    const cleanId = typeof jobId === 'string' ? jobId.trim() : '';
    const job = this.jobs.find((j) => j.id === cleanId);
    if (!job) {
      return { ok: false, status: 404, error: 'Compute job not found' };
    }

    if (job.status === 'QUEUED') {
      job.status = 'CANCELLED';
      job.completedAt = new Date().toISOString();
      job.error = 'Cancelled by user';
      this._persistJob(job);
      this.resolveWaiters(job);
      return { ok: true, status: 200, job: this.sanitizeJob(job), state: this.getState() };
    }

    const activeEntry = this.activeWorkers.get(cleanId);
    if (activeEntry && !activeEntry.settled) {
      activeEntry.settled = true;
      if (activeEntry.timer) {
        clearTimeout(activeEntry.timer);
        activeEntry.timer = null;
      }
      this.activeWorkers.delete(cleanId);
      job.status = 'CANCELLED';
      job.completedAt = new Date().toISOString();
      job.durationMs = job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : 0;
      job.error = 'Cancelled by user';
      this._persistJob(job);
      if (activeEntry.worker) activeEntry.worker.terminate().catch(() => {});
      this.resolveWaiters(job);
      this.scheduleNext();
      return { ok: true, status: 200, job: this.sanitizeJob(job), state: this.getState() };
    }

    return { ok: true, status: 200, job: this.sanitizeJob(job), state: this.getState() };
  }

  emergencyStop() {
    this.policy.paused = true;
    this._persistPolicy();
    const terminatedCount = this.terminateAllActive('Emergency stop triggered by user');
    return {
      ok: true,
      status: 200,
      terminatedCount,
      state: this.getState(),
    };
  }

  sanitizeJob(job) {
    return {
      id: job.id,
      workloadType: job.workloadType,
      owner: job.owner,
      itemCount: job.itemCount,
      timeoutMs: job.timeoutMs,
      status: job.status,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      durationMs: job.durationMs,
      cpuSeconds: job.cpuSeconds ?? null,
      batchDigest: job.batchDigest,
      digestVerified: job.digestVerified,
      canRetry: Array.isArray(job.items) && job.items.length > 0,
      result: job.result,
      error: job.error,
    };
  }

  getState() {
    const capabilities = this.detectCapabilities();
    const workers = Array.from(this.activeWorkers.entries()).map(([jobId, entry]) => ({
      jobId,
      threadId: entry.worker ? entry.worker.threadId : null,
      status: 'RUNNING',
    }));

    const completed = this.jobs.filter((j) => j.status === 'COMPLETED').length;
    const cancelled = this.jobs.filter((j) => j.status === 'CANCELLED').length;
    const timedOut = this.jobs.filter((j) => j.status === 'TIMED_OUT').length;
    const failed = this.jobs.filter((j) => j.status === 'FAILED').length;
    const queued = this.jobs.filter((j) => j.status === 'QUEUED').length;

    const gate = this.getActiveGatePause();
    let poolStatus = 'READY';
    let pauseReason = null;
    if (!this.policy.enabled) {
      poolStatus = 'DISABLED';
    } else if (this.policy.paused) {
      poolStatus = 'PAUSED';
      pauseReason = gate.error;
    } else if (gate.reasonCode === 'GOVERNOR_THROTTLED') {
      poolStatus = 'THROTTLED';
      pauseReason = gate.error;
    } else if (gate.blocked) {
      poolStatus = 'PAUSED';
      pauseReason = gate.error;
    } else if (workers.length > 0) {
      poolStatus = 'COMPUTING';
    } else {
      poolStatus = 'READY';
    }

    const totalCredits = Number(
      this.creditsLedger.reduce((sum, entry) => sum + (Number(entry.creditsEarned) || 0), 0).toFixed(4)
    );
    const totalCpuSeconds = Number(
      this.creditsLedger.reduce((sum, entry) => sum + (Number(entry.cpuSeconds) || 0), 0).toFixed(4)
    );

    return {
      poolStatus,
      pauseReason,
      policy: { ...this.policy },
      governorThrottled: Boolean(this.governor && this.governor.isThrottled),
      governorMode: this.governor ? this.governor.mode : 'NORMAL',
      bandwidthStats: {
        capMbps: this.bandwidthLimiter.capMbps,
        totalBytesTransferred: this.bandwidthLimiter.totalBytesTransferred,
        lastThrottleDelayMs: this.bandwidthLimiter.lastThrottleDelayMs,
      },
      capabilities,
      workers,
      jobs: this.jobs.map((j) => this.sanitizeJob(j)),
      creditsTotal: totalCredits,
      totalCpuSeconds,
      creditsLedger: this.creditsLedger.slice(0, 30),
      rejectedReasons: this.rejectedReasons.slice(0, 25),
      stats: {
        total: this.jobs.length,
        activeWorkers: workers.length,
        queued,
        completed,
        cancelled,
        timedOut,
        failed,
      },
    };
  }
}

const computePoolManager = new ComputePoolManager();

module.exports = {
  ComputePoolManager,
  BandwidthLimiter,
  computePoolManager,
  ALLOWED_COMPUTE_WORKLOADS,
  MAX_ITEMS_PER_JOB,
  MAX_LOG_LINES_PER_JOB,
  MAX_PAYLOAD_BYTES,
  MAX_JOB_HISTORY,
};
