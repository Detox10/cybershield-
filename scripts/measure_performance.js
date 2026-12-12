const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'out');
const electronBinary = require('electron');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getBridgeStatus(port = 18492) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}/api/extension/status`, { timeout: 1000 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

function walkSizes(dir) {
  let totalBytes = 0;
  let jsBytes = 0;
  let fileCount = 0;
  if (!fs.existsSync(dir)) return { totalBytes, jsBytes, fileCount };
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = walkSizes(full);
      totalBytes += sub.totalBytes;
      jsBytes += sub.jsBytes;
      fileCount += sub.fileCount;
    } else if (entry.isFile()) {
      const sz = fs.statSync(full).size;
      totalBytes += sz;
      fileCount += 1;
      if (entry.name.endsWith('.js')) jsBytes += sz;
    }
  }
  return { totalBytes, jsBytes, fileCount };
}

function measureOutBundle() {
  const all = walkSizes(OUT_DIR);
  const indexHtmlPath = path.join(OUT_DIR, 'index.html');
  let initialPageChunkKb = 0;
  let initialChunksTotalKb = 0;
  if (fs.existsSync(indexHtmlPath)) {
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    const srcs = [...html.matchAll(/src="(\/_next\/static\/chunks\/[^"]+\.js)"/g)].map((m) => m[1]);
    for (const rel of srcs) {
      const full = path.join(OUT_DIR, rel.replace(/^\//, ''));
      if (fs.existsSync(full)) {
        const kb = fs.statSync(full).size / 1024;
        initialChunksTotalKb += kb;
        if (rel.includes('/app/page-')) initialPageChunkKb = kb;
      }
    }
  }
  return {
    outTotalMb: Number((all.totalBytes / (1024 * 1024)).toFixed(2)),
    outTotalJsKb: Number((all.jsBytes / 1024).toFixed(1)),
    initialPageChunkKb: Number(initialPageChunkKb.toFixed(1)),
    initialIndexHtmlChunksKb: Number(initialChunksTotalKb.toFixed(1)),
    fileCount: all.fileCount,
  };
}

function sampleElectronProcessTree(rootPid) {
  if (process.platform !== 'win32') return { rssMb: 0, cpuSec: 0, procCount: 0 };
  try {
    const ps = `
      $all = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" -ErrorAction SilentlyContinue | Select-Object ProcessId,ParentProcessId,WorkingSetSize
      $p = Get-Process electron -ErrorAction SilentlyContinue
      $rss = ($p | Measure-Object -Property WorkingSet64 -Sum).Sum
      $cpu = ($p | Measure-Object -Property CPU -Sum).Sum
      [PSCustomObject]@{ rssMb=[math]::Round(($rss / 1MB), 1); cpuSec=[math]::Round(($cpu), 3); procCount=($p | Measure-Object).Count } | ConvertTo-Json -Compress
    `;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8',
      timeout: 5000,
    });
    return JSON.parse(String(out || '{}').trim());
  } catch (_) {
    return { rssMb: 0, cpuSec: 0, procCount: 0 };
  }
}

async function runBenchmark({ extraArgs = [], label = 'visible' } = {}) {
  const bundle = measureOutBundle();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-perf-'));
  const tempAppData = path.join(tmpRoot, 'appdata');
  const tempUserData = path.join(tmpRoot, 'userdata');
  fs.mkdirSync(tempAppData, { recursive: true });
  fs.mkdirSync(tempUserData, { recursive: true });

  const childEnv = { ...process.env, APPDATA: tempAppData, LOCALAPPDATA: tempAppData };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  const startMs = Date.now();
  const child = spawn(
    electronBinary,
    [ROOT, `--user-data-dir=${tempUserData}`, ...extraArgs],
    { cwd: ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let startupMs = null;
  try {
    for (let i = 0; i < 30; i += 1) {
      await sleep(250);
      if (child.exitCode !== null) break;
      try {
        const res = await getBridgeStatus(18492);
        if (res.status === 200 && res.body?.status === 'ONLINE') {
          startupMs = Date.now() - startMs;
          break;
        }
      } catch (_) {}
    }

    // Settle 3.5s after ready, then measure idle CPU delta across 3s window
    await sleep(3500);
    const s1 = sampleElectronProcessTree(child.pid);
    const t1 = Date.now();
    await sleep(3000);
    const s2 = sampleElectronProcessTree(child.pid);
    const elapsedSec = Math.max(0.5, (Date.now() - t1) / 1000);
    const cpuDeltaSec = Math.max(0, (s2.cpuSec || 0) - (s1.cpuSec || 0));
    const cores = os.cpus().length || 1;
    const idleCpuPercent = Number(Math.min(100, (cpuDeltaSec / (elapsedSec * cores)) * 100).toFixed(2));

    return {
      label,
      measuredAt: new Date().toISOString(),
      startupMs,
      rssMb: s2.rssMb,
      procCount: s2.procCount,
      idleCpuPercent,
      bundle,
    };
  } finally {
    try { child.kill('SIGTERM'); } catch (_) {}
    await sleep(400);
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch (_) {}
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

async function main() {
  const minimized = process.argv.includes('--minimized');
  const label = process.argv.includes('--after') ? 'AFTER' : 'BEFORE';
  const result = await runBenchmark({
    label: minimized ? `${label}_MINIMIZED` : label,
    extraArgs: minimized ? ['--start-minimized'] : [],
  });
  console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Benchmark error:', err);
    process.exit(1);
  });
}

module.exports = { runBenchmark, measureOutBundle };
