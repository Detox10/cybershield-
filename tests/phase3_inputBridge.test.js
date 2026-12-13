const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const {
  InputBridge,
  UI_PAUSE_MESSAGE,
  resolveInputHelperPaths,
  verifyInputHelperIntegrity,
  mapNormalizedToPhysicalPoint,
  normalizePhysicalToVirtualDesktop,
} = require('../backend/inputBridge');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function createFakeProcessFactory() {
  const spawnedChildren = [];
  const spawnFn = (exePath, args, opts) => {
    const child = new EventEmitter();
    child.pid = 40000 + spawnedChildren.length;
    child.exitCode = null;
    child.stdinLines = [];
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;

    let buf = '';
    child.stdin.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const parts = buf.split(/\r?\n/);
      buf = parts.pop() || '';
      for (const line of parts) {
        if (!line.trim()) continue;
        try {
          child.stdinLines.push(JSON.parse(line));
        } catch (_) {}
      }
    });

    child.emitStdout = (obj) => {
      child.stdout.write(JSON.stringify(obj) + '\n');
    };

    child.kill = () => {
      child.killed = true;
      if (child.exitCode === null) {
        child.exitCode = 0;
        child.emit('exit', 0, null);
      }
    };

    const origEnd = child.stdin.end.bind(child.stdin);
    child.stdin.end = (...endArgs) => {
      origEnd(...endArgs);
      if (child.exitCode === null) {
        setImmediate(() => {
          if (child.exitCode === null) {
            child.exitCode = 0;
            child.emit('exit', 0, null);
          }
        });
      }
    };

    spawnedChildren.push(child);
    setImmediate(() => {
      child.emitStdout({
        type: 'ready',
        pid: child.pid,
        dryRun: true,
        dpiAware: 'PerMonitorV2',
        inputStructSize: 40,
        args,
      });
    });
    return child;
  };
  return { spawnFn, spawnedChildren };
}

