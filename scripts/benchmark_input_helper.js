const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');

const DEFAULT_EXE_PATH = path.resolve(__dirname, '..', 'native', 'input-helper', 'bin', 'cs-input-helper.exe');

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function runInputHelperBenchmark({ exePath = DEFAULT_EXE_PATH, count = 1000 } = {}) {
  if (!fs.existsSync(exePath)) {
    throw new Error(`cs-input-helper.exe not found at ${exePath}. Run npm run build:helper first.`);
  }

  const child = spawn(exePath, ['--dry-run', '--watchdog-ms', '4000'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const rl = readline.createInterface({ input: child.stdout });
  const pendingBySeq = new Map();
  let readyPayload = null;
  let readyResolve = null;
  let epochResolve = null;
  const latenciesMs = [];

  const readyPromise = new Promise((resolve) => {
    readyResolve = resolve;
  });
  const epochPromise = new Promise((resolve) => {
    epochResolve = resolve;
  });

  rl.on('line', (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch (_) {
      return;
    }
    if (msg.type === 'ready' && readyResolve) {
      readyPayload = msg;
      readyResolve(msg);
      readyResolve = null;
    } else if (msg.type === 'epoch_ack' && epochResolve) {
      epochResolve(msg);
      epochResolve = null;
    } else if (msg.type === 'ack' && Number.isInteger(msg.s)) {
      const startNs = pendingBySeq.get(msg.s);
      if (startNs !== undefined) {
        pendingBySeq.delete(msg.s);
        const diffMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        latenciesMs.push(diffMs);
        const cb = pendingBySeq.get(`cb:${msg.s}`);
        if (cb) {
          pendingBySeq.delete(`cb:${msg.s}`);
          cb();
        }
      }
    }
  });

  try {
    await readyPromise;
    child.stdin.write(JSON.stringify({ op: 'epoch', e: 1 }) + '\n');
    await epochPromise;

    const totalStartNs = process.hrtime.bigint();
    for (let s = 1; s <= count; s += 1) {
      await new Promise((resolve) => {
        pendingBySeq.set(s, process.hrtime.bigint());
        pendingBySeq.set(`cb:${s}`, resolve);
        child.stdin.write(
          JSON.stringify({
            op: 'mv',
            px: (s * 3) % 1920,
            py: (s * 2) % 1080,
            e: 1,
            s,
          }) + '\n'
        );
      });
    }
    const totalMs = Number(process.hrtime.bigint() - totalStartNs) / 1e6;

    const sorted = [...latenciesMs].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const round3 = (v) => Math.round(v * 1000) / 1000;

    return {
      ok: true,
      count: sorted.length,
      totalMs: round3(totalMs),
      avgMs: round3(sum / Math.max(1, sorted.length)),
      p50Ms: round3(percentile(sorted, 50)),
      p95Ms: round3(percentile(sorted, 95)),
      p99Ms: round3(percentile(sorted, 99)),
      maxMs: round3(sorted[sorted.length - 1] || 0),
      readyPayload,
    };
  } finally {
    rl.close();
    child.stdin.end();
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch (_) {}
        resolve();
      }, 500);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

if (require.main === module) {
  runInputHelperBenchmark()
    .then((res) => {
      console.log(
        `[benchmark_input_helper] ${res.count} events in ${res.totalMs}ms | avg=${res.avgMs}ms | p50=${res.p50Ms}ms | p95=${res.p95Ms}ms | p99=${res.p99Ms}ms | max=${res.maxMs}ms`
      );
    })
    .catch((err) => {
      console.error('[benchmark_input_helper] Failed:', err.message || err);
      process.exit(1);
    });
}

module.exports = { runInputHelperBenchmark };
