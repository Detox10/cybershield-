const crypto = require('crypto');
const net = require('net');
const path = require('path');
const { execFile } = require('child_process');
const { persistenceStore } = require('./persistenceStore');

const CRITICAL_PROCESS_DENYLIST = Object.freeze(
  new Set([
    'system',
    'idle',
    'registry',
    'memory compression',
    'smss.exe',
    'csrss.exe',
    'wininit.exe',
    'services.exe',
    'lsass.exe',
    'winlogon.exe',
    'svchost.exe',
    'dwm.exe',
    'explorer.exe',
    'msmpeng.exe',
    'nissrv.exe',
    'fontdrvhost.exe',
    'sihost.exe',
  ])
);

const ALLOWED_ALLOWLIST_KINDS = Object.freeze(new Set(['HASH', 'PATH', 'PROCESS', 'IP', 'SENDER']));

function sanitizeRuleNameSegment(input) {
  return String(input || '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64);
}

function buildFirewallRuleNames(ip) {
  const safe = sanitizeRuleNameSegment(ip);
  return {
    inbound: `CyberShield-Block-${safe}-IN`,
    outbound: `CyberShield-Block-${safe}-OUT`,
  };
}

function defaultExecFile(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout || 15000, ...opts }, (err, stdout, stderr) => {
      resolve({
        exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || (err && err.message) || ''),
      });
    });
  });
}

/**
 * Runs one or more validated netsh arguments arrays via an elevated child powershell
 * (`Start-Process netsh.exe -Verb RunAs`) so the Electron main process stays unprivileged.
 */
async function defaultElevatedNetshExecutor(netshArgLists) {
  if (process.platform !== 'win32') {
    return { ok: false, exitCode: 1, error: 'Windows Firewall (netsh) rules are only supported on Windows hosts' };
  }
  const argStrings = netshArgLists.map((parts) =>
    parts
      .map((token) => (/\s/.test(token) ? `"${token.replace(/"/g, '\\"')}"` : token))
      .join(' ')
  );

  // Use Start-Process netsh.exe -Verb RunAs sequentially for deterministic exit codes
  for (const argLine of argStrings) {
    const psScript = `
      try {
        $p = Start-Process -FilePath "netsh.exe" -ArgumentList $env:CS_NETSH_ARGS -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop
        if ($null -eq $p) { exit 1 }
        exit $p.ExitCode
      } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        exit 1223
      }
    `;
    const res = await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          timeout: 45000,
          env: { ...process.env, CS_NETSH_ARGS: argLine },
        },
        (err, stdout, stderr) => {
          const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
          resolve({ exitCode: code, stdout: String(stdout || ''), stderr: String(stderr || '') });
        }
      );
    });
    if (res.exitCode !== 0) {
      return {
        ok: false,
        exitCode: res.exitCode,
        error:
          res.exitCode === 1223
            ? 'UAC elevation cancelled or denied by user'
            : `Elevated netsh exited with code ${res.exitCode}: ${res.stderr.trim() || 'command failed'}`,
      };
    }
  }
  return { ok: true, exitCode: 0 };
}

async function defaultInspectProcess(pid) {
  if (process.platform !== 'win32') {
    return { exists: false, error: 'Process inspection via WMI/CIM requires Windows' };
  }
  const psScript = `
    $p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + [int]$env:CS_INSPECT_PID) -ErrorAction SilentlyContinue
    if ($null -eq $p) { exit 0 }
    [PSCustomObject]@{
      pid = [int]$p.ProcessId
      name = [string]$p.Name
      exePath = [string]$p.ExecutablePath
      startTime = if ($p.CreationDate) { $p.CreationDate.ToUniversalTime().ToString("o") } else { "" }
    } | ConvertTo-Json -Compress
  `;
  const res = await new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 8000, env: { ...process.env, CS_INSPECT_PID: String(pid) } },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) resolve(null);
        else {
          try { resolve(JSON.parse(stdout.trim())); } catch (_) { resolve(null); }
        }
      }
    );
  });
  if (!res) return { exists: false };
  return {
    exists: true,
    pid: Number(res.pid),
    name: String(res.name || ''),
    exePath: String(res.exePath || ''),
    startTime: String(res.startTime || ''),
  };
}

class RemediationManager {
  constructor(options = {}) {
    this.persistence = options.persistence !== undefined ? options.persistence : persistenceStore;
    this.execFileFn = options.execFileFn || defaultExecFile;
    this.elevatedNetshFn = options.elevatedNetshFn || defaultElevatedNetshExecutor;
    this.inspectProcessFn = options.inspectProcessFn || defaultInspectProcess;
    this.openExternalFn = options.openExternalFn || null;
    this.selfPid = Number(options.selfPid || process.pid);
    this.parentPid = Number(options.parentPid || process.ppid || 0);
  }

