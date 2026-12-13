const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { persistenceStore } = require('./persistenceStore');
const { scanDirectory } = require('./extendedScanner');

const LAST_RETENTION_SETTING_KEY = 'last_retention_prune_at';
const LAST_WEEKLY_REPORT_SETTING_KEY = 'last_weekly_report_at';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;

function computeNextRunAt({ frequency, runHour = 2, runMinute = 0, dayOfWeek = 0, nowMs = Date.now() }) {
  const cleanFreq = String(frequency || 'OFF').toUpperCase();
  if (cleanFreq === 'OFF') return null;

  const h = Math.min(23, Math.max(0, Number(runHour) || 0));
  const m = Math.min(59, Math.max(0, Number(runMinute) || 0));
  const targetDay = Math.min(6, Math.max(0, Number(dayOfWeek) || 0));

  const d = new Date(nowMs);
  d.setSeconds(0, 0);
  d.setHours(h, m, 0, 0);

  if (cleanFreq === 'DAILY') {
    if (d.getTime() <= nowMs) {
      d.setDate(d.getDate() + 1);
    }
    return d.toISOString();
  }

  if (cleanFreq === 'WEEKLY') {
    const currentDay = d.getDay();
    let delta = (targetDay - currentDay + 7) % 7;
    if (delta === 0 && d.getTime() <= nowMs) {
      delta = 7;
    }
    d.setDate(d.getDate() + delta);
    return d.toISOString();
  }

  return null;
}

class SchedulerManager {
  constructor(options = {}) {
    this.persistence = options.persistence !== undefined ? options.persistence : persistenceStore;
    this.scanDirectoryFn = options.scanDirectoryFn || scanDirectory;
    this.recordScanFn = options.recordScanFn || null;
    this.getRetentionDaysFn = options.getRetentionDaysFn || (() => 30);
    this.onThreatDetected = options.onThreatDetected || null;
    this.validatePathFn = options.validatePathFn || null;
    this.onWeeklyReportFn = options.onWeeklyReportFn || null;
    this.isSupportSessionActiveFn =
      typeof options.isSupportSessionActive === 'function' ? options.isSupportSessionActive : () => false;
    this.getSystemIdleTimeFn =
      typeof options.getSystemIdleTime === 'function' ? options.getSystemIdleTime : () => 0;
    this.vacuumIdleThresholdSeconds = Number.isFinite(Number(options.vacuumIdleThresholdSeconds))
      ? Math.max(1, Number(options.vacuumIdleThresholdSeconds))
      : 120;
    this.vacuumExecutorFn = typeof options.vacuumExecutor === 'function' ? options.vacuumExecutor : null;
    this.pendingVacuum = false;
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this._timer = null;
    this._ticking = false;
  }

  setHooks({
    recordScanFn,
    getRetentionDaysFn,
    onThreatDetected,
    validatePathFn,
    onWeeklyReportFn,
    isSupportSessionActive,
    getSystemIdleTime,
    vacuumIdleThresholdSeconds,
    vacuumExecutor,
  } = {}) {
    if (recordScanFn) this.recordScanFn = recordScanFn;
    if (getRetentionDaysFn) this.getRetentionDaysFn = getRetentionDaysFn;
    if (onThreatDetected) this.onThreatDetected = onThreatDetected;
    if (validatePathFn) this.validatePathFn = validatePathFn;
    if (onWeeklyReportFn) this.onWeeklyReportFn = onWeeklyReportFn;
    if (typeof isSupportSessionActive === 'function') this.isSupportSessionActiveFn = isSupportSessionActive;
    if (typeof getSystemIdleTime === 'function') this.getSystemIdleTimeFn = getSystemIdleTime;
    if (Number.isFinite(Number(vacuumIdleThresholdSeconds))) {
      this.vacuumIdleThresholdSeconds = Math.max(1, Number(vacuumIdleThresholdSeconds));
    }
    if (typeof vacuumExecutor === 'function') this.vacuumExecutorFn = vacuumExecutor;
  }

