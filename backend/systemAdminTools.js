const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');

const { runQueuedPs, psQueue } = require('./psQueue');

const execFileAsync = promisify(execFile);

const ALLOWED_EVENT_LOGS = new Set(['Application', 'System', 'Security']);
const WINGET_ID_REGEX = /^[A-Za-z0-9._-]+$/;
const CRITICAL_STARTUP_GUARD = [
  'securityhealth',
  'windefend',
  'windows defender',
  'ctfmon',
  'explorer',
  'lsass',
  'csrss',
  'svchost',
];

function ipv4ToUint32(ip) {
  const parts = String(ip || '').trim().split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (let i = 0; i < 4; i++) {
    if (!/^\d{1,3}$/.test(parts[i])) return null;
    const n = Number(parts[i]);
    if (n < 0 || n > 255) return null;
    out = ((out << 8) | n) >>> 0;
  }
  return out;
}

function isPrivateOrLocalIp(ip) {
  const clean = String(ip || '').trim();
  if (!clean) return true;
  if (clean === '::1' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }
  const n = ipv4ToUint32(clean);
  if (n === null) return false;
  // 10.0.0.0/8, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 0.0.0.0/8
  if ((n >>> 24) === 10 || (n >>> 24) === 127 || (n >>> 24) === 0) return true;
  if ((n >>> 16) === ((169 << 8) | 254)) return true;
  if ((n >>> 16) === ((192 << 8) | 168)) return true;
  if ((n >>> 20) === ((172 << 4) | 1)) return true;
  return false;
}

function cidrToRange(cidr) {
  const parts = String(cidr || '').trim().split('/');
  if (parts.length !== 2) return null;
  const base = ipv4ToUint32(parts[0]);
  const prefix = Number(parts[1]);
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const start = (base & mask) >>> 0;
  const end = (start | (~mask >>> 0)) >>> 0;
  return { start, end };
}

function parseCsvLine(line) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

class LocalGeoIpIndex {
  constructor() {
    this.loadedPath = null;
    this.loadedAt = null;
    this.isStarter = false;
    this.entries = [];
  }

  clear() {
    this.loadedPath = null;
    this.loadedAt = null;
    this.isStarter = false;
    this.entries = [];
  }

  loadStarterDefaults() {
    const starterPath = path.join(__dirname, 'data', 'starter-geoip.csv');
    if (!fs.existsSync(starterPath)) {
      return { ok: false, error: 'Starter GeoIP dataset missing' };
    }
    const res = this.loadCsv(starterPath);
    if (res.ok) {
      this.isStarter = true;
      res.isStarter = true;
    }
    return res;
  }

