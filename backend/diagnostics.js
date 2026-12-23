const { execFile } = require('child_process');
const { promisify } = require('util');
const os = require('os');
const fs = require('fs');
const path = require('path');
const execFileAsync = promisify(execFile);
const { runQueuedPs, runQueuedPsJson, psQueue } = require('./psQueue');

let lastDiagnosticsResult = null;

function getLastDiagnostics() {
  return lastDiagnosticsResult;
}

async function getDefenderStatus() {
  try {
    const stdout = await runQueuedPs(
      'Get-MpComputerStatus | Select-Object AMServiceEnabled,RealTimeProtectionEnabled,AntispywareEnabled | ConvertTo-Json',
      { timeoutMs: 3500, cacheKey: 'diag:defender', ttlMs: 12000 }
    );
    const data = JSON.parse(stdout);
    return {
      status: data.RealTimeProtectionEnabled ? "ENABLED" : (data.AMServiceEnabled ? "WARNING" : "DISABLED"),
      enabled: data.AMServiceEnabled === true,
      realTime: data.RealTimeProtectionEnabled === true,
      antiSpyware: data.AntispywareEnabled === true
    };
  } catch (e) {
    const isAccessDenied = String(e.message || '').includes('Access denied') || String(e.message || '').includes('PermissionDenied');
    return { 
      status: isAccessDenied ? "ACCESS_DENIED" : "UNAVAILABLE", 
      enabled: null, 
      realTime: null, 
      antiSpyware: null, 
      error: isAccessDenied ? "Access Denied (Elevation Required)" : "API Unavailable" 
    };
  }
}

async function getFirewallStatus() {
  try {
    const stdout = await runQueuedPs(
      'Get-NetFirewallProfile | Select-Object Name,Enabled | ConvertTo-Json',
      { timeoutMs: 3500, cacheKey: 'diag:firewall', ttlMs: 12000 }
    );
    let profiles = JSON.parse(stdout);
    if (!Array.isArray(profiles)) profiles = [profiles];
    const mapped = profiles.map(p => ({
      profile: p.Name,
      enabled: p.Enabled === 1 || p.Enabled === true
    }));
    const allEnabled = mapped.every(p => p.enabled);
    const someEnabled = mapped.some(p => p.enabled);
    return {
      status: allEnabled ? "ENABLED" : (someEnabled ? "PARTIAL" : "DISABLED"),
      profiles: mapped
    };
  } catch(e) {
    const isAccessDenied = String(e.message || '').includes('Access denied');
    return {
      status: isAccessDenied ? "ACCESS_DENIED" : "UNAVAILABLE",
      profiles: [{ profile: "Standard", enabled: null, error: isAccessDenied ? "Access Denied" : "Unavailable" }]
    };
  }
}

async function getSecureBootStatus() {
  try {
    const stdout = await runQueuedPs('Confirm-SecureBootUEFI', {
      timeoutMs: 2500,
      cacheKey: 'diag:secureboot',
      ttlMs: 30000,
    });
    const trimmed = stdout.trim();
    if (trimmed === 'True') {
      return { status: "ENABLED", enabled: true };
    } else if (trimmed === 'False') {
      return { status: "DISABLED", enabled: false };
    }
    return { status: "UNAVAILABLE", enabled: null };
  } catch (e) {
    // If UEFI is not supported or not running with required privileges, it throws CmdletNotSupportedException or AccessDenied
    const msg = String(e.message || '');
    if (msg.includes('CmdletNotSupportedException') || msg.includes('not supported on this platform')) {
      return { status: "NOT_SUPPORTED", enabled: null, error: "Legacy BIOS or Non-UEFI Platform" };
    }
    return { status: "UNAVAILABLE", enabled: null, error: "Query Unavailable or Requires Administrator" };
  }
}