  start({ tickIntervalMs = 60000, runCatchupNow = true } = {}) {
    if (this._timer) return;
    if (runCatchupNow) {
      setTimeout(() => {
        this.tick().catch((err) => console.warn('[SchedulerManager] catch-up tick warning:', err.message));
      }, 1500);
    }
    this._timer = setInterval(() => {
      this.tick().catch((err) => console.warn('[SchedulerManager] tick warning:', err.message));
    }, Math.max(25, Number(tickIntervalMs) || 60000));
    if (this._timer.unref) this._timer.unref();
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async configureSchedule(payload = {}) {
    if (!this.persistence || !this.persistence.isReady()) {
      return { ok: false, error: 'SQLite persistence store is not ready' };
    }

    const frequency = String(payload.frequency || 'DAILY').toUpperCase();
    if (!['OFF', 'DAILY', 'WEEKLY'].includes(frequency)) {
      return { ok: false, error: 'Frequency must be OFF, DAILY, or WEEKLY' };
    }

    const folderPath = typeof payload.folderPath === 'string' ? path.resolve(payload.folderPath.trim()) : '';
    const enabled = payload.enabled !== undefined ? Boolean(payload.enabled) : frequency !== 'OFF';

    if (enabled || frequency !== 'OFF') {
      if (!folderPath || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
        return { ok: false, error: 'Scheduled scan folder must be an existing directory' };
      }
    }

    const existingList = await this.persistence.listScheduledScans();
    const existing = payload.id ? existingList.find((s) => s.id === payload.id) : null;
    const nowMs = this.nowFn();

    const runHour = Math.min(23, Math.max(0, Number(payload.runHour ?? existing?.runHour ?? 2)));
    const runMinute = Math.min(59, Math.max(0, Number(payload.runMinute ?? existing?.runMinute ?? 0)));
    const dayOfWeek = Math.min(6, Math.max(0, Number(payload.dayOfWeek ?? existing?.dayOfWeek ?? 0)));

    const nextRunAt =
      payload.nextRunAtOverride !== undefined
        ? payload.nextRunAtOverride
        : enabled && frequency !== 'OFF'
        ? computeNextRunAt({ frequency, runHour, runMinute, dayOfWeek, nowMs })
        : null;

    const record = {
      id: existing?.id || payload.id || `sched-${crypto.randomBytes(4).toString('hex')}`,
      folderPath,
      frequency,
      runHour,
      runMinute,
      dayOfWeek,
      enabled: enabled && frequency !== 'OFF',
      lastRunAt: existing?.lastRunAt || null,
      nextRunAt,
      lastStatus: existing?.lastStatus || 'SCHEDULED',
      lastSummary: existing?.lastSummary || null,
      createdAt: existing?.createdAt || new Date(nowMs).toISOString(),
    };

    await this.persistence.upsertScheduledScan(record);
    const schedules = await this.persistence.listScheduledScans();
    return { ok: true, schedule: record, schedules };
  }

  async deleteSchedule(id) {
    if (!this.persistence || !this.persistence.isReady()) return { ok: false, error: 'Store unavailable' };
    await this.persistence.deleteScheduledScan(id);
    return { ok: true, schedules: await this.persistence.listScheduledScans() };
  }

  async listSchedules() {
    if (!this.persistence || !this.persistence.isReady()) return [];
    return await this.persistence.listScheduledScans();
  }

  async _executeSingleSchedule(sched, triggerKind = 'SCHEDULED') {
    const nowMs = this.nowFn();
    const allowlistEntries = await this.persistence.listAllowlistEntries({ activeOnly: true }).catch(() => []);

    let scanResult;
    try {
      scanResult = await this.scanDirectoryFn(sched.folderPath, {
        maxFiles: 150,
        validatePathFn: this.validatePathFn,
        allowlistEntries,
      });
    } catch (err) {
      scanResult = { ok: false, error: String(err?.message || err) };
    }

    const lastRunAt = new Date(nowMs).toISOString();
    const nextRunAt = sched.enabled
      ? computeNextRunAt({
          frequency: sched.frequency,
          runHour: sched.runHour,
          runMinute: sched.runMinute,
          dayOfWeek: sched.dayOfWeek,
          nowMs: nowMs + 1000,
        })
      : null;

    if (!scanResult || scanResult.ok === false) {
      const updated = {
        ...sched,
        lastRunAt,
        nextRunAt,
        lastStatus: 'ERROR',
        lastSummary: {
          triggerKind,
          error: scanResult?.error || 'Scheduled directory scan failed',
          scannedCount: 0,
          flaggedCount: 0,
        },
      };
      await this.persistence.upsertScheduledScan(updated);
      return { ok: false, schedule: updated, error: updated.lastSummary.error };
    }

    const flaggedFiles = (scanResult.results || []).filter((r) => r.suspicious);
    if (this.recordScanFn && Array.isArray(scanResult.results)) {
      for (const item of scanResult.results.slice(0, 25)) {
        try {
          await this.recordScanFn(item, sched);
        } catch (_) {}
      }
    }

    const status = flaggedFiles.length > 0 ? 'THREATS_FOUND' : 'CLEAN';
    const summary = {
      triggerKind,
      scannedCount: Number(scanResult.scannedCount || 0),
      skippedCount: Number(scanResult.skippedCount || 0),
      flaggedCount: flaggedFiles.length,
      allowlistedCount: Number(scanResult.allowlistedCount || 0),
      flaggedNames: flaggedFiles.slice(0, 5).map((f) => f.name),
    };

    const updated = {
      ...sched,
      lastRunAt,
      nextRunAt,
      lastStatus: status,
      lastSummary: summary,
    };
    await this.persistence.upsertScheduledScan(updated);

    if (flaggedFiles.length > 0 && typeof this.onThreatDetected === 'function') {
      try {
        this.onThreatDetected({ schedule: updated, summary, flaggedFiles });
      } catch (_) {}
    }

    return { ok: true, schedule: updated, summary };
  }

  async runScheduleNow(id) {
    if (!this.persistence || !this.persistence.isReady()) {
      return { ok: false, error: 'SQLite persistence store is not ready' };
    }
    const list = await this.persistence.listScheduledScans();
    const target = id ? list.find((s) => s.id === id) : list[0];
    if (!target) {
      return { ok: false, error: 'No scheduled scan target configured' };
    }
    const res = await this._executeSingleSchedule(target, 'MANUAL');
    return {
      ...res,
      schedules: await this.persistence.listScheduledScans(),
    };
  }

  async runIdleVacuumIfNeeded() {
    if (!this.pendingVacuum || !this.persistence || !this.persistence.isReady()) {
      return { ok: true, ran: false, vacuumed: false };
    }
    if (this.isSupportSessionActiveFn()) {
      return {
        ok: true,
        ran: false,
        vacuumed: false,
        reason: 'VACUUM deferred: remote support session is active',
      };
    }
    const idleSecs = Number(this.getSystemIdleTimeFn() || 0);
    if (idleSecs < this.vacuumIdleThresholdSeconds) {
      return {
        ok: true,
        ran: false,
        vacuumed: false,
        reason: 'VACUUM deferred: waiting for system idle',
      };
    }

    const res = await this.persistence.executeSerializedVacuum({ vacuumExecutor: this.vacuumExecutorFn });
    if (res && res.ok) {
      this.pendingVacuum = false;
      await this.persistence.appendPolicyAudit({
        itemId: 'system-retention',
        status: 'ACKNOWLEDGED',
        actionLabel: 'Completed deferred idle SQLite VACUUM',
        details: { idleSeconds: idleSecs },
      }).catch(() => {});
      return { ok: true, ran: true, vacuumed: true };
    }
    return { ok: false, ran: false, vacuumed: false, error: res?.error || 'Deferred VACUUM failed' };
  }

  async runRetentionNow({
    retentionDays,
    pruneOpenIncidents = false,
    pruneAuditLogs = false,
    scheduled = false,
  } = {}) {
    if (!this.persistence || !this.persistence.isReady()) {
      return { ok: false, error: 'SQLite persistence store is not ready' };
    }
    const days = retentionDays !== undefined ? retentionDays : this.getRetentionDaysFn();
    const nowMs = this.nowFn();
    const supportActive = Boolean(this.isSupportSessionActiveFn());
    const idleSecs = Number(this.getSystemIdleTimeFn() || 0);

    let allowVacuum = !supportActive;
    let vacuumSkipReason = supportActive ? 'VACUUM deferred: remote support session is active' : null;
    if (!supportActive && scheduled === true && idleSecs < this.vacuumIdleThresholdSeconds) {
      allowVacuum = false;
      vacuumSkipReason = 'VACUUM deferred: waiting for system idle';
    }

    const res = await this.persistence.runRetentionPrune({
      retentionDays: days,
      pruneOpenIncidents: Boolean(pruneOpenIncidents),
      pruneAuditLogs: Boolean(pruneAuditLogs),
      nowMs,
      isSupportSessionActive: supportActive,
      allowVacuum,
      vacuumSkipReason,
      vacuumExecutor: this.vacuumExecutorFn,
    });
    if (res.ok) {
      if (res.vacuumDeferred) {
        this.pendingVacuum = true;
      } else if (res.vacuumed) {
        this.pendingVacuum = false;
      }
      await this.persistence.setSetting(LAST_RETENTION_SETTING_KEY, new Date(nowMs).toISOString());
      await this.persistence.appendPolicyAudit({
        itemId: 'system-retention',
        status: 'ACKNOWLEDGED',
        actionLabel: `Ran SQLite retention prune (${res.retentionDays}d policy)`,
        details: {
          deletedScans: res.deletedScans,
          deletedAlerts: res.deletedAlerts,
          deletedEmails: res.deletedEmails,
          deletedTelemetry: res.deletedTelemetry,
          vacuumed: res.vacuumed,
          vacuumDeferred: Boolean(res.vacuumDeferred),
          vacuumSkipReason: res.vacuumSkipReason || null,
          pruneOpenIncidents: Boolean(pruneOpenIncidents),
          pruneAuditLogs: Boolean(pruneAuditLogs),
        },
      }).catch(() => {});
    }
    return res;
  }

  async tick() {
    if (this._ticking || !this.persistence || !this.persistence.isReady()) {
      return { ranScans: 0, ranRetention: false, ranDeferredVacuum: false };
    }
    this._ticking = true;
    let ranScans = 0;
    let ranRetention = false;
    let ranDeferredVacuum = false;

    try {
      const nowMs = this.nowFn();
      const schedules = await this.persistence.listScheduledScans();
      for (const sched of schedules) {
        if (!sched.enabled || sched.frequency === 'OFF' || !sched.nextRunAt) continue;
        const dueMs = new Date(sched.nextRunAt).getTime();
        if (Number.isFinite(dueMs) && dueMs <= nowMs) {
          await this._executeSingleSchedule(sched, 'SCHEDULED');
          ranScans += 1;
        }
      }

      // Daily retention prune check (idle-only VACUUM gating)
      const lastRetIso = await this.persistence.getSetting(LAST_RETENTION_SETTING_KEY, null);
      const lastRetMs = lastRetIso ? new Date(lastRetIso).getTime() : 0;
      if (!lastRetMs || nowMs - lastRetMs >= ONE_DAY_MS) {
        await this.runRetentionNow({ scheduled: true });
        ranRetention = true;
      }

      // If a prior VACUUM was deferred due to active support or busy user, run once idle & safe
      if (this.pendingVacuum) {
        const vacRes = await this.runIdleVacuumIfNeeded();
        if (vacRes && vacRes.ran && vacRes.vacuumed) {
          ranDeferredVacuum = true;
        }
      }

      // Weekly security PDF report schedule check
      if (typeof this.onWeeklyReportFn === 'function') {
        const lastRepIso = await this.persistence.getSetting(LAST_WEEKLY_REPORT_SETTING_KEY, null);
        const lastRepMs = lastRepIso ? new Date(lastRepIso).getTime() : 0;
        if (!lastRepMs || nowMs - lastRepMs >= SEVEN_DAYS_MS) {
          const ran = await this.onWeeklyReportFn();
          if (ran) {
            await this.persistence.setSetting(LAST_WEEKLY_REPORT_SETTING_KEY, new Date(nowMs).toISOString());
          }
        }
      }
    } finally {
      this._ticking = false;
    }

    return { ranScans, ranRetention, ranDeferredVacuum };
  }
}

const schedulerManager = new SchedulerManager();

module.exports = {
  SchedulerManager,
  schedulerManager,
  computeNextRunAt,
};