  loadCsv(csvPath) {
    const clean = String(csvPath || '').trim();
    if (!clean) {
      this.clear();
      return { ok: true, loaded: false, count: 0 };
    }
    const resolved = path.resolve(clean);
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: `GeoIP CSV file not found: ${resolved}` };
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      return { ok: false, error: 'Selected GeoIP path is not a regular file' };
    }
    if (stat.size > 50 * 1024 * 1024) {
      return { ok: false, error: 'GeoIP CSV exceeds 50 MB size cap' };
    }

    const raw = fs.readFileSync(resolved, 'utf8');
    const lines = raw.split(/\r?\n/);
    const entries = [];
    const maxRows = 300000;

    for (let i = 0; i < lines.length && entries.length < maxRows; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const cols = parseCsvLine(trimmed);
      if (cols.length < 2) continue;

      // Skip header line
      const firstLower = cols[0].toLowerCase();
      if (firstLower === 'cidr' || firstLower === 'network' || firstLower === 'start_ip' || firstLower === 'ip_from') {
        continue;
      }

      if (cols[0].includes('/')) {
        const range = cidrToRange(cols[0]);
        if (!range) continue;
        entries.push({
          start: range.start,
          end: range.end,
          countryCode: (cols[1] || '??').slice(0, 8),
          countryName: (cols[2] || cols[1] || 'Unknown').slice(0, 80),
          org: (cols[3] || '').slice(0, 120) || null,
        });
      } else {
        const start = ipv4ToUint32(cols[0]);
        const end = ipv4ToUint32(cols[1]);
        if (start === null || end === null || end < start) continue;
        entries.push({
          start,
          end,
          countryCode: (cols[2] || '??').slice(0, 8),
          countryName: (cols[3] || cols[2] || 'Unknown').slice(0, 80),
          org: (cols[4] || '').slice(0, 120) || null,
        });
      }
    }

    entries.sort((a, b) => a.start - b.start);
    this.entries = entries;
    this.loadedPath = resolved;
    this.loadedAt = new Date().toISOString();
    this.isStarter = resolved.endsWith(`${path.sep}starter-geoip.csv`);
    return {
      ok: true,
      loaded: true,
      isStarter: this.isStarter,
      path: resolved,
      count: entries.length,
      loadedAt: this.loadedAt,
    };
  }

  getStatus() {
    return {
      loaded: Boolean(this.loadedPath && this.entries.length > 0),
      isStarter: Boolean(this.isStarter),
      path: this.loadedPath,
      count: this.entries.length,
      loadedAt: this.loadedAt,
    };
  }

  lookup(ip) {
    const clean = String(ip || '').trim();
    if (!net.isIP(clean)) {
      return { ok: false, ip: clean, error: 'Invalid IP address' };
    }
    if (isPrivateOrLocalIp(clean)) {
      return {
        ok: true,
        ip: clean,
        loaded: this.entries.length > 0,
        isPrivate: true,
        countryCode: 'LAN',
        countryName: 'Local / Private Network',
        org: 'RFC1918 / Loopback',
        message: 'Local or private network address',
      };
    }

    if (!this.loadedPath || this.entries.length === 0) {
      return {
        ok: true,
        ip: clean,
        loaded: false,
        isPrivate: false,
        countryCode: null,
        countryName: null,
        org: null,
        message: 'No local GeoIP database loaded',
      };
    }

    const target = ipv4ToUint32(clean);
    if (target === null) {
      return {
        ok: true,
        ip: clean,
        loaded: true,
        isPrivate: false,
        countryCode: null,
        countryName: 'IPv6 lookup not indexed',
        org: null,
        message: 'Local GeoIP index supports IPv4 CIDR/range rows only',
      };
    }

    let lo = 0;
    let hi = this.entries.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const row = this.entries[mid];
      if (target < row.start) {
        hi = mid - 1;
      } else if (target > row.end) {
        lo = mid + 1;
      } else {
        return {
          ok: true,
          ip: clean,
          loaded: true,
          matched: true,
          isPrivate: false,
          countryCode: row.countryCode,
          countryName: row.countryName,
          org: row.org,
          message: `${row.countryName} (${row.countryCode})${row.org ? ' • ' + row.org : ''}`,
        };
      }
    }

    return {
      ok: true,
      ip: clean,
      loaded: true,
      matched: false,
      isPrivate: false,
      countryCode: null,
      countryName: 'Unmapped Public IP',
      org: null,
      message: 'No matching prefix in loaded GeoIP CSV',
    };
  }
}

const geoIpIndex = new LocalGeoIpIndex();

