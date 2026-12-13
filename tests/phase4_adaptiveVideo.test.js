const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const ts = require('typescript');

function loadSupportStreamController() {
  const filePath = path.join(process.cwd(), 'src', 'lib', 'supportStreamController.ts');
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const m = new Module(filePath, module);
  m.filename = filePath;
  m.paths = Module._nodeModulePaths(path.dirname(filePath));
  m._compile(transpiled.outputText, filePath);
  return m.exports;
}

function testPresetsAndGuards(ctrl) {
  console.log('[TEST] 1. Presets, contentHint & allowlist guard...');

  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.sharp.contentHint, 'detail');
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.sharp.degradationPreference, 'maintain-resolution');
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.sharp.targetFps, 15);
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.sharp.maxBitrateKbps, 2500);
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.sharp.minBitrateKbps, 400);

  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.balanced.contentHint, 'detail');
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.balanced.degradationPreference, 'balanced');
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.balanced.targetFps, 24);
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.balanced.maxBitrateKbps, 3000);
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.balanced.minBitrateKbps, 500);

  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.smooth.contentHint, 'motion');
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.smooth.degradationPreference, 'maintain-framerate');
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.smooth.targetFps, 30);
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.smooth.maxBitrateKbps, 4000);
  assert.strictEqual(ctrl.VIDEO_QUALITY_PRESETS.smooth.minBitrateKbps, 700);

  assert.strictEqual(ctrl.isValidVideoQualityPreset('sharp'), true);
  assert.strictEqual(ctrl.isValidVideoQualityPreset('balanced'), true);
  assert.strictEqual(ctrl.isValidVideoQualityPreset('smooth'), true);

  for (const bad of ['ultra', '__proto__', 'constructor', '', null, undefined, 123, {}]) {
    assert.strictEqual(ctrl.isValidVideoQualityPreset(bad), false, `Must reject invalid preset: ${String(bad)}`);
  }
}

function testGetStatsExtraction(ctrl) {
  console.log('[TEST] 2. Real getStats() metric extraction & delta edge cases...');

  // Recipient t0 + t1 (2.5s apart)
  const rSnap0 = {
    timestampMs: 10000,
    bytes: 100000,
    packetsLost: 2,
    packetsTotal: 200,
  };
  const recipientStats = new Map([
    [
      'out-video',
      {
        id: 'out-video',
        type: 'outbound-rtp',
        kind: 'video',
        timestamp: 12500,
        bytesSent: 100000 + 375000, // 375,000 bytes in 2.5s = 1,200,000 bps = 1200 kbps
        framesPerSecond: 14.8,
        frameWidth: 1920,
        frameHeight: 1080,
        qualityLimitationReason: 'bandwidth',
      },
    ],
    [
      'ri-video',
      {
        id: 'ri-video',
        type: 'remote-inbound-rtp',
        kind: 'video',
        timestamp: 12500,
        packetsLost: 8, // +6 lost out of +100 total = 6.0%
        packetsReceived: 292,
        roundTripTime: 0.048,
      },
    ],
    [
      'cp-active',
      {
        id: 'cp-active',
        type: 'candidate-pair',
        state: 'succeeded',
        nominated: true,
        currentRoundTripTime: 0.042,
      },
    ],
  ]);

  const resRec = ctrl.extractLiveStreamMetrics(recipientStats, 'recipient', rSnap0);
  assert.strictEqual(resRec.metrics.bitrateKbps, 1200);
  assert.strictEqual(resRec.metrics.fps, 15);
  assert.strictEqual(resRec.metrics.rttMs, 42);
  assert.strictEqual(resRec.metrics.packetLossPct, 6);
  assert.strictEqual(resRec.metrics.resolution, '1920×1080');
  assert.strictEqual(resRec.metrics.qualityLimitationReason, 'bandwidth');
  assert.strictEqual(resRec.metrics.grade, 'poor');

  // Helper inbound-rtp
  const hSnap0 = {
    timestampMs: 20000,
    bytes: 500000,
    packetsLost: 1,
    packetsTotal: 1000,
  };
  const helperStats = new Map([
    [
      'in-video',
      {
        id: 'in-video',
        type: 'inbound-rtp',
        kind: 'video',
        timestamp: 22500,
        bytesReceived: 500000 + 625000, // 2000 kbps
        framesPerSecond: 24,
        frameWidth: 1280,
        frameHeight: 720,
        packetsLost: 1,
        packetsReceived: 1499,
      },
    ],
    [
      'cp-helper',
      {
        id: 'cp-helper',
        type: 'candidate-pair',
        state: 'succeeded',
        selected: true,
        currentRoundTripTime: 0.029,
      },
    ],
  ]);

  const resHelper = ctrl.extractLiveStreamMetrics(helperStats, 'helper', hSnap0);
  assert.strictEqual(resHelper.metrics.bitrateKbps, 2000);
  assert.strictEqual(resHelper.metrics.fps, 24);
  assert.strictEqual(resHelper.metrics.rttMs, 29);
  assert.strictEqual(resHelper.metrics.packetLossPct, 0);
  assert.strictEqual(resHelper.metrics.resolution, '1280×720');
  assert.strictEqual(resHelper.metrics.grade, 'excellent');

  // Counter reset / zero elapsed -> never NaN or negative
  const resetStats = new Map([
    [
      'in-reset',
      {
        id: 'in-reset',
        type: 'inbound-rtp',
        kind: 'video',
        timestamp: 22500, // deltaSec = 0 from 22500
        bytesReceived: 1000, // < previous 1125000
      },
    ],
  ]);
  const resReset = ctrl.extractLiveStreamMetrics(resetStats, 'helper', resHelper.nextSnapshot);
  assert.strictEqual(resReset.metrics.bitrateKbps, null);
  assert.strictEqual(resReset.metrics.packetLossPct, null);
}