async function runDiagnostics() {
  const defender = await getDefenderStatus();
  const firewall = await getFirewallStatus();
  const secureBoot = await getSecureBootStatus();

  let score = 50;
  if (defender.realTime === true) score += 20;
  if (firewall.profiles && firewall.profiles.every(f => f.enabled === true)) score += 15;
  if (secureBoot.enabled === true) score += 15;

  const findings = [];
  
  if (defender.error) {
    findings.push({
      id: "SEC-001",
      category: "SECURITY",
      severity: "WARNING",
      title: "Real-time Protection Unavailable",
      description: `Could not retrieve Windows Defender status (${defender.error}).`,
      evidence: { defender },
      recommendation: "Ensure Antivirus is installed and Windows Security Center service is running.",
      source: "Windows API",
      timestamp: new Date().toISOString()
    });
  } else if (!defender.realTime) {
    findings.push({
      id: "SEC-001",
      category: "SECURITY",
      severity: "CRITICAL",
      title: "Real-time Protection Disabled",
      description: "Windows Defender real-time protection is not running.",
      evidence: { defender },
      recommendation: "Enable real-time protection immediately.",
      source: "Windows API",
      timestamp: new Date().toISOString()
    });
  }

  const disabledFirewalls = (firewall.profiles || []).filter(f => f.enabled === false);
  if (disabledFirewalls.length > 0) {
    findings.push({
      id: "SEC-002",
      category: "SECURITY",
      severity: "HIGH",
      title: "Firewall Profile Disabled",
      description: `The following firewall profiles are disabled: ${disabledFirewalls.map(f => f.profile).join(', ')}`,
      evidence: { firewall },
      recommendation: "Enable all Windows Firewall profiles.",
      source: "Windows API",
      timestamp: new Date().toISOString()
    });
  }

  if (secureBoot.enabled === true) {
    // Normal SecureBoot enabled
  } else if (secureBoot.status === "DISABLED") {
    findings.push({
      id: "SEC-003",
      category: "SECURITY",
      severity: "MEDIUM",
      title: "Secure Boot Disabled",
      description: "Secure Boot is supported but disabled on this system.",
      evidence: { secureBoot },
      recommendation: "Enable Secure Boot in the UEFI/BIOS settings.",
      source: "Windows API",
      timestamp: new Date().toISOString()
    });
  } else {
    findings.push({
      id: "SEC-003",
      category: "SECURITY",
      severity: "INFO",
      title: `Secure Boot: ${secureBoot.status || 'UNAVAILABLE'}`,
      description: secureBoot.error || "Secure Boot status could not be queried or requires administrative elevation.",
      evidence: { secureBoot },
      recommendation: "Run as Administrator or verify UEFI boot configuration in firmware.",
      source: "Windows API",
      timestamp: new Date().toISOString()
    });
  }

  const result = {
    score,
    defender,
    firewall,
    secureBoot,
    findings,
    timestamp: new Date().toISOString()
  };
  lastDiagnosticsResult = result;
  return result;
}

async function runPsJson(psScript, timeoutMs = 4500, cacheKey = null, ttlMs = 15000) {
  return runQueuedPsJson(psScript, { timeoutMs, cacheKey, ttlMs });
}

async function getExtendedInventory() {
  const baseOs = {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    uptimeSeconds: Math.floor(os.uptime()),
    cpuModel: os.cpus()[0]?.model || 'Unknown CPU',
    logicalCores: os.cpus().length,
    totalMemGb: Number((os.totalmem() / (1024 ** 3)).toFixed(2)),
    freeMemGb: Number((os.freemem() / (1024 ** 3)).toFixed(2)),
  };

  if (process.platform !== 'win32') {
    return {
      collectedAt: new Date().toISOString(),
      system: baseOs,
      disks: [],
      startupItems: [],
      installedSoftware: [],
      services: [],
      battery: null,
    };
  }

  const [disksRes, startupRes, softwareRes, servicesRes, batteryRes] = await Promise.allSettled([
    runPsJson('Get-PhysicalDisk | Select-Object FriendlyName,MediaType,HealthStatus,OperationalStatus,Size | ConvertTo-Json -Compress', 4500, 'inv:disks', 20000),
    runPsJson('Get-CimInstance Win32_StartupCommand | Select-Object -First 30 Name,Command,Location | ConvertTo-Json -Compress', 4500, 'inv:startup', 20000),
    runPsJson("Get-ItemProperty HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName } | Select-Object -First 35 DisplayName,DisplayVersion,Publisher | ConvertTo-Json -Compress", 5500, 'inv:software', 30000),
    runPsJson('Get-Service | Where-Object { $_.Status -eq "Running" } | Select-Object -First 35 Name,DisplayName,StartType,Status | ConvertTo-Json -Compress', 4000, 'inv:services', 12000),
    runPsJson('Get-CimInstance Win32_Battery | Select-Object -First 1 Name,EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress', 3000, 'inv:battery', 15000),
  ]);

  const disks =
    disksRes.status === 'fulfilled'
      ? disksRes.value.map((d) => ({
          name: d.FriendlyName || 'Disk',
          mediaType: d.MediaType || 'Unknown',
          healthStatus: d.HealthStatus || 'Unknown',
          operationalStatus: d.OperationalStatus || 'Unknown',
          sizeGb: d.Size ? Number((Number(d.Size) / (1024 ** 3)).toFixed(1)) : 0,
        }))
      : [];

  const startupItems =
    startupRes.status === 'fulfilled'
      ? startupRes.value.map((s) => ({
          name: s.Name || 'Startup Item',
          command: s.Command || '',
          location: s.Location || 'Registry',
        }))
      : [];

  const installedSoftware =
    softwareRes.status === 'fulfilled'
      ? softwareRes.value.map((p) => ({
          name: p.DisplayName || 'Package',
          version: p.DisplayVersion || '—',
          publisher: p.Publisher || 'Unknown',
        }))
      : [];

  const services =
    servicesRes.status === 'fulfilled'
      ? servicesRes.value.map((sv) => ({
          name: sv.Name || 'Service',
          displayName: sv.DisplayName || sv.Name,
          startType: String(sv.StartType ?? ''),
          status: String(sv.Status ?? 'Running'),
        }))
      : [];

  const battery =
    batteryRes.status === 'fulfilled' && batteryRes.value[0]
      ? {
          name: batteryRes.value[0].Name || 'System Battery',
          chargePercent: Number(batteryRes.value[0].EstimatedChargeRemaining ?? 0),
          statusCode: batteryRes.value[0].BatteryStatus ?? null,
        }
      : null;

  return {
    collectedAt: new Date().toISOString(),
    system: baseOs,
    disks,
    startupItems,
    installedSoftware,
    services,
    battery,
  };
}

