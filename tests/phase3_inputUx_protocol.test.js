const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

function loadSupportInputProtocol() {
  const filePath = path.join(process.cwd(), 'src', 'lib', 'supportInputProtocol.ts');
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

function testLetterboxNormalization(proto) {
  console.log('[TEST] 1. Letterbox-safe & pillarbox-safe coordinate normalization...');

  // 16:9 (1920x1080) inside wide 1600x600 container -> videoHeight=600, videoWidth=600*(16/9)=1066.6667, left offset=(1600-1066.6667)/2=266.6667
  const wideRect = { left: 100, top: 50, width: 1600, height: 600 };
  const expectedVideoW = 600 * (16 / 9);
  const contentLeft = 100 + (1600 - expectedVideoW) / 2;

  const tlWide = proto.computeVideoContentNormalizedPoint({
    clientX: contentLeft,
    clientY: 50,
    rect: wideRect,
    videoWidth: 1920,
    videoHeight: 1080,
  });
  assert.strictEqual(tlWide.valid, true);
  assert.strictEqual(tlWide.insideContent, true);
  assert.ok(Math.abs(tlWide.x - 0) < 1e-6);
  assert.ok(Math.abs(tlWide.y - 0) < 1e-6);

  const brWide = proto.computeVideoContentNormalizedPoint({
    clientX: contentLeft + expectedVideoW,
    clientY: 50 + 600,
    rect: wideRect,
    videoWidth: 1920,
    videoHeight: 1080,
  });
  assert.strictEqual(brWide.insideContent, true);
  assert.ok(Math.abs(brWide.x - 1) < 1e-6);
  assert.ok(Math.abs(brWide.y - 1) < 1e-6);

  const centerWide = proto.computeVideoContentNormalizedPoint({
    clientX: 100 + 800,
    clientY: 50 + 300,
    rect: wideRect,
    videoWidth: 1920,
    videoHeight: 1080,
  });
  assert.strictEqual(centerWide.insideContent, true);
  assert.ok(Math.abs(centerWide.x - 0.5) < 1e-6);
  assert.ok(Math.abs(centerWide.y - 0.5) < 1e-6);

  // Click in left black pillarbox bar
  const blackBarLeft = proto.computeVideoContentNormalizedPoint({
    clientX: 110,
    clientY: 200,
    rect: wideRect,
    videoWidth: 1920,
    videoHeight: 1080,
  });
  assert.strictEqual(blackBarLeft.valid, true);
  assert.strictEqual(blackBarLeft.insideContent, false);
  assert.strictEqual(blackBarLeft.x, 0);

  // 16:9 (1920x1080) inside tall 800x900 container -> videoWidth=800, videoHeight=450, top offset=(900-450)/2=225
  const tallRect = { left: 0, top: 0, width: 800, height: 900 };
  const tlTall = proto.computeVideoContentNormalizedPoint({
    clientX: 0,
    clientY: 225,
    rect: tallRect,
    videoWidth: 1920,
    videoHeight: 1080,
  });
  assert.strictEqual(tlTall.insideContent, true);
  assert.ok(Math.abs(tlTall.x - 0) < 1e-6);
  assert.ok(Math.abs(tlTall.y - 0) < 1e-6);

  const brTall = proto.computeVideoContentNormalizedPoint({
    clientX: 800,
    clientY: 675,
    rect: tallRect,
    videoWidth: 1920,
    videoHeight: 1080,
  });
  assert.strictEqual(brTall.insideContent, true);
  assert.ok(Math.abs(brTall.x - 1) < 1e-6);
  assert.ok(Math.abs(brTall.y - 1) < 1e-6);

  const topBlackBar = proto.computeVideoContentNormalizedPoint({
    clientX: 400,
    clientY: 100,
    rect: tallRect,
    videoWidth: 1920,
    videoHeight: 1080,
  });
  assert.strictEqual(topBlackBar.insideContent, false);
  assert.strictEqual(topBlackBar.y, 0);

  // Fallback when videoWidth/videoHeight is 0
  const fallback = proto.computeVideoContentNormalizedPoint({
    clientX: 400,
    clientY: 450,
    rect: tallRect,
    videoWidth: 0,
    videoHeight: 0,
  });
  assert.strictEqual(fallback.insideContent, true);
  assert.ok(Math.abs(fallback.x - 0.5) < 1e-6);
  assert.ok(Math.abs(fallback.y - 0.5) < 1e-6);
}

function testProtocolSerializationAndGuards(proto) {
  console.log('[TEST] 2. v3 serialization, channel routing, unicode text, seq filter & Ctrl+Alt+Del...');

  // Channel routing
  assert.strictEqual(proto.getRouteChannelForOp('mv'), 'ptr');
  assert.strictEqual(proto.getRouteChannelForOp('btn'), 'inp');
  assert.strictEqual(proto.getRouteChannelForOp('wh'), 'inp');
  assert.strictEqual(proto.getRouteChannelForOp('key'), 'inp');
  assert.strictEqual(proto.getRouteChannelForOp('txt'), 'inp');

  // Mouse button mapping
  assert.strictEqual(proto.mapDomMouseButton(0), 'l');
  assert.strictEqual(proto.mapDomMouseButton(1), 'm');
  assert.strictEqual(proto.mapDomMouseButton(2), 'r');
  assert.strictEqual(proto.mapDomMouseButton(3), 'x1');
  assert.strictEqual(proto.mapDomMouseButton(4), 'x2');
  assert.strictEqual(proto.mapDomMouseButton(9), null);

  // Non-ASCII unicode -> txt op
  const accented = proto.buildKeyOrTextOp({
    event: { code: 'KeyE', key: 'é', ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
    isDown: true,
    controlEpoch: 2,
    seq: 11,
  });
  assert.strictEqual(accented.ok, true);
  assert.strictEqual(accented.channel, 'inp');
  assert.deepStrictEqual(accented.payload, { op: 'txt', s: 'é', e: 2 });

  // ASCII key -> key op
  const asciiKey = proto.buildKeyOrTextOp({
    event: { code: 'KeyA', key: 'a', ctrlKey: false, altKey: false, metaKey: false, isComposing: false },
    isDown: true,
    controlEpoch: 2,
    seq: 12,
  });
  assert.strictEqual(asciiKey.ok, true);
  assert.strictEqual(asciiKey.channel, 'inp');
  assert.deepStrictEqual(asciiKey.payload, { op: 'key', code: 'KeyA', dn: true, e: 2, s: 12 });

  // Ctrl+Alt+Del client-side block
  assert.strictEqual(proto.isCtrlAltDelCombo({ code: 'Delete', ctrlKey: true, altKey: true }), true);
  const cadRes = proto.buildKeyOrTextOp({
    event: { code: 'Delete', key: 'Delete', ctrlKey: true, altKey: true, metaKey: false },
    isDown: true,
    controlEpoch: 2,
    seq: 13,
  });
  assert.strictEqual(cadRes.ok, false);
  assert.strictEqual(cadRes.blocked, true);
  assert.strictEqual(cadRes.reason, 'CTRL_ALT_DEL_BLOCKED');

  // Out-of-order ptr seq filter + epoch reset
  const seqFilter = proto.createPointerSeqFilter();
  assert.strictEqual(seqFilter.accept(1, 1), true);
  assert.strictEqual(seqFilter.accept(2, 1), true);
  assert.strictEqual(seqFilter.accept(5, 1), true);
  assert.strictEqual(seqFilter.accept(3, 1), false);
  assert.strictEqual(seqFilter.accept(5, 1), false);
  assert.strictEqual(seqFilter.accept(1, 2), true);

  // Held input tracker release on blur/revoke
  const tracker = proto.createHeldInputTracker();
  tracker.trackButton('l', true);
  tracker.trackKey('ShiftLeft', true);
  const releases = tracker.releaseAll(2);
  assert.strictEqual(releases.length, 2);
  assert.deepStrictEqual(releases[0], { op: 'btn', b: 'l', dn: false, e: 2 });
  assert.deepStrictEqual(releases[1], { op: 'key', code: 'ShiftLeft', dn: false, e: 2 });
  assert.deepStrictEqual(tracker.snapshot(), { keys: [], buttons: [] });

  // Display matcher
  const displays = [
    { id: '101', label: 'Primary Monitor', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, primary: true },
    { id: '202', label: 'Side High-DPI', bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, scaleFactor: 1.5, primary: false },
  ];
  const sources = [
    { id: 'screen:202:0', name: 'Screen 2', display_id: '202', thumbnailDataUrl: '' },
    { id: 'screen:999:0', name: 'Removed Monitor', display_id: '999', thumbnailDataUrl: '' },
  ];
  const m1 = proto.matchCaptureSourceDisplay(sources, 'screen:202:0', displays);
  assert.strictEqual(m1.displayId, '202');
  assert.strictEqual(m1.label, 'Side High-DPI');
  assert.strictEqual(m1.disconnected, false);
  const m2 = proto.matchCaptureSourceDisplay(sources, 'screen:999:0', displays);
  assert.strictEqual(m2.disconnected, true);
}

function testRendererAndQaDocInvariants() {
  console.log('[TEST] 3. RemoteSupportView.tsx integration & docs/INPUT_QA_GUIDE.md checks...');

  const viewSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'cs2', 'RemoteSupportView.tsx'),
    'utf8'
  );
  assert.ok(viewSrc.includes('@/lib/supportInputProtocol'), 'RemoteSupportView must import supportInputProtocol');
  assert.strictEqual(viewSrc.includes('kind: "input-event"'), false, 'Legacy kind: "input-event" must not remain');
  assert.ok(viewSrc.includes('onSupportControlPauseChanged'), 'Must subscribe to onSupportControlPauseChanged');
  assert.ok(viewSrc.includes('onSupportControlStateChanged'), 'Must subscribe to onSupportControlStateChanged');
  assert.ok(viewSrc.includes('getSupportDisplays'), 'Must sync active monitor via getSupportDisplays');
  assert.ok(viewSrc.includes('ptrSeqFilterRef'), 'Must drop out-of-order ptr seq via ptrSeqFilterRef');
  assert.ok(viewSrc.includes('useState<boolean>(false)') && viewSrc.includes('inviteScamAck'), 'inviteScamAck preserved');
  assert.ok(viewSrc.includes('approvalScamAck'), 'approvalScamAck preserved');
  assert.ok(viewSrc.includes('Self-reported name — not verified'), 'Self-reported badge preserved');

  const protoSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'lib', 'supportInputProtocol.ts'),
    'utf8'
  );
  assert.ok(
    protoSrc.includes('Control paused: Windows security prompt is active'),
    'Pause banner message must match exact wording'
  );

  const qaPath = path.join(process.cwd(), 'docs', 'INPUT_QA_GUIDE.md');
  assert.ok(fs.existsSync(qaPath), 'Missing docs/INPUT_QA_GUIDE.md');
  const qaSrc = fs.readFileSync(qaPath, 'utf8');
  for (const requiredTerm of [
    'PENDING MANUAL VERIFICATION',
    '100%',
    '150%',
    '200%',
    'Negative-Origin',
    'Portrait',
    'UAC',
    'Ctrl+Alt+Del',
    'isInputTargetingCyberShield',
    'watchdog',
  ]) {
    assert.ok(qaSrc.toLowerCase().includes(requiredTerm.toLowerCase()), `docs/INPUT_QA_GUIDE.md missing section for: ${requiredTerm}`);
  }
}

function main() {
  const proto = loadSupportInputProtocol();
  testLetterboxNormalization(proto);
  testProtocolSerializationAndGuards(proto);
  testRendererAndQaDocInvariants();
  console.log('ALL PHASE 3.4 INPUT UX & PROTOCOL TESTS PASSED');
}

main();