async function main() {
  console.log('--- CyberShield Phase 3.2 InputBridge Supervisor & DPI Math Tests ---');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-p32-bridge-'));

  try {
    // =========================================================================
    // 1. SHA-256 Integrity & Tamper Refusal Tests
    // =========================================================================
    const devPaths = resolveInputHelperPaths({ appIsPackaged: false });
    assert(devPaths.helperPath.endsWith(path.join('native', 'input-helper', 'bin', 'cs-input-helper.exe')));
    assert(devPaths.hashManifestPath.endsWith(path.join('out', 'cs-input-helper.hash.json')));

    const pkgPaths = resolveInputHelperPaths({
      appIsPackaged: true,
      resourcesPath: 'C:\\Program Files\\CyberShield\\resources',
      appPath: 'C:\\Program Files\\CyberShield\\resources\\app.asar',
    });
    assert.strictEqual(pkgPaths.helperPath, path.join('C:\\Program Files\\CyberShield\\resources', 'input-helper', 'cs-input-helper.exe'));
    assert.strictEqual(pkgPaths.hashManifestPath, path.join('C:\\Program Files\\CyberShield\\resources\\app.asar', 'out', 'cs-input-helper.hash.json'));

    const realIntegrity = verifyInputHelperIntegrity(devPaths);
    assert.strictEqual(realIntegrity.ok, true);
    assert.strictEqual(realIntegrity.sha256.length, 64);

    // Tampered copy (flip 1 byte) MUST refuse to spawn
    const badExe = path.join(tmpDir, 'tampered.exe');
    const rawExeBuf = Buffer.from(fs.readFileSync(devPaths.helperPath));
    rawExeBuf[rawExeBuf.length - 1] ^= 0xff;
    fs.writeFileSync(badExe, rawExeBuf);

    let spawnCalled = false;
    const tamperedBridge = new InputBridge({
      helperPath: badExe,
      hashManifestPath: devPaths.hashManifestPath,
      spawnFn: () => {
        spawnCalled = true;
        throw new Error('Should never spawn tampered helper');
      },
    });
    const tamperStart = await tamperedBridge.start();
    assert.strictEqual(tamperStart.ok, false);
    assert.strictEqual(tamperStart.code, 'HELPER_HASH_MISMATCH');
    assert.strictEqual(spawnCalled, false);

    assert.strictEqual(verifyInputHelperIntegrity({ helperPath: devPaths.helperPath, hashManifestPath: path.join(tmpDir, 'nope.json') }).code, 'HELPER_MANIFEST_MISSING');
    assert.strictEqual(verifyInputHelperIntegrity({ helperPath: path.join(tmpDir, 'nope.exe'), hashManifestPath: devPaths.hashManifestPath }).code, 'HELPER_BINARY_MISSING');
    const badJson = path.join(tmpDir, 'bad.json');
    fs.writeFileSync(badJson, '{bad', 'utf8');
    assert.strictEqual(verifyInputHelperIntegrity({ helperPath: devPaths.helperPath, hashManifestPath: badJson }).code, 'HELPER_MANIFEST_INVALID');
    console.log('✓ Test 1 Passed: SHA-256 verification & tamper-refusal verified');

    // =========================================================================
    // 2. PerMonitorV2 Multi-Monitor & Mixed-DPI Coordinate Math Tests
    // =========================================================================
    // 2a. Single 1920x1080 @ 100%
    const single100 = [{ id: '1', primary: true, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }];
    assert.strictEqual(mapNormalizedToPhysicalPoint({ displayId: '1', x: 0, y: 0, displays: single100 }).px, 0);
    assert.strictEqual(mapNormalizedToPhysicalPoint({ displayId: '1', x: 1, y: 1, displays: single100 }).px, 1919);
    assert.strictEqual(mapNormalizedToPhysicalPoint({ displayId: '1', x: 1, y: 1, displays: single100 }).py, 1079);

    // 2b. Mixed DPI: Primary 1920x1080@100% + Secondary 2560x1440@150% (1707x960 DIP at x=1920)
    const dualMixed = [
      { id: '1', primary: true, scaleFactor: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: '2', primary: false, scaleFactor: 1.5, bounds: { x: 1920, y: 0, width: 1707, height: 960 } },
    ];
    const dipToScreenMixed = (pt) => {
      if (pt.x >= 1920) {
        return { x: Math.round(1920 + (pt.x - 1920) * 1.5), y: Math.round(pt.y * 1.5) };
      }
      return { x: pt.x, y: pt.y };
    };
    const rightEnd = mapNormalizedToPhysicalPoint({
      displayId: '2',
      x: 1,
      y: 1,
      displays: dualMixed,
      dipToScreenPoint: dipToScreenMixed,
    });
    assert.strictEqual(rightEnd.ok, true);
    assert.strictEqual(rightEnd.px, 4479);
    assert.strictEqual(rightEnd.py, 1439);
    const vNormRight = normalizePhysicalToVirtualDesktop({
      px: rightEnd.px,
      py: rightEnd.py,
      virtualBounds: { x: 0, y: 0, width: 4480, height: 1440 },
    });
    assert.deepStrictEqual(vNormRight, { normX: 65535, normY: 65535 });

    // 2c. Negative-origin Left monitor (-1920..0 @ 100%) + Primary (0..1280 @ 150% = 1920x1080 physical)
    const negOrigin = [
      { id: 'L', primary: false, scaleFactor: 1, bounds: { x: -1920, y: 0, width: 1920, height: 1080 } },
      { id: 'P', primary: true, scaleFactor: 1.5, bounds: { x: 0, y: 0, width: 1280, height: 720 } },
    ];
    const dipToScreenNeg = (pt) => {
      if (pt.x < 0) return { x: pt.x, y: pt.y };
      return { x: Math.round(pt.x * 1.5), y: Math.round(pt.y * 1.5) };
    };
    const leftTopCorner = mapNormalizedToPhysicalPoint({
      displayId: 'L',
      x: 0,
      y: 0,
      displays: negOrigin,
      dipToScreenPoint: dipToScreenNeg,
    });
    const primBottomRight = mapNormalizedToPhysicalPoint({
      displayId: 'P',
      x: 1,
      y: 1,
      displays: negOrigin,
      dipToScreenPoint: dipToScreenNeg,
    });
    assert.deepStrictEqual(
      normalizePhysicalToVirtualDesktop({
        px: leftTopCorner.px,
        py: leftTopCorner.py,
        virtualBounds: { x: -1920, y: 0, width: 3840, height: 1080 },
      }),
      { normX: 0, normY: 0 }
    );
    assert.deepStrictEqual(
      normalizePhysicalToVirtualDesktop({
        px: primBottomRight.px,
        py: primBottomRight.py,
        virtualBounds: { x: -1920, y: 0, width: 3840, height: 1080 },
      }),
      { normX: 65535, normY: 65535 }
    );

    // 2d. Portrait monitor (1080x1920 @ 125% = 864x1536 DIP) & unplugged display refusal
    const portrait = [{ id: 'PRT', primary: true, scaleFactor: 1.25, bounds: { x: 0, y: 0, width: 864, height: 1536 } }];
    const portMid = mapNormalizedToPhysicalPoint({
      displayId: 'PRT',
      x: 0.5,
      y: 0.5,
      displays: portrait,
      dipToScreenPoint: (pt) => ({ x: Math.round(pt.x * 1.25), y: Math.round(pt.y * 1.25) }),
    });
    assert.strictEqual(portMid.px, 540);
    assert.strictEqual(portMid.py, 960);

    const missingDisp = mapNormalizedToPhysicalPoint({ displayId: '9999', x: 0.5, y: 0.5, displays: dualMixed });
    assert.strictEqual(missingDisp.ok, false);
    assert.strictEqual(missingDisp.code, 'DISPLAY_NOT_FOUND');
    console.log('✓ Test 2 Passed: PerMonitorV2 mixed-DPI, negative-origin, portrait & missing-display math verified');

    // =========================================================================
    // 3. Fake-Stdin-Sink Protocol Tests (Coalesce, Click Flush, Heartbeat, Rate-Cap, Crash, UIPI)
    // =========================================================================
    const fake1 = createFakeProcessFactory();
    const bridge = new InputBridge({
      helperPath: devPaths.helperPath,
      hashManifestPath: devPaths.hashManifestPath,
      spawnFn: fake1.spawnFn,
      heartbeatIntervalMs: 60,
      coalesceIntervalMs: 30,
      maxEventsPerSecond: 10,
      getDisplays: () => single100,
    });
    const started = await bridge.start();
    assert.strictEqual(started.ok, true);
    const child1 = fake1.spawnedChildren[0];

    // Stale epoch before epoch=1
    assert.strictEqual(bridge.dispatchInput({ op: 'mv', x: 0.1, y: 0.1, e: 1 }).reason, 'STALE_EPOCH');
    bridge.setEpoch(1);

    // Burst 1 move immediately + 5 rapid moves coalesced, then btn flush ordering
    bridge.dispatchInput({ op: 'mv', d: '1', x: 0.1, y: 0.1, e: 1, s: 1 });
    bridge.dispatchInput({ op: 'mv', d: '1', x: 0.2, y: 0.2, e: 1, s: 2 });
    bridge.dispatchInput({ op: 'mv', d: '1', x: 0.3, y: 0.3, e: 1, s: 3 });
    bridge.dispatchInput({ op: 'mv', d: '1', x: 0.4, y: 0.4, e: 1, s: 4 });
    bridge.dispatchInput({ op: 'btn', b: 'l', dn: true, e: 1, s: 5 });
    await sleep(30);

    const mvWritten = child1.stdinLines.filter((l) => l.op === 'mv');
    assert.strictEqual(mvWritten.length, 2, 'Rapid burst should coalesce 2..4 into single flush before click');
    assert.strictEqual(mvWritten[1].s, 4);
    const btnIdx = child1.stdinLines.findIndex((l) => l.op === 'btn' && l.s === 5);
    const lastMvIdx = child1.stdinLines.map((l) => l.op).lastIndexOf('mv');
    assert(lastMvIdx < btnIdx, 'Latest coalesced mv must flush BEFORE btn click');

    // Heartbeat emission
    await sleep(90);
    assert(child1.stdinLines.some((l) => l.op === 'hb'), 'Heartbeat timer must send op:hb');

    // revokeSync clears pending queued move & writes epoch + relall
    bridge.dispatchInput({ op: 'mv', d: '1', x: 0.45, y: 0.45, e: 1, s: 59 }); // sent immediately
    bridge.dispatchInput({ op: 'mv', d: '1', x: 0.5, y: 0.5, e: 1, s: 6 }); // queued inside 30ms coalesce window
    const revRes = bridge.revokeSync(2);
    assert.strictEqual(revRes.controlEpoch, 2);
    assert.strictEqual(revRes.droppedCoalesced, 1);
    await sleep(45);
    assert.strictEqual(child1.stdinLines.some((l) => l.s === 6), false, 'Revoked queued move must never flush');

    // UIPI / Secure Desktop status tracking
    let pauseEvents = [];
    bridge.on('control-pause-changed', (p) => pauseEvents.push(p));
    child1.emitStdout({ type: 'status', state: 'paused', reason: 'SECURE_DESKTOP' });
    await sleep(20);
    assert.strictEqual(bridge.getState().controlPaused, true);
    assert.strictEqual(bridge.getState().pauseReason, 'SECURE_DESKTOP');
    assert.strictEqual(bridge.getState().pauseMessage, UI_PAUSE_MESSAGE);
    child1.emitStdout({ type: 'status', state: 'active' });
    await sleep(20);
    assert.strictEqual(bridge.getState().controlPaused, false);
    assert.strictEqual(pauseEvents.length, 2);

    // Rate-cap auto-revoke (>10 events/sec in test bridge)
    let rateRevokedEvent = null;
    bridge.on('rate-cap-revoked', (e) => {
      rateRevokedEvent = e;
    });
    for (let i = 1; i <= 10; i += 1) {
      const r = bridge.dispatchInput({ op: 'key', code: 'KeyA', dn: i % 2 === 1, e: 2, s: 100 + i });
      assert.strictEqual(r.ok, true);
    }
    const overflow = bridge.dispatchInput({ op: 'key', code: 'KeyA', dn: true, e: 2, s: 111 });
    assert.strictEqual(overflow.ok, false);
    assert.strictEqual(overflow.autoRevoked, true);
    assert.strictEqual(overflow.reason, 'RATE_CAP_EXCEEDED');
    assert.strictEqual(overflow.controlEpoch, 3);
    assert(rateRevokedEvent && rateRevokedEvent.controlEpoch === 3);

    // Mid-drag helper crash supervision & automatic recovery
    let crashed = false;
    let recovered = false;
    bridge.on('helper-crashed', () => {
      crashed = true;
    });
    bridge.on('helper-recovered', () => {
      recovered = true;
    });
    child1.exitCode = 1;
    child1.emit('exit', 1, null);
    await sleep(60);
    assert.strictEqual(crashed, true);
    assert.strictEqual(recovered, true);
    assert.strictEqual(fake1.spawnedChildren.length, 2);
    const child2 = fake1.spawnedChildren[1];
    assert(child2.stdinLines.some((l) => l.op === 'relall'));
    assert(child2.stdinLines.some((l) => l.op === 'epoch' && l.e === 3));

    await bridge.shutdown();
    assert.strictEqual(bridge.getState().running, false);
    console.log('✓ Test 3 Passed: 60Hz coalescing, click flush, 500ms HB, rate-cap auto-revoke, crash recovery & UIPI pause verified');

    // =========================================================================
    // 4. Live Compiled cs-input-helper.exe --dry-run Supervision Integration
    // =========================================================================
    const liveBridge = new InputBridge({
      helperPath: devPaths.helperPath,
      hashManifestPath: devPaths.hashManifestPath,
      dryRun: true,
      heartbeatIntervalMs: 120,
      watchdogMs: 600,
      coalesceIntervalMs: 10,
      getDisplays: () => single100,
    });
    const epochAcks = [];
    const acks = [];
    liveBridge.on('epoch_ack', (m) => epochAcks.push(m));
    liveBridge.on('ack', (m) => acks.push(m));

    const liveStart = await liveBridge.start();
    assert.strictEqual(liveStart.ok, true);
    assert.strictEqual(liveStart.readyPayload.inputStructSize, 40);

    liveBridge.setEpoch(1);
    liveBridge.dispatchInput({ op: 'mv', d: '1', x: 0.5, y: 0.5, e: 1, s: 1 });
    liveBridge.dispatchInput({ op: 'btn', b: 'l', dn: true, e: 1, s: 2 });
    liveBridge.dispatchInput({ op: 'key', code: 'KeyB', dn: true, e: 1, s: 3 });
    liveBridge.dispatchInput({ op: 'txt', s: 'ok', seq: 4, e: 1 });
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const ready =
        epochAcks.some((a) => a.e === 1) &&
        acks.some((a) => a.op === 'btn' && a.s === 2) &&
        acks.some((a) => a.op === 'key' && a.s === 3) &&
        acks.some((a) => a.op === 'txt' && a.s === 4);
      if (ready) break;
      await sleep(50);
    }

    assert(epochAcks.some((a) => a.e === 1));
    assert(acks.some((a) => a.op === 'btn' && a.s === 2));
    assert(acks.some((a) => a.op === 'key' && a.s === 3));
    assert(acks.some((a) => a.op === 'txt' && a.s === 4));

    await liveBridge.shutdown();
    assert.strictEqual(liveBridge.getState().running, false);
    console.log('✓ Test 4 Passed: Live InputBridge <-> compiled cs-input-helper.exe --dry-run verified');
    console.log('\nALL PHASE 3.2 INPUT BRIDGE & DPI MATH TESTS PASSED!');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
