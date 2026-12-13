const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function loadTsModule(tsFilePath) {
  const src = fs.readFileSync(tsFilePath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiled.outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

function assertFinderPattern(modules, r0, c0) {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      const expectedDark =
        r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      assert.strictEqual(
        modules[r0 + r][c0 + c],
        expectedDark,
        `Finder mismatch at (${r0 + r}, ${c0 + c})`
      );
    }
  }
}

async function main() {
  console.log('--- CyberShield Phase 2.5 Remote Support UX & Offline QR Tests ---');

  // 1. Offline QR Code Encoder Geometry, Capacity & Determinism Tests
  const qrMod = loadTsModule(path.join(__dirname, '..', 'src', 'lib', 'qrCodeSvg.ts'));

  // 1a. Short 9-digit payload -> Version 1 (21x21)
  const qShort = qrMod.encodeQrMatrix('123456789');
  assert.strictEqual(qShort.version, 1);
  assert.strictEqual(qShort.size, 21);
  assertFinderPattern(qShort.modules, 0, 0);
  assertFinderPattern(qShort.modules, 0, qShort.size - 7);
  assertFinderPattern(qShort.modules, qShort.size - 7, 0);
  assert.strictEqual(qShort.modules[qShort.size - 8][8], true, 'Dark module required at (4V+9, 8)');

  // 1b. Realistic ~360-character cybershield://join#<base32> invite URI
  const sampleInvite = `cybershield://join#${'ABCDEFGHJKLMNPQRSTUVWXYZ234567'.repeat(12)}`;
  assert(sampleInvite.length > 350);
  const qInvite = qrMod.encodeQrMatrix(sampleInvite);
  assert(qInvite.version >= 10 && qInvite.version <= 20, `Expected V10..V20, got V${qInvite.version}`);
  assert.strictEqual(qInvite.size, 17 + 4 * qInvite.version);
  assertFinderPattern(qInvite.modules, 0, 0);
  assertFinderPattern(qInvite.modules, 0, qInvite.size - 7);
  assertFinderPattern(qInvite.modules, qInvite.size - 7, 0);
  assert.strictEqual(qInvite.modules[qInvite.size - 8][8], true);

  // Timing strips alternate 1,0,1,0 at indices 8..size-9
  for (let i = 8; i < qInvite.size - 8; i += 1) {
    assert.strictEqual(qInvite.modules[6][i], i % 2 === 0, `Horizontal timing mismatch at ${i}`);
    assert.strictEqual(qInvite.modules[i][6], i % 2 === 0, `Vertical timing mismatch at ${i}`);
  }

  // 1c. Deterministic SVG output (zero randomness) + error handling
  const svgA = qrMod.encodeQrSvgPath(sampleInvite, 4);
  const svgB = qrMod.encodeQrSvgPath(sampleInvite, 4);
  assert.strictEqual(svgA.pathD, svgB.pathD, 'QR SVG output must be strictly deterministic');
  assert.strictEqual(svgA.viewBoxSize, svgA.size + 8);
  assert(svgA.pathD.startsWith('M') && svgA.pathD.includes('h1v1h-1z'));

  assert.throws(() => qrMod.encodeQrMatrix(''), /non-empty/);
  assert.throws(() => qrMod.encodeQrMatrix('A'.repeat(900)), /exceeds maximum Version 20-L/);
  console.log('✓ Test 1 Passed: Pure TS offline QR V1-V20 RS encoder geometry & determinism verified');

  // 2. RemoteSupportView.tsx & QrCodeSvg.tsx UX & Security Invariants
  const viewSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'cs2', 'RemoteSupportView.tsx'),
    'utf8'
  );
  const qrCompSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'cs2', 'QrCodeSvg.tsx'),
    'utf8'
  );

  // Uses Phase 2.4 negotiated channels & path classifier
  assert(viewSrc.includes('SUPPORT_DATA_CHANNELS'));
  assert(viewSrc.includes('createTransferChannelSpec'));
  assert(viewSrc.includes('buildRtcConfiguration'));
  assert(viewSrc.includes('classifyIceConnectionPath'));

  // Non-sticky consent states initialize false and never touch localStorage
  assert(/\[inviteScamAck,\s*setInviteScamAck\]\s*=\s*useState<boolean>\(false\)/.test(viewSrc));
  assert(/\[approvalScamAck,\s*setApprovalScamAck\]\s*=\s*useState<boolean>\(false\)/.test(viewSrc));
  assert(/\[sasConfirmed,\s*setSasConfirmed\]\s*=\s*useState<boolean>\(false\)/.test(viewSrc));
  assert(!/localStorage[\s\S]*?(inviteScamAck|approvalScamAck|sasConfirmed|scamWarningAcknowledged)/.test(viewSrc));

  // Mandatory scam & unverified identity UI copy preserved
  assert(!viewSrc.includes('Verified Helper:'));
  assert(viewSrc.includes('Stop if someone contacted you unexpectedly'));
  assert(viewSrc.includes('Did someone contact you unexpectedly? Stop and click Decline.'));
  assert(viewSrc.includes('Self-reported name — not verified'));
  assert(viewSrc.includes('6-Digit Verification Code'));
  assert(viewSrc.includes('The 6-digit code matches what my helper read aloud'));

  // Plain-language error mapper covers key Phase 2 error codes
  for (const code of [
    'CHANNEL_BINDING_FAILED',
    'TLS_PIN_MISMATCH',
    'ROOM_BURNED',
    'TOKEN_EXPIRED',
    'RELAY_DISABLED_BY_SETTINGS',
    'SAS_CONFIRMATION_REQUIRED',
  ]) {
    assert(viewSrc.includes(code), `Missing plain-language mapping for ${code}`);
  }

  // Strictly offline QR rendering (zero external image/API domains)
  assert(qrCompSrc.includes('encodeQrSvgPath'));
  assert(!/https?:\/\/(api\.qrserver|chart\.googleapis)/i.test(qrCompSrc + viewSrc));
  console.log('✓ Test 2 Passed: RemoteSupportView.tsx v2 UX, negotiated channels & scam invariants verified');

  // 3. Multi-PC Playbook Documentation Check
  const multiPcDocPath = path.join(__dirname, '..', 'docs', 'MULTI_PC_TEST.md');
  assert(fs.existsSync(multiPcDocPath), 'docs/MULTI_PC_TEST.md must exist');
  const multiPcDoc = fs.readFileSync(multiPcDocPath, 'utf8');
  for (const required of [
    'PENDING MANUAL VERIFICATION',
    'Direct (same network)',
    'Direct (internet)',
    'Relayed',
    '9-Digit',
    '6-Digit',
    'Kill Switch',
  ]) {
    assert(multiPcDoc.includes(required), `docs/MULTI_PC_TEST.md missing section keyword: ${required}`);
  }
  console.log('✓ Test 3 Passed: docs/MULTI_PC_TEST.md physical 2-PC playbook verified');
  console.log('\nALL PHASE 2.5 REMOTE SUPPORT UX & OFFLINE QR TESTS PASSED!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