function testHysteresisAdaptation(ctrl) {
  console.log('[TEST] 3. Hysteresis step-down, cooldown & step-up recovery...');

  let state = ctrl.createAdaptiveStreamState('sharp');
  const badMetric = {
    fps: 12,
    bitrateKbps: 1500,
    rttMs: 410,
    packetLossPct: 6.5,
    frameWidth: 1920,
    frameHeight: 1080,
    resolution: '1920×1080',
    qualityLimitationReason: 'bandwidth',
    grade: 'poor',
    gradeLabel: 'Slow connection — sharp text mode',
  };
  const goodMetric = {
    fps: 15,
    bitrateKbps: 1750,
    rttMs: 35,
    packetLossPct: 0.2,
    frameWidth: 1920,
    frameHeight: 1080,
    resolution: '1920×1080',
    qualityLimitationReason: 'none',
    grade: 'excellent',
    gradeLabel: 'Good',
  };

  // Single transient bad sample -> NO step-down
  let r = ctrl.evaluateStreamAdaptation(state, badMetric, { nowMs: 10000, cooldownMs: 4500 });
  state = r.state;
  assert.strictEqual(r.changed, false);
  assert.strictEqual(r.direction, 'none');
  assert.strictEqual(state.badStreak, 1);

  // Second consecutive bad sample -> step down ~30% bitrate (2500 -> 1750) and FPS (15 -> 11)
  r = ctrl.evaluateStreamAdaptation(state, badMetric, { nowMs: 12500, cooldownMs: 4500 });
  state = r.state;
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.direction, 'down');
  assert.strictEqual(state.adapted, true);
  assert.strictEqual(state.currentBitrateKbps, 1750);
  assert.strictEqual(state.currentMaxFps, 11);

  // Cooldown blocks immediate back-to-back step-down inside 4500ms
  r = ctrl.evaluateStreamAdaptation(state, badMetric, { nowMs: 13500, cooldownMs: 4500 });
  state = r.state;
  assert.strictEqual(r.changed, false);
  r = ctrl.evaluateStreamAdaptation(state, badMetric, { nowMs: 14500, cooldownMs: 4500 });
  state = r.state;
  assert.strictEqual(r.changed, false, 'Cooldown must prevent adaptation inside cooldownMs');

  // After cooldown -> step down again, bounded at minBitrateKbps/minFps after repeated bad windows
  let t = 20000;
  for (let i = 0; i < 10; i += 1) {
    r = ctrl.evaluateStreamAdaptation(state, badMetric, { nowMs: t, cooldownMs: 4500 });
    state = r.state;
    t += 5000;
  }
  assert.strictEqual(state.currentBitrateKbps, 400);
  assert.strictEqual(state.currentMaxFps, 5);

  // Recovery requires 4 consecutive good samples
  for (let g = 1; g <= 3; g += 1) {
    r = ctrl.evaluateStreamAdaptation(state, goodMetric, { nowMs: t, cooldownMs: 4500 });
    state = r.state;
    assert.strictEqual(r.changed, false, `Good streak ${g}/4 must wait until 4`);
    t += 2500;
  }
  r = ctrl.evaluateStreamAdaptation(state, goodMetric, { nowMs: t, cooldownMs: 4500 });
  state = r.state;
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.direction, 'up');
  assert.strictEqual(state.currentBitrateKbps, 480);
  assert.strictEqual(state.currentMaxFps, 8);
}