async function queryEventLogs(opts = {}, deps = {}) {
  const logName = ALLOWED_EVENT_LOGS.has(opts.logName) ? opts.logName : 'Application';
  const level = String(opts.level || 'ALL').toUpperCase();
  const hours = Math.max(1, Math.min(720, Number(opts.hours) || 48));
  const limit = Math.max(10, Math.min(250, Number(opts.limit) || 80));
  const search = String(opts.search || '').trim().toLowerCase();

  if (process.platform !== 'win32' && !deps.execPs) {
    return {
      ok: false,
      logName,
      events: [],
      error: 'Windows Event Log viewer is only available on Windows hosts.',
    };
  }

  const levelMap = { CRITICAL: 1, ERROR: 2, WARNING: 3, INFO: 4 };
  const levelNum = levelMap[level] ? String(levelMap[level]) : '';

  const psScript = `
$ErrorActionPreference = 'Stop'
$filter = @{ LogName = $env:CS_EV_LOG; StartTime = (Get-Date).AddHours(-[int]$env:CS_EV_HOURS) }
if ($env:CS_EV_LEVEL) { $filter.Level = [int]$env:CS_EV_LEVEL }
Get-WinEvent -FilterHashtable $filter -MaxEvents ([int]$env:CS_EV_LIMIT) | Select-Object TimeCreated, Id, LevelDisplayName, ProviderName, Message | ConvertTo-Json -Compress
`;

  const env = {
    CS_EV_LOG: logName,
    CS_EV_HOURS: String(hours),
    CS_EV_LIMIT: String(limit),
    CS_EV_LEVEL: levelNum,
  };

  try {
    const raw = deps.execPs
      ? await deps.execPs(psScript, { env })
      : await runQueuedPs(psScript, {
          timeoutMs: 6500,
          cacheKey: `admin:ev:${logName}:${levelNum}:${hours}:${limit}`,
          ttlMs: 8000,
          env,
        });

    const trimmed = String(raw || '').trim();
    if (!trimmed) {
      return { ok: true, logName, events: [] };
    }
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const events = arr
      .map((ev) => ({
        timeCreated: ev.TimeCreated ? String(ev.TimeCreated) : new Date().toISOString(),
        eventId: Number(ev.Id || 0),
        level: String(ev.LevelDisplayName || 'Information'),
        provider: String(ev.ProviderName || 'Windows'),
        message: String(ev.Message || '').replace(/\r?\n/g, ' ').slice(0, 600),
      }))
      .filter((ev) => {
        if (!search) return true;
        return (
          ev.provider.toLowerCase().includes(search) ||
          ev.message.toLowerCase().includes(search) ||
          String(ev.eventId).includes(search)
        );
      });

    return { ok: true, logName, events };
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (/No events were found/i.test(msg)) {
      return { ok: true, logName, events: [] };
    }
    const accessDenied = /UnauthorizedAccess|Access.*denied|attempt.*unauthorized/i.test(msg);
    return {
      ok: false,
      accessDenied,
      logName,
      events: [],
      error: accessDenied
        ? `Access denied reading '${logName}' Event Log (Security log requires Administrator or Event Log Readers privileges).`
        : msg.slice(0, 300),
    };
  }
}