async function executeSafeRemediation(actionId) {
  const action = String(actionId || '').trim().toUpperCase();
  if (action === 'FLUSH_DNS_CACHE') {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('ipconfig', ['/flushdns'], { timeout: 4000 });
      return { ok: true, action, message: stdout.trim() || 'DNS resolver cache flushed.' };
    }
    return { ok: false, action, error: 'DNS flush requires Windows ipconfig.exe.' };
  }

  if (action === 'CLEAR_TEMP_CACHE') {
    const tmp = os.tmpdir();
    let removed = 0;
    try {
      const entries = fs.readdirSync(tmp);
      for (const name of entries) {
        if (name.startsWith('cybershield-') && !name.includes('lock')) {
          const full = path.join(tmp, name);
          try {
            fs.rmSync(full, { recursive: true, force: true });
            removed += 1;
          } catch (_) {}
        }
      }
    } catch (_) {}
    return { ok: true, action, message: `Cleaned ${removed} temporary CyberShield cache item(s).` };
  }

  if (action === 'OPEN_WINDOWS_SECURITY') {
    if (process.platform === 'win32') {
      execFile('explorer.exe', ['windowsdefender://threatsettings'], () => {});
      return { ok: true, action, message: 'Opened Windows Security settings window for confirmation.' };
    }
    return { ok: false, action, error: 'Windows Security UI is available on Windows hosts only.' };
  }

  if (action === 'DEFENDER_QUICK_SCAN') {
    if (process.platform !== 'win32') {
      return { ok: false, action, error: 'Microsoft Defender Quick Scan requires Windows.' };
    }
    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Start-MpScan -ScanType QuickScan'],
        { timeout: 120000 }
      );
      psQueue.invalidate('diag:');
      return { ok: true, action, message: 'Microsoft Defender Quick Scan completed cleanly.' };
    } catch (e) {
      const msg = String(e.stderr || e.message || e);
      return { ok: false, action, error: `Defender Quick Scan failed: ${msg.slice(0, 180)}` };
    }
  }

  if (action === 'DEFENDER_UPDATE_SIGNATURES') {
    if (process.platform !== 'win32') {
      return { ok: false, action, error: 'Microsoft Defender signature update requires Windows.' };
    }
    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Update-MpSignature'],
        { timeout: 45000 }
      );
      psQueue.invalidate('diag:');
      return { ok: true, action, message: 'Microsoft Defender security intelligence signatures updated.' };
    } catch (e) {
      const msg = String(e.stderr || e.message || e);
      return { ok: false, action, error: `Signature update failed: ${msg.slice(0, 180)}` };
    }
  }

  return { ok: false, action, error: `Unsupported remediation action '${action}'.` };
}

module.exports = {
  runDiagnostics,
  getLastDiagnostics,
  getExtendedInventory,
  executeSafeRemediation,
  invalidateDiagnosticsCache: () => {
    psQueue.invalidate('diag:');
    psQueue.invalidate('inv:');
  },
};
