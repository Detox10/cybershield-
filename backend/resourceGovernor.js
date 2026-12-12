const os = require('os');

class ResourceGovernor {
  constructor(options = {}) {
    this.app = null; // Injected Electron app reference for getAppMetrics()
    
    // Operating modes: 'NORMAL' | 'BALANCED' | 'LOW_RESOURCE'
    this.mode = options.mode || 'NORMAL';
    
    // Configurable thresholds
    this.cpuThreshold = Number(options.cpuThreshold) || 70; // System CPU threshold % (default 70%)
    this.processCpuBudget = Number(options.processCpuBudget) || 15; // CyberShield process soft target %
    this.memThreshold = Number(options.memThreshold) || 95; // System RAM pressure threshold %
    this.userMaxConcurrentScans = Number(options.maxConcurrentScans) || 2;
    
    // Current runtime metrics
    this.systemCpuPercent = 0;
    this.systemMemPercent = 0;
    this.processCpuPercent = 0;
    this.processMemMb = 0;
    this.processTreeCount = 1;
    
    // Governor states
    this.isThrottled = false;
    this.isProcessThrottled = false;
    this.systemLoadWarning = false;
    this.throttleReason = '';
    
    // Hysteresis counters
    this.overloadConsecutiveSamples = 0;
    this.recoveryConsecutiveSamples = 0;
    this.hysteresisMargin = 5; // System CPU must fall below (cpuThreshold - 5)% to recover
    
    // Concurrency controls
    this.activeScans = 0;
    this.scanWaiters = [];
    
    // Process CPU tracking state (fallback when app.getAppMetrics is not available)
    this.lastProcessUsage = process.cpuUsage();
    this.lastProcessTime = Date.now();
    
    // System CPU tracking state
    this.lastCpus = os.cpus();
    this.lastCpuSampleTime = Date.now();
    
    // Audit / event log (bounded to last 50 entries)
    this.history = [];
    
    // Base and throttled intervals
    this.updateIntervalProfiles();
  }

  setElectronApp(electronApp) {
    this.app = electronApp;
  }

  updateIntervalProfiles() {
    if (this.mode === 'LOW_RESOURCE') {
      this.baseIntervals = {
        cpuRam: 5000,
        disk: 25000,
        processes: 15000,
        network: 12000,
        networkRate: 4000,
        diagnostics: 60000
      };
      this.throttledIntervals = {
        cpuRam: 8000,
        disk: 40000,
        processes: 25000,
        network: 20000,
        networkRate: 8000,
        diagnostics: 120000
      };
      this.maxConcurrentScans = 1;
    } else if (this.mode === 'BALANCED') {
      this.baseIntervals = {
        cpuRam: 3000,
        disk: 15000,
        processes: 10000,
        network: 8000,
        networkRate: 3000,
        diagnostics: 45000
      };
      this.throttledIntervals = {
        cpuRam: 6000,
        disk: 30000,
        processes: 20000,
        network: 15000,
        networkRate: 6000,
        diagnostics: 90000
      };
      this.maxConcurrentScans = Math.min(2, this.userMaxConcurrentScans);
    } else {
      // NORMAL mode
      this.baseIntervals = {
        cpuRam: 2000,
        disk: 10000,
        processes: 8000,
        network: 6000,
        networkRate: 2000,
        diagnostics: 30000
      };
      this.throttledIntervals = {
        cpuRam: 4000,
        disk: 20000,
        processes: 15000,
        network: 12000,
        networkRate: 4000,
        diagnostics: 60000
      };
      this.maxConcurrentScans = this.userMaxConcurrentScans;
    }
  }

  setMode(newMode) {
    const validModes = ['NORMAL', 'BALANCED', 'LOW_RESOURCE'];
    if (validModes.includes(newMode)) {
      this.mode = newMode;
      this.updateIntervalProfiles();
      this.logEvent('CONFIG_CHANGE', `Operating mode set to ${this.mode}`);
      return { success: true, mode: this.mode };
    }
    return { success: false, error: 'Invalid mode. Use NORMAL, BALANCED, or LOW_RESOURCE.' };
  }