async function listStartupAndTasks(deps = {}) {
  if (process.platform !== 'win32' && !deps.execPs) {
    return {
      ok: false,
      startupItems: [],
      scheduledTasks: [],
      error: 'Startup and Scheduled Tasks manager requires Windows.',
    };
  }

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$startup = @()
$runPaths = @(
  @{ Path = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; Scope = 'HKCU'; Enabled = $true },
  @{ Path = 'HKCU:\\Software\\CyberShield\\DisabledStartup'; Scope = 'HKCU'; Enabled = $false },
  @{ Path = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; Scope = 'HKLM'; Enabled = $true }
)
foreach ($rp in $runPaths) {
  if (Test-Path $rp.Path) {
    $props = Get-ItemProperty -Path $rp.Path
    foreach ($p in $props.PSObject.Properties) {
      if ($p.Name -notlike 'PS*') {
        $cmd = [string]$p.Value
        $exe = $cmd
        if ($exe.StartsWith('"')) {
          $idx = $exe.IndexOf('"', 1)
          if ($idx -gt 1) { $exe = $exe.Substring(1, $idx - 1) }
        } else {
          $exe = ($exe -split '\\s+')[0]
        }
        $signed = $null
        if ($exe -and (Test-Path $exe)) {
          $sig = Get-AuthenticodeSignature -FilePath $exe
          $signed = [string]$sig.Status
        }
        $startup += [PSCustomObject]@{
          id = "$($rp.Scope)::$($p.Name)"
          name = $p.Name
          command = $cmd
          location = $rp.Path
          scope = $rp.Scope
          enabled = $rp.Enabled
          signatureStatus = $signed
        }
      }
    }
  }
}
$tasks = Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\\Microsoft\\Windows\\*' } | Select-Object -First 40 TaskName, TaskPath, State | ForEach-Object {
  $exe = ''
  if ($_.Actions -and $_.Actions[0] -and $_.Actions[0].Execute) { $exe = [string]$_.Actions[0].Execute }
  [PSCustomObject]@{
    id = "$($_.TaskPath)$($_.TaskName)"
    name = $_.TaskName
    taskPath = $_.TaskPath
    state = [string]$_.State
    enabled = ([string]$_.State -ne 'Disabled')
    command = $exe
  }
}
[PSCustomObject]@{ startupItems = $startup; scheduledTasks = $tasks } | ConvertTo-Json -Depth 4 -Compress
`;

  try {
    const raw = deps.execPs
      ? await deps.execPs(psScript)
      : await runQueuedPs(psScript, {
          timeoutMs: 6500,
          cacheKey: 'admin:startup_tasks',
          ttlMs: 12000,
        });
    const parsed = raw && raw.trim() ? JSON.parse(raw.trim()) : {};
    const startupItems = Array.isArray(parsed.startupItems)
      ? parsed.startupItems
      : parsed.startupItems
      ? [parsed.startupItems]
      : [];
    const scheduledTasks = Array.isArray(parsed.scheduledTasks)
      ? parsed.scheduledTasks
      : parsed.scheduledTasks
      ? [parsed.scheduledTasks]
      : [];
    return {
      ok: true,
      startupItems: startupItems.map((item) => ({
        ...item,
        criticalGuard: CRITICAL_STARTUP_GUARD.some((g) =>
          `${item.name || ''} ${item.command || ''}`.toLowerCase().includes(g)
        ),
      })),
      scheduledTasks: scheduledTasks.map((t) => ({
        ...t,
        criticalGuard: String(t.taskPath || '').toLowerCase().startsWith('\\microsoft\\windows\\'),
      })),
    };
  } catch (err) {
    return {
      ok: false,
      startupItems: [],
      scheduledTasks: [],
      error: String(err && err.message ? err.message : err).slice(0, 300),
    };
  }
}

async function toggleStartupOrTask(params, persistenceStore, deps = {}) {
  const { itemKind, id, name, location, taskPath = '\\', enable } = params || {};
  const lowerCombined = `${name || ''} ${location || ''} ${taskPath || ''}`.toLowerCase();
  if (CRITICAL_STARTUP_GUARD.some((g) => lowerCombined.includes(g)) || lowerCombined.startsWith('\\microsoft\\windows\\')) {
    return { ok: false, error: 'Refused to modify critical Windows system entry or Microsoft Defender service.' };
  }

  if (process.platform !== 'win32' && !deps.execPs) {
    return { ok: false, error: 'Startup/Task toggling requires Windows.' };
  }

  let resultMeta = {};
  try {
    if (itemKind === 'STARTUP_ITEM') {
      const psScript = `
$ErrorActionPreference = 'Stop'
$name = $env:CS_SU_NAME
$enable = ($env:CS_SU_ENABLE -eq '1')
$activePath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
$disabledPath = 'HKCU:\\Software\\CyberShield\\DisabledStartup'
if (!(Test-Path $disabledPath)) { New-Item -Path $disabledPath -Force | Out-Null }
if ($enable) {
  $val = (Get-ItemProperty -Path $disabledPath -Name $name -ErrorAction Stop).$name
  if (!(Test-Path $activePath)) { New-Item -Path $activePath -Force | Out-Null }
  Set-ItemProperty -Path $activePath -Name $name -Value $val
  Remove-ItemProperty -Path $disabledPath -Name $name
} else {
  $val = (Get-ItemProperty -Path $activePath -Name $name -ErrorAction Stop).$name
  Set-ItemProperty -Path $disabledPath -Name $name -Value $val
  Remove-ItemProperty -Path $activePath -Name $name
}
Write-Output 'OK'
`;
      if (String(location || '').toUpperCase().includes('HKLM')) {
        return {
          ok: false,
          error: 'Modifying machine-wide HKLM Run entries requires running CyberShield elevated as Administrator. HKCU items can be toggled directly.',
        };
      }
      if (deps.execPs) {
        await deps.execPs(psScript, { env: { CS_SU_NAME: name, CS_SU_ENABLE: enable ? '1' : '0' } });
      } else {
        await runQueuedPs(psScript, {
          timeoutMs: 4500,
          env: { CS_SU_NAME: name, CS_SU_ENABLE: enable ? '1' : '0' },
        });
      }
      resultMeta = { itemKind, name, enable, scope: 'HKCU' };
    } else {
      const psScript = `
