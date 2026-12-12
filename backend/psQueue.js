const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

/**
 * Bounded concurrency queue + TTL cache for PowerShell / OS inspection commands.
 * Prevents simultaneous PowerShell subprocess bursts from saturating CPU/RAM.
 */
class OsCommandQueue {
  constructor(maxConcurrent = 2) {
    this.maxConcurrent = Math.max(1, Number(maxConcurrent) || 2);
    this.active = 0;
    this.queue = [];
    this.cache = new Map();
    this.inFlight = new Map();
    this.stats = {
      executed: 0,
      cacheHits: 0,
      maxObservedConcurrent: 0,
    };
  }

  _acquire() {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      if (this.active > this.stats.maxObservedConcurrent) {
        this.stats.maxObservedConcurrent = this.active;
      }
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(resolve);
    });
  }

  _release() {
    const next = this.queue.shift();
    if (next) {
      if (this.active > this.stats.maxObservedConcurrent) {
        this.stats.maxObservedConcurrent = this.active;
      }
      next();
    } else {
      this.active = Math.max(0, this.active - 1);
    }
  }

  async run(fn) {
    await this._acquire();
    this.stats.executed += 1;
    try {
      return await fn();
    } finally {
      this._release();
    }
  }

  async cached(key, ttlMs, fn) {
    const now = Date.now();
    if (key && ttlMs > 0) {
      const hit = this.cache.get(key);
      if (hit && now - hit.storedAt < ttlMs) {
        this.stats.cacheHits += 1;
        return hit.value;
      }
    }

    if (key && this.inFlight.has(key)) {
      return this.inFlight.get(key);
    }

    const work = this.run(fn)
      .then((value) => {
        if (key && ttlMs > 0) {
          this.cache.set(key, { value, storedAt: Date.now() });
          if (this.cache.size > 128) {
            const firstKey = this.cache.keys().next().value;
            if (firstKey !== undefined) this.cache.delete(firstKey);
          }
        }
        return value;
      })
      .finally(() => {
        if (key) this.inFlight.delete(key);
      });

    if (key) this.inFlight.set(key, work);
    return work;
  }

  invalidate(prefix = '') {
    if (!prefix) {
      this.cache.clear();
      return;
    }
    for (const key of this.cache.keys()) {
      if (String(key).startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  getStats() {
    return {
      maxConcurrent: this.maxConcurrent,
      active: this.active,
      queued: this.queue.length,
      cacheSize: this.cache.size,
      ...this.stats,
    };
  }
}

const psQueue = new OsCommandQueue(2);

/**
 * Execute a PowerShell snippet through the global concurrency queue (with optional TTL cache).
 */
async function runQueuedPs(psScript, { timeoutMs = 4500, cacheKey = null, ttlMs = 0, env = null } = {}) {
  return psQueue.cached(cacheKey, ttlMs, async () => {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: env ? { ...process.env, ...env } : process.env,
      }
    );
    return String(stdout || '');
  });
}

async function runQueuedPsJson(psScript, opts = {}) {
  const stdout = await runQueuedPs(psScript, opts);
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  return Array.isArray(parsed) ? parsed : [parsed];
}

module.exports = {
  OsCommandQueue,
  psQueue,
  runQueuedPs,
  runQueuedPsJson,
};