  setCpuThreshold(threshold) {
    const val = Number(threshold);
    if (!isNaN(val) && val >= 10 && val <= 95) {
      this.cpuThreshold = Math.round(val);
      this.logEvent('CONFIG_CHANGE', `System CPU threshold set to ${this.cpuThreshold}%`);
      return { success: true, threshold: this.cpuThreshold };
    }
    return { success: false, error: 'Threshold must be between 10 and 95%' };
  }

  setProcessCpuBudget(budget) {
    const val = Number(budget);
    if (!isNaN(val) && val >= 3 && val <= 50) {
      this.processCpuBudget = Math.round(val);
      this.logEvent('CONFIG_CHANGE', `CyberShield process CPU soft budget set to ${this.processCpuBudget}%`);
      return { success: true, processCpuBudget: this.processCpuBudget };
    }
    return { success: false, error: 'Budget must be between 3 and 50%' };
  }

  setMemThreshold(threshold) {
    const val = Number(threshold);
    if (!isNaN(val) && val >= 60 && val <= 98) {
      this.memThreshold = Math.round(val);
      this.logEvent('CONFIG_CHANGE', `System RAM threshold set to ${this.memThreshold}%`);
      return { success: true, memThreshold: this.memThreshold };
    }
    return { success: false, error: 'Threshold must be between 60 and 98%' };
  }

  setMaxConcurrentScans(concurrency) {
    const val = Number(concurrency);
    if (!isNaN(val) && val >= 1 && val <= 4) {
      this.userMaxConcurrentScans = Math.round(val);
      this.updateIntervalProfiles();
      this.logEvent('CONFIG_CHANGE', `Max concurrent scans set to ${this.userMaxConcurrentScans}`);
      return { success: true, maxConcurrentScans: this.userMaxConcurrentScans };
    }
    return { success: false, error: 'Concurrency must be between 1 and 4' };
  }

  updatePreferences(prefs = {}) {
    if (prefs.mode) this.setMode(prefs.mode);
    if (prefs.cpuThreshold !== undefined) this.setCpuThreshold(prefs.cpuThreshold);
    if (prefs.processCpuBudget !== undefined) this.setProcessCpuBudget(prefs.processCpuBudget);
    if (prefs.memThreshold !== undefined) this.setMemThreshold(prefs.memThreshold);
    if (prefs.maxConcurrentScans !== undefined) this.setMaxConcurrentScans(prefs.maxConcurrentScans);
    return this.getStatus();
  }

