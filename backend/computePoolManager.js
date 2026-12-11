const { Worker } = require('worker_threads');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { resourceGovernor } = require('./resourceGovernor');
const { persistenceStore } = require('./persistenceStore');

const ALLOWED_COMPUTE_WORKLOADS = Object.freeze(
  new Set(['SHA256_BATCH_VERIFY', 'ENTROPY_INDICATOR_SCAN'])
);
const PROHIBITED_ABUSE_PATTERNS = [/crack/i, /brute[_-]?force/i, /wordlist/i, /miner/i, /stratum/i];
const MAX_JOB_HISTORY = 100;
const MAX_ITEMS_PER_JOB = 50;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const WORKER_SCRIPT_PATH = path.join(__dirname, 'computeWorkerThread.js');

function clampInt(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

class ComputePoolManager {
  constructor(options = {}) {
    this.governor = options.governor || resourceGovernor;
    this.persistence = options.persistence !== undefined ? options.persistence : persistenceStore;
    this.workerScriptPath = options.workerScriptPath || WORKER_SCRIPT_PATH;
    this.minTimeoutMs = Number.isFinite(Number(options.minTimeoutMs))
      ? Math.max(1, Number(options.minTimeoutMs))
      : 5;

    // Default opt-in contribution MUST be false (OFF)
    this.policy = {
      enabled: false,
      paused: false,
      maxCpuPercent: 50,
      maxConcurrentJobs: 1,
      acPowerOnly: true,
      idleOnly: false,
      maxRamMb: 512,
      bandwidthCapMbps: 25,
      poolScope: 'PRIVATE',
      maxJobTimeoutMs: 10000
    };

    this.jobs = [];
    this.creditsLedger = [];
    this.activeWorkers = new Map(); // jobId -> { worker, timer, settled }
    this.jobWaiters = new Map(); // jobId -> Array<resolve>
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

  async loadFromPersistence() {
    if (!this.persistence || !this.persistence.isReady()) return;
    const savedJobs = await this.persistence.listComputeJobs(MAX_JOB_HISTORY);
    const savedCredits = await this.persistence.listCreditLedger(MAX_JOB_HISTORY);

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
  }

  clearInMemoryHistory() {
    this.terminateAllActive('Cleared by user data wipe');
    this.jobs = [];
    this.creditsLedger = [];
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
      gpu: {
        available: false,
        label: 'GPU COMPUTE UNAVAILABLE',
        reason: 'No supported CUDA/ROCm/OpenCL worker runtime configured (CPU worker mode active)'
      }
    };
  }

  setPolicy(partialPolicy = {}) {
    if (!partialPolicy || typeof partialPolicy !== 'object') {
      return { ok: false, status: 400, error: 'Invalid compute policy payload' };
    }

    if (typeof partialPolicy.enabled === 'boolean') {
      this.policy.enabled = partialPolicy.enabled;
    }
    if (typeof partialPolicy.paused === 'boolean') {
      this.policy.paused = partialPolicy.paused;
    }
    if (partialPolicy.maxCpuPercent !== undefined) {
      this.policy.maxCpuPercent = clampInt(
        partialPolicy.maxCpuPercent,
        10,
        80,
        this.policy.maxCpuPercent
      );
    }
    if (partialPolicy.maxConcurrentJobs !== undefined) {
      this.policy.maxConcurrentJobs = clampInt(
        partialPolicy.maxConcurrentJobs,
        1,
        2,
        this.policy.maxConcurrentJobs
      );
    }
    if (typeof partialPolicy.acPowerOnly === 'boolean') {
      this.policy.acPowerOnly = partialPolicy.acPowerOnly;
    }
    if (typeof partialPolicy.idleOnly === 'boolean') {
      this.policy.idleOnly = partialPolicy.idleOnly;
    }
    if (partialPolicy.maxRamMb !== undefined) {
      this.policy.maxRamMb = clampInt(partialPolicy.maxRamMb, 128, 4096, this.policy.maxRamMb);
    }
    if (partialPolicy.bandwidthCapMbps !== undefined) {
      this.policy.bandwidthCapMbps = clampInt(partialPolicy.bandwidthCapMbps, 5, 500, this.policy.bandwidthCapMbps);
    }
    if (partialPolicy.poolScope === 'PRIVATE' || partialPolicy.poolScope === 'TEAM' || partialPolicy.poolScope === 'PUBLIC') {
      this.policy.poolScope = partialPolicy.poolScope;
    }
    if (partialPolicy.maxJobTimeoutMs !== undefined) {
      this.policy.maxJobTimeoutMs = clampInt(
        partialPolicy.maxJobTimeoutMs,
        1000,
        15000,
        this.policy.maxJobTimeoutMs
      );
    }

    // Disabling or pausing terminates active workers immediately
    if (!this.policy.enabled || this.policy.paused) {
      this.terminateAllActive('Compute contribution disabled or paused by policy');
    } else {
      this.scheduleNext();
    }

    return {
      ok: true,
      status: 200,
      policy: { ...this.policy },
      state: this.getState()
    };
  }

  submitJob({ workloadType, owner = 'local-owner', items, timeoutMs } = {}) {
    if (PROHIBITED_ABUSE_PATTERNS.some((re) => re.test(String(workloadType || '')))) {
      return {
        ok: false,
        status: 400,
        error: `Abuse Scanner Blocked '${String(workloadType)}': Hash cracking, brute-force, and mining workloads are strictly prohibited.`
      };
    }

    if (!ALLOWED_COMPUTE_WORKLOADS.has(workloadType)) {
      return {
        ok: false,
        status: 400,
        error: `Workload '${String(workloadType)}' is not allowlisted. Allowed: SHA256_BATCH_VERIFY, ENTROPY_INDICATOR_SCAN`
      };
    }

    if (!this.policy.enabled || this.policy.paused) {
      return {
        ok: false,
        status: 403,
        error: !this.policy.enabled
          ? 'Compute contribution is OFF. Enable contribution in Resource Policies first.'
          : 'Compute pool is paused. Resume or clear Emergency Stop before submitting jobs.'
      };
    }

    if (this.governor && this.governor.isThrottled) {
      return {
        ok: false,
        status: 429,
        error: `Host system under load — Resource Governor paused background compute (${this.governor.throttleReason || 'CPU/RAM threshold exceeded'})`
      };
    }

    if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS_PER_JOB) {
      return {
        ok: false,
        status: 400,
        error: `Job items must contain between 1 and ${MAX_ITEMS_PER_JOB} bounded entries`
      };
    }

    let serializedSize = 0;
    let serializedRaw = '';
    try {
      serializedRaw = JSON.stringify(items);
      serializedSize = Buffer.byteLength(serializedRaw, 'utf8');
    } catch (_) {
      return { ok: false, status: 400, error: 'Invalid JSON job items' };
    }

    if (PROHIBITED_ABUSE_PATTERNS.some((re) => re.test(serializedRaw))) {
      return {
        ok: false,
        status: 400,
        error: 'Abuse Scanner Blocked Payload: Job payload matched prohibited hash-cracking/brute-force indicators.'
      };
    }

    if (serializedSize > MAX_PAYLOAD_BYTES) {
      return {
        ok: false,
        status: 413,
        error: 'Compute job payload exceeds 64 KB cap'
      };
    }

    const effectiveTimeout = timeoutMs !== undefined
      ? clampInt(timeoutMs, this.minTimeoutMs, Math.min(this.policy.maxJobTimeoutMs, 15000), this.policy.maxJobTimeoutMs)
      : this.policy.maxJobTimeoutMs;

    const job = {
      id: crypto.randomUUID(),
      workloadType,
      owner: typeof owner === 'string' ? owner.trim().slice(0, 64) || 'local-owner' : 'local-owner',
      itemCount: items.length,
      items,
      timeoutMs: effectiveTimeout,
      status: 'QUEUED',
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      durationMs: null,
      batchDigest: null,
      digestVerified: false,
      result: null,
      error: null
    };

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
      job: this.sanitizeJob(job)
    };
  }

  scheduleNext() {
    if (!this.policy.enabled || this.policy.paused) return;
    if (this.governor && this.governor.isThrottled) return;

    const caps = this.detectCapabilities();
    const maxConcurrency = Math.max(1, caps.allowedWorkerThreads);

    while (this.activeWorkers.size < maxConcurrency) {
      // Oldest queued job first
      const queuedJobs = this.jobs.filter((j) => j.status === 'QUEUED');
      const nextJob = queuedJobs[queuedJobs.length - 1];
      if (!nextJob) break;
      this.executeJob(nextJob);
    }
  }

  executeJob(job) {
    if (!job || job.status !== 'QUEUED') return;

    job.status = 'RUNNING';
    job.startedAt = new Date().toISOString();
    const startMs = Date.now();

    let worker;
    try {
      worker = new Worker(this.workerScriptPath, {
        workerData: {
          workloadType: job.workloadType,
          items: job.items
        }
      });
    } catch (err) {
      job.status = 'FAILED';
      job.completedAt = new Date().toISOString();
      job.durationMs = Date.now() - startMs;
      job.error = String(err && err.message ? err.message : err);
      this.resolveWaiters(job);
      return;
    }

    const activeEntry = { worker, timer: null, settled: false };
    this.activeWorkers.set(job.id, activeEntry);

    const finalize = (nextStatus, payload = {}) => {
      if (activeEntry.settled) return;
      activeEntry.settled = true;
      if (activeEntry.timer) {
        clearTimeout(activeEntry.timer);
        activeEntry.timer = null;
      }
      this.activeWorkers.delete(job.id);

      job.status = nextStatus;
      job.completedAt = new Date().toISOString();
      job.durationMs = Date.now() - startMs;
      if (payload.result !== undefined) job.result = payload.result;
      if (payload.batchDigest !== undefined) job.batchDigest = payload.batchDigest;
      if (payload.digestVerified !== undefined) job.digestVerified = payload.digestVerified;
      if (payload.error !== undefined) job.error = payload.error;

      this._persistJob(job);
      this.resolveWaiters(job);
      this.scheduleNext();
    };

    activeEntry.timer = setTimeout(() => {
      if (activeEntry.settled) return;
      finalize('TIMED_OUT', {
        error: `Worker exceeded ${job.timeoutMs}ms timeout and was terminated`
      });
      worker.terminate().catch(() => {});
    }, job.timeoutMs);

    worker.on('message', (msg) => {
      if (activeEntry.settled) return;
      if (!msg || !msg.ok) {
        finalize('FAILED', {
          error: (msg && msg.error) || 'Worker execution failed'
        });
        return;
      }

      const result = msg.result;
      const validDigest =
        result &&
        typeof result.batchDigest === 'string' &&
        /^[a-f0-9]{64}$/.test(result.batchDigest);

      if (!validDigest) {
        finalize('FAILED', {
          error: 'Output batch digest verification failed'
        });
        return;
      }

      finalize('COMPLETED', {
        result,
        batchDigest: result.batchDigest,
        digestVerified: true,
        error: null
      });
      const creditEntry = {
        id: crypto.randomUUID(),
        jobId: job.id,
        owner: job.owner,
        workloadType: job.workloadType,
        creditsEarned: 10 + job.itemCount * 2,
        poolScope: this.policy.poolScope || 'PRIVATE',
        timestamp: new Date().toISOString()
      };
      this.creditsLedger.unshift(creditEntry);
      if (this.creditsLedger.length > MAX_JOB_HISTORY) {
        this.creditsLedger.length = MAX_JOB_HISTORY;
      }
      this._persistCredit(creditEntry);
    });

    worker.on('error', (err) => {
      finalize('FAILED', {
        error: String(err && err.message ? err.message : err)
      });
    });

    worker.on('exit', (code) => {
      if (activeEntry.settled) return;
      finalize(code === 0 ? 'FAILED' : 'FAILED', {
        error: `Worker exited unexpectedly with code ${code}`
      });
    });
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
        entry.worker.terminate().catch(() => {});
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
      activeEntry.worker.terminate().catch(() => {});
      this.resolveWaiters(job);
      this.scheduleNext();
      return { ok: true, status: 200, job: this.sanitizeJob(job), state: this.getState() };
    }

    return { ok: true, status: 200, job: this.sanitizeJob(job), state: this.getState() };
  }

  emergencyStop() {
    this.policy.paused = true;
    const terminatedCount = this.terminateAllActive('Emergency stop triggered by user');
    return {
      ok: true,
      status: 200,
      terminatedCount,
      state: this.getState()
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
      batchDigest: job.batchDigest,
      digestVerified: job.digestVerified,
      result: job.result,
      error: job.error
    };
  }

  getState() {
    const capabilities = this.detectCapabilities();
    const workers = Array.from(this.activeWorkers.entries()).map(([jobId, entry]) => ({
      jobId,
      threadId: entry.worker ? entry.worker.threadId : null,
      status: 'RUNNING'
    }));

    const completed = this.jobs.filter((j) => j.status === 'COMPLETED').length;
    const cancelled = this.jobs.filter((j) => j.status === 'CANCELLED').length;
    const timedOut = this.jobs.filter((j) => j.status === 'TIMED_OUT').length;
    const failed = this.jobs.filter((j) => j.status === 'FAILED').length;
    const queued = this.jobs.filter((j) => j.status === 'QUEUED').length;

    let poolStatus = 'DISABLED';
    if (!this.policy.enabled) {
      poolStatus = 'DISABLED';
    } else if (this.policy.paused) {
      poolStatus = 'PAUSED';
    } else if (this.governor && this.governor.isThrottled) {
      poolStatus = 'THROTTLED';
    } else if (workers.length > 0) {
      poolStatus = 'COMPUTING';
    } else {
      poolStatus = 'READY';
    }

    const totalCredits = this.creditsLedger.reduce((sum, entry) => sum + (entry.creditsEarned || 0), 0);

    return {
      poolStatus,
      policy: { ...this.policy },
      governorThrottled: Boolean(this.governor && this.governor.isThrottled),
      governorMode: this.governor ? this.governor.mode : 'NORMAL',
      capabilities,
      workers,
      jobs: this.jobs.map((j) => this.sanitizeJob(j)),
      creditsTotal: totalCredits,
      creditsLedger: this.creditsLedger.slice(0, 20),
      stats: {
        total: this.jobs.length,
        activeWorkers: workers.length,
        queued,
        completed,
        cancelled,
        timedOut,
        failed
      }
    };
  }
}

const computePoolManager = new ComputePoolManager();

module.exports = {
  ComputePoolManager,
  computePoolManager,
  ALLOWED_COMPUTE_WORKLOADS,
  MAX_ITEMS_PER_JOB,
  MAX_PAYLOAD_BYTES,
  MAX_JOB_HISTORY
};