  setOpenExternalFn(fn) {
    if (typeof fn === 'function') this.openExternalFn = fn;
  }

  validateBlockableIp(rawIp) {
    const clean = typeof rawIp === 'string' ? rawIp.trim() : '';
    const family = net.isIP(clean);
    if (!family) {
      return { ok: false, error: `Invalid IPv4/IPv6 address: '${clean || '(empty)'}'` };
    }
    const lower = clean.toLowerCase();
    if (
      lower === '127.0.0.1' ||
      lower.startsWith('127.') ||
      lower === '::1' ||
      lower === '0.0.0.0' ||
      lower === '::'
    ) {
      return { ok: false, error: `Refusing to block loopback or unspecified address '${clean}'` };
    }
    return { ok: true, ip: clean, family };
  }

  async _recordActionAndAudit({ id, actionType, target, metadata, status, errorMessage, policyStatus, auditLabel }) {
    const now = new Date().toISOString();
    const action = {
      id: id || `rem-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      actionType,
      target: String(target),
      metadata: metadata || {},
      status,
      errorMessage: errorMessage || null,
      createdAt: now,
      undoneAt: status === 'UNDONE' ? now : null,
    };

    if (this.persistence && this.persistence.isReady()) {
      await this.persistence.upsertRemediationAction(action).catch(() => {});
      await this.persistence.appendPolicyAudit({
        itemId: action.id,
        status: policyStatus || (status === 'ACTIVE' ? 'QUARANTINE_QUEUED' : 'ACKNOWLEDGED'),
        actionLabel: auditLabel,
        details: {
          actionType,
          target: action.target,
          outcome: status,
          errorMessage: action.errorMessage,
          ...(metadata || {}),
        },
      }).catch(() => {});
    }
    return action;
  }

  async blockIp({ ip, reason = 'Blocked via CyberShield Remediation', incidentId = null } = {}) {
    const ipCheck = this.validateBlockableIp(ip);
    if (!ipCheck.ok) {
      return { ok: false, statusCode: 400, error: ipCheck.error };
    }

    const rules = buildFirewallRuleNames(ipCheck.ip);
    const argLists = [
      ['advfirewall', 'firewall', 'add', 'rule', `name=${rules.inbound}`, 'dir=in', 'action=block', `remoteip=${ipCheck.ip}`, 'enable=yes'],
      ['advfirewall', 'firewall', 'add', 'rule', `name=${rules.outbound}`, 'dir=out', 'action=block', `remoteip=${ipCheck.ip}`, 'enable=yes'],
    ];

    const execRes = await this.elevatedNetshFn(argLists);
    if (!execRes || !execRes.ok) {
      const errMsg = (execRes && execRes.error) || 'UAC elevation denied or Windows Firewall command failed';
      const failedAction = await this._recordActionAndAudit({
        actionType: 'BLOCK_IP',
        target: ipCheck.ip,
        metadata: { rules, reason, incidentId },
        status: 'FAILED',
        errorMessage: errMsg,
        policyStatus: 'ACKNOWLEDGED',
        auditLabel: `FAILED Windows Firewall block for IP ${ipCheck.ip}`,
      });
      return { ok: false, statusCode: 403, error: errMsg, action: failedAction };
    }

    const action = await this._recordActionAndAudit({
      actionType: 'BLOCK_IP',
      target: ipCheck.ip,
      metadata: { rules, reason, incidentId, family: ipCheck.family },
      status: 'ACTIVE',
      policyStatus: 'QUARANTINE_QUEUED',
      auditLabel: `Blocked IP ${ipCheck.ip} via Windows Firewall (${rules.inbound} / ${rules.outbound})`,
    });

    return { ok: true, action };
  }

  async unblockIp({ actionId, ip } = {}) {
    let targetIp = typeof ip === 'string' ? ip.trim() : '';
    let existingAction = null;

    if (this.persistence && this.persistence.isReady()) {
      const actions = await this.persistence.listRemediationActions(150);
      existingAction = actions.find((a) =>
        actionId ? a.id === actionId : (a.actionType === 'BLOCK_IP' && a.target === targetIp && a.status === 'ACTIVE')
      ) || null;
      if (existingAction && !targetIp) targetIp = existingAction.target;
    }

    const ipCheck = this.validateBlockableIp(targetIp);
    if (!ipCheck.ok) {
      return { ok: false, statusCode: 400, error: ipCheck.error };
    }

    const rules = existingAction?.metadata?.rules || buildFirewallRuleNames(ipCheck.ip);
    const argLists = [
      ['advfirewall', 'firewall', 'delete', 'rule', `name=${rules.inbound}`],
      ['advfirewall', 'firewall', 'delete', 'rule', `name=${rules.outbound}`],
    ];

    const execRes = await this.elevatedNetshFn(argLists);
    if (!execRes || !execRes.ok) {
      const errMsg = (execRes && execRes.error) || 'UAC elevation denied or firewall unblock failed';
      await this._recordActionAndAudit({
        actionType: 'BLOCK_IP',
        target: ipCheck.ip,
        metadata: { rules, undoFailedFor: existingAction?.id || null },
        status: 'FAILED',
        errorMessage: errMsg,
        policyStatus: 'ACKNOWLEDGED',
        auditLabel: `FAILED to unblock Windows Firewall rule for ${ipCheck.ip}`,
      });
      return { ok: false, statusCode: 403, error: errMsg };
    }

    const undoneAt = new Date().toISOString();
    if (existingAction && this.persistence && this.persistence.isReady()) {
      existingAction.status = 'UNDONE';
      existingAction.undoneAt = undoneAt;
      await this.persistence.upsertRemediationAction(existingAction);
    }

    if (this.persistence && this.persistence.isReady()) {
      await this.persistence.appendPolicyAudit({
        itemId: existingAction?.id || `unblock-${ipCheck.ip}`,
        status: 'IGNORED',
        actionLabel: `Unblocked IP ${ipCheck.ip} from Windows Firewall`,
        details: { rules, undoneAt },
      });
    }

    return { ok: true, ip: ipCheck.ip, undoneAt };
  }

  async inspectProcessForKill(pid) {
    const numPid = Number(pid);
    if (!Number.isInteger(numPid) || numPid <= 4) {
      return { ok: false, statusCode: 400, error: 'Invalid target PID (system idle/kernel PIDs cannot be terminated)' };
    }
    if (numPid === this.selfPid || (this.parentPid > 0 && numPid === this.parentPid)) {
      return { ok: false, statusCode: 403, error: 'Refusing to terminate CyberShield process itself' };
    }
    const live = await this.inspectProcessFn(numPid);
    if (!live || !live.exists) {
      return { ok: false, statusCode: 404, error: `Process PID ${numPid} is no longer running` };
    }
    const lowerName = String(live.name || '').trim().toLowerCase();
    if (CRITICAL_PROCESS_DENYLIST.has(lowerName)) {
      return {
        ok: false,
        statusCode: 403,
        error: `Protected OS critical process '${live.name}' cannot be terminated`,
      };
    }
    return { ok: true, process: live };
  }

  async killProcess({ pid, processName = '', expectedExePath = '', expectedStartTime = '', reason = 'Terminated via Remediation' } = {}) {
    const numPid = Number(pid);
    const reqNameLower = String(processName || '').trim().toLowerCase();
    if (reqNameLower && CRITICAL_PROCESS_DENYLIST.has(reqNameLower)) {
      return {
        ok: false,
        statusCode: 403,
        error: `Protected OS critical process '${processName}' cannot be terminated`,
      };
    }

    const inspectRes = await this.inspectProcessForKill(numPid);
    if (!inspectRes.ok) {
      return inspectRes;
    }

    const live = inspectRes.process;
    if (expectedExePath) {
      const normExpected = path.resolve(expectedExePath).toLowerCase();
      const normLive = live.exePath ? path.resolve(live.exePath).toLowerCase() : '';
      if (!normLive || normLive !== normExpected) {
        return {
          ok: false,
          statusCode: 409,
          error: `PID reuse/mismatch detected for PID ${numPid}: expected executable '${expectedExePath}', found '${live.exePath || 'unknown'}'`,
        };
      }
    }
    if (expectedStartTime && live.startTime && live.startTime !== expectedStartTime) {
      return {
        ok: false,
        statusCode: 409,
        error: `PID reuse detected for PID ${numPid}: process creation timestamp changed`,
      };
    }

    const execRes = await this.execFileFn('taskkill.exe', ['/PID', String(numPid), '/F']);
    if (!execRes || execRes.exitCode !== 0) {
      const errMsg = execRes?.stderr?.trim() || `taskkill exited with code ${execRes?.exitCode ?? 1}`;
      const failedAction = await this._recordActionAndAudit({
        actionType: 'KILL_PROCESS',
        target: `${live.name || processName || 'PID'} (${numPid})`,
        metadata: { pid: numPid, exePath: live.exePath, reason },
        status: 'FAILED',
        errorMessage: errMsg,
        policyStatus: 'ACKNOWLEDGED',
        auditLabel: `FAILED process termination for PID ${numPid} (${live.name})`,
      });
      return { ok: false, statusCode: 500, error: errMsg, action: failedAction };
    }

    const action = await this._recordActionAndAudit({
      actionType: 'KILL_PROCESS',
      target: `${live.name || processName || 'PID'} (${numPid})`,
      metadata: { pid: numPid, name: live.name, exePath: live.exePath, startTime: live.startTime, reason },
      status: 'ACTIVE',
      policyStatus: 'QUARANTINE_QUEUED',
      auditLabel: `Terminated process ${live.name || processName} (PID ${numPid})`,
    });

    return { ok: true, action };
  }

  async addAllowlist({ kind, value, reason = 'Allowed by local owner' } = {}) {
    const cleanKind = String(kind || '').trim().toUpperCase();
    const cleanVal = String(value || '').trim();
    if (!ALLOWED_ALLOWLIST_KINDS.has(cleanKind) || !cleanVal) {
      return { ok: false, statusCode: 400, error: 'Allowlist requires valid kind (HASH|PATH|PROCESS|IP|SENDER) and value' };
    }
    if (!this.persistence || !this.persistence.isReady()) {
      return { ok: false, statusCode: 500, error: 'SQLite store unavailable' };
    }

    const entry = await this.persistence.addAllowlistEntry({ kind: cleanKind, value: cleanVal, reason });
    const action = await this._recordActionAndAudit({
      actionType: 'ALLOWLIST',
      target: `${cleanKind}:${cleanVal}`,
      metadata: { allowlistId: entry.id, kind: cleanKind, value: cleanVal, reason },
      status: 'ACTIVE',
      policyStatus: 'ACKNOWLEDGED',
      auditLabel: `Added ${cleanKind} allowlist entry (${cleanVal})`,
    });
    return { ok: true, entry, action };
  }

  async removeAllowlist({ id, actionId, kind, value } = {}) {
    if (!this.persistence || !this.persistence.isReady()) {
      return { ok: false, statusCode: 500, error: 'SQLite store unavailable' };
    }
    await this.persistence.deactivateAllowlistEntry(id ? String(id) : { kind, value });
    if (actionId) {
      const actions = await this.persistence.listRemediationActions(150);
      const existing = actions.find((a) => a.id === actionId);
      if (existing) {
        existing.status = 'UNDONE';
        existing.undoneAt = new Date().toISOString();
        await this.persistence.upsertRemediationAction(existing);
      }
    }
    await this.persistence.appendPolicyAudit({
      itemId: String(id || actionId || value || 'allowlist'),
      status: 'IGNORED',
      actionLabel: `Removed allowlist entry (${id || value})`,
      details: { id, kind, value },
    }).catch(() => {});
    return { ok: true };
  }

  async blockSender({ sender, reason = 'Blocked suspicious email sender' } = {}) {
    const clean = String(sender || '').trim().toLowerCase();
    if (!clean || clean.length < 3) {
      return { ok: false, statusCode: 400, error: 'Valid sender email or @domain is required' };
    }
    if (!this.persistence || !this.persistence.isReady()) {
      return { ok: false, statusCode: 500, error: 'SQLite store unavailable' };
    }
    const entry = await this.persistence.addBlockedSender({ sender: clean, reason });
    const action = await this._recordActionAndAudit({
      actionType: 'BLOCK_SENDER',
      target: clean,
      metadata: { blockedSenderId: entry.id, sender: clean, reason },
      status: 'ACTIVE',
      policyStatus: 'QUARANTINE_QUEUED',
      auditLabel: `Blocked email sender ${clean}`,
    });
    return { ok: true, entry, action };
  }

  async unblockSender({ id, sender, actionId } = {}) {
    if (!this.persistence || !this.persistence.isReady()) {
      return { ok: false, statusCode: 500, error: 'SQLite store unavailable' };
    }
    await this.persistence.deactivateBlockedSender(id || sender);
    if (actionId) {
      const actions = await this.persistence.listRemediationActions(150);
      const existing = actions.find((a) => a.id === actionId);
      if (existing) {
        existing.status = 'UNDONE';
        existing.undoneAt = new Date().toISOString();
        await this.persistence.upsertRemediationAction(existing);
      }
    }
    await this.persistence.appendPolicyAudit({
      itemId: String(id || sender || 'blocked-sender'),
      status: 'IGNORED',
      actionLabel: `Unblocked email sender (${sender || id})`,
      details: { id, sender },
    }).catch(() => {});
    return { ok: true };
  }

  async reportPhishing({
    subject = '(No Subject)',
    sender = 'Unknown',
    recipient = 'Unknown',
    riskLevel = 'SUSPICIOUS',
    riskScore = 0,
    findings = [],
    urls = [],
    attachments = [],
  } = {}) {
    const reportLines = [
      '=== CyberShield Phishing Incident Report ===',
      `Generated: ${new Date().toISOString()}`,
      `Subject: ${subject}`,
      `From: ${sender}`,
      `To: ${recipient}`,
      `Verdict: ${riskLevel} (Score: ${riskScore}/100)`,
      '',
      'Indicators:',
      ...(Array.isArray(findings) && findings.length > 0
        ? findings.slice(0, 15).map((f) => `- [${f.severity || 'WARN'}] ${f.rule || 'INDICATOR'}: ${f.evidence || f.explanation || ''}`)
        : ['- Manually escalated by analyst']),
      '',
      'Extracted URLs:',
      ...(Array.isArray(urls) && urls.length > 0
        ? urls.slice(0, 15).map((u) => `- ${typeof u === 'string' ? u : u.url || ''} (${u.riskLevel || 'OBSERVED'})`)
        : ['- None']),
      '',
      'Attachments / Hashes:',
      ...(Array.isArray(attachments) && attachments.length > 0
        ? attachments.slice(0, 10).map((a) => `- ${a.filename || 'file'} | SHA-256: ${a.sha256 || 'n/a'}`)
        : ['- None']),
    ];
    const reportText = reportLines.join('\n');
    const mailtoSubject = encodeURIComponent(`[Phishing Report] ${String(subject).slice(0, 80)}`);
    const mailtoBody = encodeURIComponent(reportText.slice(0, 1500));
    const mailtoUrl = `mailto:?subject=${mailtoSubject}&body=${mailtoBody}`;

    let openedMailClient = false;
    if (this.openExternalFn) {
      try {
        await this.openExternalFn(mailtoUrl);
        openedMailClient = true;
      } catch (_) {}
    }

    const action = await this._recordActionAndAudit({
      actionType: 'REPORT_PHISHING',
      target: String(sender || subject).slice(0, 120),
      metadata: { subject, sender, riskScore, openedMailClient },
      status: 'ACTIVE',
      policyStatus: 'ACKNOWLEDGED',
      auditLabel: `Prepared phishing report draft for '${String(subject).slice(0, 80)}'`,
    });

    return {
      ok: true,
      openedMailClient,
      notice: 'Draft opened in your mail client — not automatically submitted',
      reportText,
      action,
    };
  }

  async undoAction(actionId) {
    if (!this.persistence || !this.persistence.isReady()) {
      return { ok: false, error: 'SQLite store unavailable' };
    }
    const actions = await this.persistence.listRemediationActions(150);
    const target = actions.find((a) => a.id === actionId);
    if (!target) return { ok: false, error: 'Remediation action not found' };

    if (target.actionType === 'BLOCK_IP') {
      return await this.unblockIp({ actionId: target.id, ip: target.target });
    }
    if (target.actionType === 'ALLOWLIST') {
      return await this.removeAllowlist({
        id: target.metadata?.allowlistId,
        actionId: target.id,
        kind: target.metadata?.kind,
        value: target.metadata?.value,
      });
    }
    if (target.actionType === 'BLOCK_SENDER') {
      return await this.unblockSender({
        id: target.metadata?.blockedSenderId,
        sender: target.target,
        actionId: target.id,
      });
    }
    return { ok: false, error: `Action type '${target.actionType}' cannot be automatically undone after OS execution` };
  }

  async getState() {
    if (!this.persistence || !this.persistence.isReady()) {
      return { allowlist: [], blockedSenders: [], actions: [] };
    }
    const [allowlist, blockedSenders, actions] = await Promise.all([
      this.persistence.listAllowlistEntries({ activeOnly: true }),
      this.persistence.listBlockedSenders({ activeOnly: true }),
      this.persistence.listRemediationActions(100),
    ]);
    return { allowlist, blockedSenders, actions };
  }
}

const remediationManager = new RemediationManager();

module.exports = {
  RemediationManager,
  remediationManager,
  CRITICAL_PROCESS_DENYLIST,
  ALLOWED_ALLOWLIST_KINDS,
  buildFirewallRuleNames,
};