  /**
   * Sample metrics for both host system and CyberShield process tree
   */
  sampleMetrics() {
    const now = Date.now();
    const elapsedProcessMs = Math.max(1, now - this.lastProcessTime);
    
    // 1. Process Tree CPU & Memory Measurement
    let measuredProcCpu = 0;
    let measuredProcMemBytes = 0;
    let procCount = 1;

    if (this.app && typeof this.app.getAppMetrics === 'function') {
      try {
        const metrics = this.app.getAppMetrics();
        if (Array.isArray(metrics) && metrics.length > 0) {
          procCount = metrics.length;
          let totalCpu = 0;
          let totalMem = 0;
          metrics.forEach(m => {
            totalCpu += (m.cpu?.percentCPUUsage || 0);
            totalMem += (m.memory?.workingSetSize ? m.memory.workingSetSize * 1024 : 0);
          });
          measuredProcCpu = totalCpu;
          measuredProcMemBytes = totalMem;
        }
      } catch (_) {}
    }

    if (measuredProcCpu === 0 && measuredProcMemBytes === 0) {
      // Fallback: Node.js process APIs for main process
      const procDiff = process.cpuUsage(this.lastProcessUsage);
      const coreCount = os.cpus().length || 1;
      const procCpuUsagePercent = ((procDiff.user + procDiff.system) / (elapsedProcessMs * 1000 * coreCount)) * 100;
      measuredProcCpu = procCpuUsagePercent;
      measuredProcMemBytes = process.memoryUsage().rss;
    }

    this.lastProcessUsage = process.cpuUsage();
    this.lastProcessTime = now;
    this.processTreeCount = procCount;
    this.processCpuPercent = parseFloat(Math.min(100, Math.max(0, measuredProcCpu)).toFixed(2));
    this.processMemMb = parseFloat((measuredProcMemBytes / (1024 * 1024)).toFixed(1));

    // 2. Total System CPU via differential os.cpus()
    const currentCpus = os.cpus();
    let totalDelta = 0;
    let idleDelta = 0;

    for (let i = 0; i < currentCpus.length; i++) {
      const cpu = currentCpus[i];
      const lastCpu = this.lastCpus[i] || cpu;

      const user = cpu.times.user - lastCpu.times.user;
      const nice = cpu.times.nice - lastCpu.times.nice;
      const sys = cpu.times.sys - lastCpu.times.sys;
      const idle = cpu.times.idle - lastCpu.times.idle;
      const irq = cpu.times.irq - lastCpu.times.irq;

      totalDelta += user + nice + sys + idle + irq;
      idleDelta += idle;
    }

    if (totalDelta > 0) {
      this.systemCpuPercent = Math.min(100, Math.max(0, Math.round(((totalDelta - idleDelta) / totalDelta) * 100)));
    }
    this.lastCpus = currentCpus;
    this.lastCpuSampleTime = now;

    // 3. System RAM
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    this.systemMemPercent = Math.round(((totalMem - freeMem) / totalMem) * 100);

    // 4. Threshold & Hysteresis Evaluation
    this.evaluateState();

    return {
      systemCpuPercent: this.systemCpuPercent,
      systemMemPercent: this.systemMemPercent,
      processCpuPercent: this.processCpuPercent,
      processMemMb: this.processMemMb,
      processTreeCount: this.processTreeCount,
      isThrottled: this.isThrottled,
      isProcessThrottled: this.isProcessThrottled,
      systemLoadWarning: this.systemLoadWarning,
      throttleReason: this.throttleReason,
      mode: this.mode
    };
  }

  /**
   * Evaluate sustained overload and recovery with hysteresis
   */
  evaluateState() {
    const isCpuOver = this.systemCpuPercent >= this.cpuThreshold;
    const isMemOver = this.systemMemPercent >= this.memThreshold;
    const isProcessOverBudget = this.processCpuPercent > this.processCpuBudget;

    // Soft budget evaluation for CyberShield's own processes
    this.isProcessThrottled = isProcessOverBudget;

    if (isCpuOver || isMemOver) {
      this.overloadConsecutiveSamples++;
      this.recoveryConsecutiveSamples = 0;

      // Requires 2 consecutive sustained samples (~4 seconds) to activate
      if (this.overloadConsecutiveSamples >= 2) {
        if (!this.isThrottled) {
          this.isThrottled = true;
          this.systemLoadWarning = true;
          this.maxConcurrentScans = 1;
          const reason = isCpuOver 
            ? `Total Host CPU (${this.systemCpuPercent}%) exceeded configured threshold (${this.cpuThreshold}%). (CyberShield process tree: ${this.processCpuPercent}%)`
            : `System RAM pressure (${this.systemMemPercent}%) exceeded threshold (${this.memThreshold}%).`;
          this.throttleReason = reason;
          this.logEvent('ACTIVATED', reason);
        }
      }
    } else {
      this.overloadConsecutiveSamples = 0;

      if (this.isThrottled) {
        // Hysteresis recovery condition: CPU must drop below (cpuThreshold - margin)%
        const recoveryTarget = Math.max(20, this.cpuThreshold - this.hysteresisMargin);
        if (this.systemCpuPercent <= recoveryTarget && this.systemMemPercent < this.memThreshold) {
          this.recoveryConsecutiveSamples++;
          // Requires 3 consecutive sustained normal samples (~6 seconds) to recover
          if (this.recoveryConsecutiveSamples >= 3) {
            this.isThrottled = false;
            this.systemLoadWarning = false;
            this.updateIntervalProfiles(); // Restores normal scan limits & intervals
            const prevReason = this.throttleReason;
            this.throttleReason = '';
            this.logEvent('RECOVERED', `Host resources normalized (CPU: ${this.systemCpuPercent}%, RAM: ${this.systemMemPercent}%). Prior reason: ${prevReason}`);
          }
        } else {
          this.recoveryConsecutiveSamples = 0;
        }
      }
    }
  }

