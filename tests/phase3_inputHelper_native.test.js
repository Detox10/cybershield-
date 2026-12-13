const assert = require('assert');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');

const {
  computeFileSha256,
  EXE_PATH,
  HASH_JSON_PATH,
} = require('../scripts/build_input_helper');
const { runInputHelperBenchmark } = require('../scripts/benchmark_input_helper');

function spawnHelper(args = []) {
  const child = spawn(EXE_PATH, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const rl = readline.createInterface({ input: child.stdout });
  const events = [];
  const waiters = [];

  rl.on('line', (line) => {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (_) {
      return;
    }
    events.push(parsed);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const w = waiters[i];
      if (w.predicate(parsed)) {
        waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(parsed);
      }
    }
  });

  const waitForEvent = (predicate, timeoutMs = 2000) => {
    const existing = events.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const entry = { predicate, resolve, timer: null };
      entry.timer = setTimeout(() => {
        const idx = waiters.indexOf(entry);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for helper event after ${timeoutMs}ms`));
      }, timeoutMs);
      waiters.push(entry);
    });
  };

  const send = (obj) => {
    child.stdin.write(JSON.stringify(obj) + '\n');
  };

  const close = async () => {
    rl.close();
    if (!child.stdin.destroyed) child.stdin.end();
    return new Promise((resolve) => {
      if (child.exitCode !== null) {
        resolve(child.exitCode);
        return;
      }
      const t = setTimeout(() => {
        try {
          child.kill();
        } catch (_) {}
        resolve(child.exitCode);
      }, 1000);
      child.once('exit', (code) => {
        clearTimeout(t);
        resolve(code);
      });
    });
  };

  return { child, events, waitForEvent, send, close };
}

async function main() {
  console.log('--- CyberShield Phase 3.1 C# Input Helper Native Binary Tests ---');

  // 1. Build, Manifest & SHA-256 Integrity Verification
  assert(fs.existsSync(EXE_PATH), `Missing compiled helper binary at ${EXE_PATH}`);
  assert(fs.existsSync(HASH_JSON_PATH), `Missing hash metadata at ${HASH_JSON_PATH}`);

  const meta = JSON.parse(fs.readFileSync(HASH_JSON_PATH, 'utf8'));
  const actualSha = computeFileSha256(EXE_PATH);
  assert.strictEqual(meta.filename, 'cs-input-helper.exe');
  assert.strictEqual(meta.sha256.toLowerCase(), actualSha);
  assert(meta.sizeBytes > 10000);

  const manifestRaw = fs.readFileSync(path.join(__dirname, '..', 'native', 'input-helper', 'app.manifest'), 'utf8');
  assert(manifestRaw.includes('PerMonitorV2'));
  assert(manifestRaw.includes('uiAccess="false"'));
  assert(!manifestRaw.includes('uiAccess="true"'));

  const h1 = spawnHelper(['--dry-run', '--exclude-pid', '1234,5678']);
  try {
    const ready = await h1.waitForEvent((e) => e.type === 'ready');
    assert.strictEqual(ready.dryRun, true);
    assert.strictEqual(ready.dpiAware, 'PerMonitorV2');
    assert.strictEqual(ready.inputStructSize, 40, 'Win32 x64 INPUT struct must be 40 bytes');
    assert.deepStrictEqual(ready.excludedPids, [1234, 5678]);
    console.log(`✓ Test 1 Passed: Build SHA-256 (${actualSha.slice(0, 12)}...), PerMonitorV2 & inputStructSize=40 verified`);

    // 2. Epoch Gate & Stale-Epoch Rejection
    h1.send({ op: 'mv', px: 100, py: 100, e: 0, s: 1 });
    const drop0 = await h1.waitForEvent((e) => e.type === 'dropped' && e.s === 1);
    assert.strictEqual(drop0.reason, 'STALE_EPOCH');

    h1.send({ op: 'key', code: 'KeyA', dn: true, e: 1, s: 2 });
    const drop1 = await h1.waitForEvent((e) => e.type === 'dropped' && e.s === 2);
    assert.strictEqual(drop1.reason, 'STALE_EPOCH');

    h1.send({ op: 'epoch', e: 1, s: 3 });
    const ep1 = await h1.waitForEvent((e) => e.type === 'epoch_ack' && e.e === 1);
    assert.strictEqual(ep1.released, 0);

    h1.send({ op: 'btn', b: 'l', dn: true, e: 1, s: 4 });
    h1.send({ op: 'key', code: 'KeyA', dn: true, e: 1, s: 5 });
    await h1.waitForEvent((e) => e.type === 'ack' && e.s === 5);

    // Bumping epoch automatically releases both held inputs & rejects old epoch=1
    h1.send({ op: 'epoch', e: 2, s: 6 });
    const ep2 = await h1.waitForEvent((e) => e.type === 'epoch_ack' && e.e === 2);
    assert.strictEqual(ep2.released, 2);

    h1.send({ op: 'mv', px: 250, py: 250, e: 1, s: 7 });
    const dropLate = await h1.waitForEvent((e) => e.type === 'dropped' && e.s === 7);
    assert.strictEqual(dropLate.reason, 'STALE_EPOCH');
    assert.strictEqual(dropLate.currentEpoch, 2);
    console.log('✓ Test 2 Passed: Epoch gate & automatic held-input release on epoch bump verified');

    // 3. Explicit relall, Scancode / Extended / Unicode & Ctrl+Alt+Del Block
    h1.send({ op: 'key', code: 'ArrowRight', dn: true, e: 2, s: 10 });
    const ackArrow = await h1.waitForEvent((e) => e.type === 'ack' && e.s === 10);
    assert.strictEqual(ackArrow.scan, 0x4d);
    assert.strictEqual(ackArrow.extended, true);

    h1.send({ op: 'key', code: 'NumpadEnter', dn: true, e: 2, s: 11 });
    const ackNpEnt = await h1.waitForEvent((e) => e.type === 'ack' && e.s === 11);
    assert.strictEqual(ackNpEnt.scan, 0x1c);
    assert.strictEqual(ackNpEnt.extended, true);

    h1.send({ op: 'txt', s: 'éñ', seq: 12, e: 2 });
    const ackTxt = await h1.waitForEvent((e) => e.type === 'ack' && e.s === 12);
    assert.strictEqual(ackTxt.op, 'txt');
    assert.strictEqual(ackTxt.len, 2);

    h1.send({ op: 'relall', s: 13 });
    const relAck = await h1.waitForEvent((e) => e.type === 'relall_ack' && e.s === 13);
    assert.strictEqual(relAck.released, 2);

    // Hold Ctrl + Alt + send Delete -> blocked with SAS_CTRL_ALT_DEL_BLOCKED
    h1.send({ op: 'key', code: 'ControlLeft', dn: true, e: 2, s: 14 });
    h1.send({ op: 'key', code: 'AltLeft', dn: true, e: 2, s: 15 });
    h1.send({ op: 'key', code: 'Delete', dn: true, e: 2, s: 16 });
    const cadDrop = await h1.waitForEvent((e) => e.type === 'dropped' && e.s === 16);
    assert.strictEqual(cadDrop.reason, 'SAS_CTRL_ALT_DEL_BLOCKED');

    h1.send({ op: 'relall', s: 17 });
    const relCad = await h1.waitForEvent((e) => e.type === 'relall_ack' && e.s === 17);
    assert.strictEqual(relCad.released, 2);
    console.log('✓ Test 3 Passed: Scancodes, extended keys, UTF-16 unicode, relall & Ctrl+Alt+Del block verified');
  } finally {
    const exitCode = await h1.close();
    assert.strictEqual(exitCode, 0, 'Helper must exit cleanly with code 0 on stdin EOF');
  }

  // 4. Watchdog Auto-Release & Stdin EOF Exit Test
  const hWd = spawnHelper(['--dry-run', '--watchdog-ms', '250']);
  try {
    await hWd.waitForEvent((e) => e.type === 'ready');
    hWd.send({ op: 'epoch', e: 1, s: 1 });
    await hWd.waitForEvent((e) => e.type === 'epoch_ack' && e.e === 1);

    hWd.send({ op: 'key', code: 'ControlLeft', dn: true, e: 1, s: 2 });
    hWd.send({ op: 'key', code: 'ShiftLeft', dn: true, e: 1, s: 3 });
    hWd.send({ op: 'btn', b: 'r', dn: true, e: 1, s: 4 });
    await hWd.waitForEvent((e) => e.type === 'ack' && e.s === 4);

    // Stop sending {op:"hb"} and expect automatic watchdog release ~250-900ms
    const wdEvt = await hWd.waitForEvent((e) => e.type === 'watchdog', 1500);
    assert.strictEqual(wdEvt.reason, 'HEARTBEAT_TIMEOUT');
    assert.strictEqual(wdEvt.released, 3);
    console.log(`✓ Test 4 Passed: Heartbeat watchdog released ${wdEvt.released} held inputs automatically`);
  } finally {
    const wdExit = await hWd.close();
    assert.strictEqual(wdExit, 0);
  }

  // 5. 1,000-Event Pipe Latency Benchmark (<16 ms at p95)
  const bench = await runInputHelperBenchmark({ exePath: EXE_PATH, count: 1000 });
  assert.strictEqual(bench.ok, true);
  assert.strictEqual(bench.count, 1000);
  assert(bench.p50Ms < 5, `Expected p50 < 5ms, got ${bench.p50Ms}ms`);
  assert(bench.p95Ms < 16, `Expected p95 < 16ms, got ${bench.p95Ms}ms`);
  console.log(
    `✓ Test 5 Passed: 1000-event pipe benchmark p50=${bench.p50Ms}ms, p95=${bench.p95Ms}ms, p99=${bench.p99Ms}ms, max=${bench.maxMs}ms`
  );

  console.log('\nALL PHASE 3.1 C# INPUT HELPER BINARY TESTS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