$ErrorActionPreference = 'Stop'
if ($env:CS_SU_ENABLE -eq '1') {
  Enable-ScheduledTask -TaskName $env:CS_TASK_NAME -TaskPath $env:CS_TASK_PATH | Out-Null
} else {
  Disable-ScheduledTask -TaskName $env:CS_TASK_NAME -TaskPath $env:CS_TASK_PATH | Out-Null
}
Write-Output 'OK'
`;
      const env = {
        CS_TASK_NAME: name,
        CS_TASK_PATH: taskPath || '\\',
        CS_SU_ENABLE: enable ? '1' : '0',
      };
      if (deps.execPs) {
        await deps.execPs(psScript, { env });
      } else {
        await runQueuedPs(psScript, { timeoutMs: 4500, env });
      }
      resultMeta = { itemKind, name, taskPath, enable };
    }

    psQueue.invalidate('admin:startup_tasks');
    psQueue.invalidate('inv:startup');

    const actionId = `rem-su-${crypto.randomUUID()}`;
    if (persistenceStore && persistenceStore.isReady()) {
      await persistenceStore.upsertRemediationAction({
        id: actionId,
        actionType: itemKind === 'STARTUP_ITEM' ? 'TOGGLE_STARTUP' : 'TOGGLE_SCHEDULED_TASK',
        target: `${name} (${id})`,
        metadata: resultMeta,
        status: enable ? 'UNDONE' : 'ACTIVE',
      });
      await persistenceStore.appendPolicyAudit({
        itemId: id,
        status: enable ? 'RESTORED' : 'DISABLED',
        actionLabel: `${enable ? 'Enabled' : 'Disabled'} ${itemKind === 'STARTUP_ITEM' ? 'Startup Item' : 'Scheduled Task'}: ${name}`,
        details: resultMeta,
      });
    }

    return { ok: true, id, enable, message: `${enable ? 'Enabled' : 'Disabled'} ${name}.` };
  } catch (err) {
    const msg = String(err && err.message ? err.message : err).slice(0, 300);
    if (persistenceStore && persistenceStore.isReady()) {
      await persistenceStore.appendPolicyAudit({
        itemId: id,
        status: 'FAILED',
        actionLabel: `Failed to ${enable ? 'enable' : 'disable'} ${name}`,
        details: { itemKind, error: msg },
      });
    }
    return { ok: false, error: msg };
  }
}

function parseWingetUpgradeTable(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  const sepIdx = lines.findIndex((l) => /^-{5,}/.test(l.trim()));
  if (sepIdx <= 0) return [];
  const headerLine = lines[sepIdx - 1] || '';
  const idIdx = headerLine.indexOf('Id');
  const verIdx = headerLine.indexOf('Version');
  const availIdx = headerLine.indexOf('Available');
  const srcIdx = headerLine.indexOf('Source');

  const updates = [];
  for (let i = sepIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || /^\d+\s+upgrades available/i.test(trimmed)) break;

    if (idIdx > 0 && verIdx > idIdx && availIdx > verIdx) {
      const name = line.slice(0, idIdx).trim();
      const id = line.slice(idIdx, verIdx).trim();
      const currentVersion = line.slice(verIdx, availIdx).trim();
      const availableVersion = (srcIdx > availIdx ? line.slice(availIdx, srcIdx) : line.slice(availIdx)).trim();
      const source = srcIdx > availIdx ? line.slice(srcIdx).trim() : 'winget';
      if (id && WINGET_ID_REGEX.test(id)) {
        updates.push({ name: name || id, id, currentVersion, availableVersion, source });
      }
    } else {
      const parts = trimmed.split(/\s{2,}/);
      if (parts.length >= 4 && WINGET_ID_REGEX.test(parts[1])) {
        updates.push({
          name: parts[0],
          id: parts[1],
          currentVersion: parts[2],
          availableVersion: parts[3],
          source: parts[4] || 'winget',
        });
      }
    }
  }
  return updates;
}

async function checkWingetUpdates(deps = {}) {
  if (process.platform !== 'win32' && !deps.execWinget) {
    return { ok: false, available: false, updates: [], error: 'winget software updater requires Windows.' };
  }
  try {
    const out = deps.execWinget
      ? await deps.execWinget(['upgrade', '--accept-source-agreements', '--disable-interactivity'])
      : await psQueue.cached('admin:winget_list', 45000, async () => {
          const { stdout } = await execFileAsync(
            'winget',
            ['upgrade', '--accept-source-agreements', '--disable-interactivity'],
            { timeout: 15000, maxBuffer: 4 * 1024 * 1024 }
          );
          return stdout;
        });

    const updates = parseWingetUpgradeTable(out);
    return {
      ok: true,
      available: true,
      updates,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    if (err && err.code === 'ENOENT') {
      return {
        ok: false,
        available: false,
        updates: [],
        error: 'winget (Windows Package Manager) is not installed on this system.',
      };
    }
    return {
      ok: false,
      available: true,
      updates: [],
      error: msg.slice(0, 300),
    };
  }
}

async function runWingetUpgrade(packageId, persistenceStore, deps = {}) {
  const cleanId = String(packageId || '').trim();
  if (!WINGET_ID_REGEX.test(cleanId)) {
    return { ok: false, error: 'Invalid winget package identifier.' };
  }
  if (process.platform !== 'win32' && !deps.execWinget) {
    return { ok: false, error: 'winget upgrade requires Windows.' };
  }
  try {
    const stdout = deps.execWinget
      ? await deps.execWinget([
          'upgrade',
          '--id',
          cleanId,
          '-e',
          '--accept-package-agreements',
          '--accept-source-agreements',
          '--disable-interactivity',
        ])
      : (
          await execFileAsync(
            'winget',
            [
              'upgrade',
              '--id',
              cleanId,
              '-e',
              '--accept-package-agreements',
              '--accept-source-agreements',
              '--disable-interactivity',
            ],
            { timeout: 120000, maxBuffer: 4 * 1024 * 1024 }
          )
        ).stdout;

    psQueue.invalidate('admin:winget_list');
    if (persistenceStore && persistenceStore.isReady()) {
      await persistenceStore.appendPolicyAudit({
        itemId: `winget:${cleanId}`,
        status: 'UPDATED',
        actionLabel: `Updated package via winget: ${cleanId}`,
        details: { packageId: cleanId, outputPreview: String(stdout || '').slice(-220) },
      });
    }
    return { ok: true, packageId: cleanId, output: String(stdout || '').trim().slice(-500) };
  } catch (err) {
    const msg = String(err && err.message ? err.message : err).slice(0, 300);
    if (persistenceStore && persistenceStore.isReady()) {
      await persistenceStore.appendPolicyAudit({
        itemId: `winget:${cleanId}`,
        status: 'FAILED',
        actionLabel: `Failed winget upgrade: ${cleanId}`,
        details: { packageId: cleanId, error: msg },
      });
    }
    return { ok: false, error: msg };
  }
}

module.exports = {
  geoIpIndex,
  LocalGeoIpIndex,
  queryEventLogs,
  listStartupAndTasks,
  toggleStartupOrTask,
  parseWingetUpgradeTable,
  checkWingetUpdates,
  runWingetUpgrade,
  isPrivateOrLocalIp,
};