  logEvent(type, message) {
    const entry = {
      timestamp: new Date().toISOString(),
      type,
      message,
      systemCpu: this.systemCpuPercent,
      processCpu: this.processCpuPercent,
      systemMem: this.systemMemPercent,
      processMemMb: this.processMemMb,
      threshold: this.cpuThreshold,
      mode: this.mode
    };
    this.history.unshift(entry);
    if (this.history.length > 50) {
      this.history.pop();
    }
  }

  /**
   * Bounded concurrency permit for file scans
   */
  async acquireScanPermit(timeoutMs = 15000) {
    const limit = (this.isThrottled || this.isProcessThrottled) ? 1 : this.maxConcurrentScans;
    if (this.activeScans < limit) {
      this.activeScans++;
      return { acquired: true, release: () => this.releaseScanPermit() };
    }

    return new Promise((resolve) => {
      let resolved = false;
      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          const idx = this.scanWaiters.indexOf(grant);
          if (idx !== -1) this.scanWaiters.splice(idx, 1);
          resolve({ acquired: false, error: 'Scan deferred: concurrency limit reached under current system resource policy' });
        }
      }, timeoutMs);

      const grant = () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          this.activeScans++;
          resolve({ acquired: true, release: () => this.releaseScanPermit() });
        }
      };

      this.scanWaiters.push(grant);
    });
  }

  releaseScanPermit() {
    this.activeScans = Math.max(0, this.activeScans - 1);
    if (this.scanWaiters.length > 0) {
      const limit = (this.isThrottled || this.isProcessThrottled) ? 1 : this.maxConcurrentScans;
      if (this.activeScans < limit) {
        const next = this.scanWaiters.shift();
        if (next) next();
      }
    }
  }

  getInterval(name) {
    const table = (this.isThrottled || this.isProcessThrottled) ? this.throttledIntervals : this.baseIntervals;
    return table[name] || 2000;
  }

  shouldDeferBackgroundSync() {
    return this.isThrottled || this.isProcessThrottled || this.mode === 'LOW_RESOURCE';
  }

  getStatus() {
    return {
      mode: this.mode,
      cpuThreshold: this.cpuThreshold,
      processCpuBudget: this.processCpuBudget,
      memThreshold: this.memThreshold,
      isThrottled: this.isThrottled,
      isProcessThrottled: this.isProcessThrottled,
      systemLoadWarning: this.systemLoadWarning,
      throttleReason: this.throttleReason,
      systemCpuPercent: this.systemCpuPercent,
      systemMemPercent: this.systemMemPercent,
      processCpuPercent: this.processCpuPercent,
      processMemMb: this.processMemMb,
      processTreeCount: this.processTreeCount,
      activeScans: this.activeScans,
      queuedScans: this.scanWaiters.length,
      maxConcurrentScans: (this.isThrottled || this.isProcessThrottled) ? 1 : this.maxConcurrentScans,
      samplingIntervals: (this.isThrottled || this.isProcessThrottled) ? this.throttledIntervals : this.baseIntervals,
      recentEvents: this.history.slice(0, 10),
      explanation: "System CPU measures total Windows host utilization across all applications. Process CPU measures CyberShield's own Electron processes (main, renderers, workers). The soft process budget bounds work and applies backpressure to keep CyberShield lightweight."
    };
  }
}

// Singleton instance
const resourceGovernor = new ResourceGovernor();

module.exports = {
  ResourceGovernor,
  resourceGovernor
};