async function testSenderParametersAndFallback(ctrl) {
  console.log('[TEST] 4. RTCRtpSender.setParameters application & fallback...');

  const calls = [];
  const fakeTrack = { contentHint: '' };
  const fakeSender = {
    getParameters: () => ({ encodings: [{ rid: '0' }] }),
    setParameters: async (params) => {
      calls.push(params);
    },
  };

  const okRes = await ctrl.applyVideoSenderQuality({
    sender: fakeSender,
    track: fakeTrack,
    preset: ctrl.VIDEO_QUALITY_PRESETS.sharp,
    bitrateKbps: 2500,
    maxFps: 15,
  });
  assert.strictEqual(okRes.applied, true);
  assert.strictEqual(okRes.usedFallback, false);
  assert.strictEqual(fakeTrack.contentHint, 'detail');
  assert.strictEqual(calls[0].degradationPreference, 'maintain-resolution');
  assert.strictEqual(calls[0].encodings[0].maxBitrate, 2500000);
  assert.strictEqual(calls[0].encodings[0].maxFramerate, 15);

  // Throw when degradationPreference is present -> fallback succeeds without it
  const fallbackCalls = [];
  const flakySender = {
    getParameters: () => ({ encodings: [{}] }),
    setParameters: async (params) => {
      fallbackCalls.push(params);
      if ('degradationPreference' in params && params.degradationPreference) {
        throw new Error('Unsupported degradationPreference');
      }
    },
  };
  const fbRes = await ctrl.applyVideoSenderQuality({
    sender: flakySender,
    track: fakeTrack,
    preset: ctrl.VIDEO_QUALITY_PRESETS.balanced,
    bitrateKbps: 1500,
    maxFps: 20,
  });
  assert.strictEqual(fbRes.applied, true);
  assert.strictEqual(fbRes.usedFallback, true);
  assert.strictEqual(fallbackCalls.length, 2);
  assert.strictEqual('degradationPreference' in fallbackCalls[1], false);
  assert.strictEqual(fallbackCalls[1].encodings[0].maxBitrate, 1500000);
  assert.strictEqual(fallbackCalls[1].encodings[0].maxFramerate, 20);
}

function testRendererIntegrationInvariants() {
  console.log('[TEST] 5. RemoteSupportView.tsx wiring & Phase 1-3 invariants...');

  const viewSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'cs2', 'RemoteSupportView.tsx'),
    'utf8'
  );
  assert.ok(viewSrc.includes('@/lib/supportStreamController'));
  assert.ok(viewSrc.includes('applyVideoSenderQuality'));
  assert.ok(viewSrc.includes('isValidVideoQualityPreset(msg.preset)'));
  assert.ok(viewSrc.includes('extractLiveStreamMetrics'));
  assert.ok(viewSrc.includes('evaluateStreamAdaptation'));
  assert.ok(viewSrc.includes('support-quality-toolbar'));

  // Preserve Phase 1-3 safety & v3 input invariants
  assert.strictEqual(viewSrc.includes('kind: "input-event"'), false);
  assert.ok(viewSrc.includes('@/lib/supportInputProtocol'));
  assert.ok(viewSrc.includes('inviteScamAck'));
  assert.ok(viewSrc.includes('approvalScamAck'));
  assert.ok(viewSrc.includes('Self-reported name — not verified'));

  const protoSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'lib', 'supportStreamController.ts'),
    'utf8'
  );
  assert.strictEqual(protoSrc.includes('Math.random'), false);
  assert.ok(protoSrc.includes('Sharp Text'));
  assert.ok(protoSrc.includes('Balanced'));
  assert.ok(protoSrc.includes('Smooth Motion'));
}

async function main() {
  const ctrl = loadSupportStreamController();
  testPresetsAndGuards(ctrl);
  testGetStatsExtraction(ctrl);
  testHysteresisAdaptation(ctrl);
  await testSenderParametersAndFallback(ctrl);
  testRendererIntegrationInvariants();
  console.log('ALL PHASE 4.1 ADAPTIVE VIDEO QUALITY TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
