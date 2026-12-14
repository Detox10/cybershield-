const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const ts = require('typescript');

const {
  supportClipboardReadSchema,
  supportClipboardWriteSchema,
  supportClipboardAuditSchema,
  validateIpcPayload,
} = require('../backend/ipcValidation');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');

function loadTsModule(relPath) {
  const fullPath = path.join(__dirname, '..', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled.outputText);
  fn(
    (id) => {
      if (id.startsWith('@/')) {
        return loadTsModule(path.join('src', id.slice(2) + '.ts'));
      }
      return require(id);
    },
    mod,
    mod.exports,
    fullPath,
    path.dirname(fullPath)
  );
  return mod.exports;
}

const collab = loadTsModule('src/lib/supportCollabTools.ts');

async function runTests() {
  console.log('[TEST] 1. Clipboard payload validation, redaction & 16 KB size cap...');
  assert.strictEqual(collab.MAX_CLIPBOARD_CHARS, 16384);
  assert.deepStrictEqual(collab.prepareClipboardPushPayload('   \n\t  '), {
    ok: false,
    reason: 'EMPTY',
  });

  const validPrep = collab.prepareClipboardPushPayload('Hello\nClipboard\tWorld!');
  assert.strictEqual(validPrep.ok, true);
  assert.strictEqual(validPrep.charCount, 22);
  assert.strictEqual(validPrep.truncated, false);

  const huge = 'X'.repeat(20000);
  const cappedPrep = collab.prepareClipboardPushPayload(huge);
  assert.strictEqual(cappedPrep.ok, true);
  assert.strictEqual(cappedPrep.charCount, 16384);
  assert.strictEqual(cappedPrep.text.length, 16384);
  assert.strictEqual(cappedPrep.truncated, true);

  // Inbound parsing & preview formatting
  assert.strictEqual(collab.parseIncomingClipboardOffer({ kind: 'chat', text: 'nope' }, 'helper'), null);
  assert.strictEqual(collab.parseIncomingClipboardOffer({ kind: 'clipboard-push', text: huge }, 'helper'), null);
  assert.strictEqual(collab.parseIncomingClipboardOffer({ kind: 'clipboard-push', text: '   ' }, 'helper'), null);

  const previewInput = 'Line1\r\n\t<script>alert(1)</script>\x07   ' + 'A'.repeat(200);
  const offer = collab.parseIncomingClipboardOffer(
    { type: 'clipboard-push', text: previewInput, truncated: false, sentAt: '2026-12-14T10:00:00.000Z' },
    'helper'
  );
  assert.ok(offer);
  assert.strictEqual(offer.senderRole, 'helper');
  assert.strictEqual(offer.charCount, previewInput.length);
  assert.ok(offer.preview.length <= 160);
  assert.ok(offer.preview.endsWith('…'));
  assert.ok(!/[\r\n\t\x00-\x1f\x7f]/.test(offer.preview), 'Preview strips control characters safely');

  // Redacted audit must NEVER carry raw secret clipboard text
  const secretToken = 'SUPER_SECRET_PASSWORD_DO_NOT_LOG_987654';
  const digestPrefix = crypto.createHash('sha256').update(secretToken, 'utf8').digest('hex').slice(0, 12);
  const redacted = collab.buildRedactedClipboardAudit({
    direction: 'sent',
    charCount: secretToken.length,
    sha256Prefix: digestPrefix,
    // extra property should be omitted cleanly
    text: secretToken,
  });
  assert.deepStrictEqual(Object.keys(redacted).sort(), ['charCount', 'direction', 'sha256Prefix']);
  assert.ok(!JSON.stringify(redacted).includes(secretToken));

  // IPC Zod schemas
  assert.strictEqual(validateIpcPayload(supportClipboardReadSchema, {}).ok, true);
  assert.strictEqual(validateIpcPayload(supportClipboardWriteSchema, { text: '' }).ok, false);
  assert.strictEqual(validateIpcPayload(supportClipboardWriteSchema, { text: '   ' }).ok, false);
  assert.strictEqual(validateIpcPayload(supportClipboardWriteSchema, { text: huge }).ok, false);
  assert.strictEqual(validateIpcPayload(supportClipboardWriteSchema, { text: 'valid secret' }).ok, true);
  assert.strictEqual(
    validateIpcPayload(supportClipboardAuditSchema, {
      sessionId: 'sess-1',
      direction: 'sent',
      charCount: secretToken.length,
      sha256Prefix: digestPrefix,
      text: secretToken,
    }).ok,
    false,
    'Strict clipboard audit schema must reject unexpected raw text field'
  );

  // Backend RemoteSupportManager redacted audit persistence test
  const persistedAuditRows = [];
  const rsm = new RemoteSupportManager({
    persistence: {
      isReady: () => true,
      upsertRemoteSupportSession: async () => {},
      appendRemoteSupportAudit: async (entry) => {
        persistedAuditRows.push(entry);
      },
      recordControlEpoch: () => {},
    },
  });
  const invite = rsm.createInvite({ operatorName: 'HelperA', scamWarningAcknowledged: true });
  assert.strictEqual(invite.ok, true);
  const sentAuditRes = rsm.recordClipboardAudit({
    sessionId: invite.sessionId,
    direction: 'sent',
    charCount: secretToken.length,
    sha256Prefix: digestPrefix,
  });
  assert.strictEqual(sentAuditRes.ok, true);
  assert.strictEqual(sentAuditRes.event, 'CLIPBOARD_PUSH_SENT');
  assert.strictEqual(persistedAuditRows.length, 2);
  assert.strictEqual(persistedAuditRows[1].event, 'CLIPBOARD_PUSH_SENT');
  assert.ok(persistedAuditRows[1].reason.includes(`charCount=${secretToken.length}`));
  assert.ok(persistedAuditRows[1].reason.includes(`sha256Prefix=${digestPrefix}`));
  assert.ok(!JSON.stringify(persistedAuditRows).includes(secretToken), 'Audit storage must NEVER contain clipboard text');

  console.log('[TEST] 2. Laser pointer protocol, 30 Hz throttle & out-of-order drop tests...');
  assert.strictEqual(collab.LASER_THROTTLE_MS, 33);
  assert.strictEqual(collab.LASER_FADE_MS, 1500);

  const clamped = collab.buildLaserPointerOp({
    displayId: 'disp-2',
    x: 1.4,
    y: -0.25,
    pulse: true,
    seq: 7,
  });
  assert.deepStrictEqual(clamped, { op: 'laser', d: 'disp-2', x: 1, y: 0, pulse: true, s: 7 });
  assert.strictEqual(collab.isValidLaserPointerOp(clamped), true);
  assert.strictEqual(collab.isValidLaserPointerOp({ op: 'laser', x: NaN, y: 0.5, s: 1 }), false);
  assert.strictEqual(collab.isValidLaserPointerOp({ op: 'laser', x: 1.2, y: 0.5, s: 1 }), false);
  assert.strictEqual(collab.isValidLaserPointerOp({ op: 'laser', x: 0.5, y: 0.5, s: -1 }), false);
  assert.strictEqual(collab.isValidLaserPointerOp({ op: 'mv', x: 0.5, y: 0.5, s: 1 }), false);

  const throttle = collab.createLaserThrottle(33);
  assert.strictEqual(throttle.shouldSend(1000), true);
  assert.strictEqual(throttle.shouldSend(1010), false);
  assert.strictEqual(throttle.shouldSend(1032), false);
  assert.strictEqual(throttle.shouldSend(1033), true);
  assert.strictEqual(throttle.shouldSend(1040, true), true, 'Click pulse forces send cleanly');

  const seqFilter = collab.createLaserSeqFilter();
  assert.strictEqual(seqFilter.accept(1), true);
  assert.strictEqual(seqFilter.accept(3), true);
  assert.strictEqual(seqFilter.accept(2), false, 'Out-of-order laser packet dropped');
  assert.strictEqual(seqFilter.accept(3), false, 'Duplicate seq dropped');
  assert.strictEqual(seqFilter.accept(4), true);

  assert.strictEqual(collab.isLaserPointerActive({ x: 0.5, y: 0.5, pulse: false, seq: 4, updatedAt: 1000 }, 2400), true);
  assert.strictEqual(collab.isLaserPointerActive({ x: 0.5, y: 0.5, pulse: false, seq: 4, updatedAt: 1000 }, 2600), false);

  console.log('[TEST] 3. Zero-silent-sync, zero-SendInput, IPC security & QA guide static invariants...');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  for (const ch of ['support:readClipboardText', 'support:writeClipboardText', 'support:recordClipboardAudit']) {
    const idx = mainSrc.indexOf(`'${ch}'`);
    assert.ok(idx !== -1, `main.js must register ${ch}`);
    const slice = mainSrc.slice(idx, idx + 650);
    assert.ok(slice.includes('validateSender(event)'), `${ch} must enforce validateSender(event)`);
    assert.ok(slice.includes('validateIpcPayload('), `${ch} must validate payload with Zod`);
  }
  const auditHandlerSlice = mainSrc.slice(
    mainSrc.indexOf("'support:recordClipboardAudit'"),
    mainSrc.indexOf("'support:recordClipboardAudit'") + 400
  );
  assert.ok(!auditHandlerSlice.includes('clipboard.readText'), 'Clipboard audit handler must not read clipboard directly');

  const viewSrc = fs.readFileSync(path.join(__dirname, '..', 'src/components/cs2/RemoteSupportView.tsx'), 'utf8');
  // Must not auto-write clipboard on inbound clipboard-push
  const ctlPushStart = viewSrc.indexOf('msg.kind === "clipboard-push"');
  assert.ok(ctlPushStart !== -1, 'RemoteSupportView must handle inbound clipboard-push');
  const ctlPushBlock = viewSrc.slice(ctlPushStart, ctlPushStart + 550);
  assert.ok(ctlPushBlock.includes('setPendingClipboardOffer'), 'Inbound clipboard-push sets pendingClipboardOffer banner');
  assert.ok(!ctlPushBlock.includes('writeSupportClipboardText'), 'Inbound clipboard-push must NEVER auto-write OS clipboard');
  assert.ok(!ctlPushBlock.includes('navigator.clipboard.writeText'), 'Inbound clipboard-push must NEVER auto-write navigator clipboard');

  // Laser handler on recipient must NEVER call injectSupportInput
  const laserStart = viewSrc.indexOf('msg.op === "laser"');
  assert.ok(laserStart !== -1, 'RemoteSupportView must handle op === "laser"');
  const laserBlock = viewSrc.slice(laserStart, laserStart + 550);
  assert.ok(laserBlock.includes('setRecipientLaser'));
  assert.ok(!laserBlock.includes('injectSupportInput'), 'Laser pointer must NEVER forward to SendInput / injectSupportInput');

  // SendLaserOp strictly uses ptrChannelRef
  const sendLaserStart = viewSrc.indexOf('const sendLaserOp =');
  assert.ok(sendLaserStart !== -1);
  const sendLaserBlock = viewSrc.slice(sendLaserStart, sendLaserStart + 300);
  assert.ok(sendLaserBlock.includes('ptrChannelRef.current'));
  assert.ok(!sendLaserBlock.includes('inpChannelRef'));

  // No setInterval calling readSupportClipboardText / clipboard.readText
  assert.ok(!/setInterval\([^)]*readSupportClipboardText/.test(viewSrc), 'No background clipboard polling timer allowed');
  assert.ok(!/setInterval\([^)]*clipboard\.readText/.test(mainSrc), 'No background main clipboard polling timer allowed');

  const qaGuidePath = path.join(__dirname, '..', 'docs/PHASE4_QA_GUIDE.md');
  assert.ok(fs.existsSync(qaGuidePath), 'docs/PHASE4_QA_GUIDE.md must exist');
  const qaGuide = fs.readFileSync(qaGuidePath, 'utf8');
  for (const id of ['P4-01', 'P4-02', 'P4-03', 'P4-04', 'P4-05']) {
    assert.ok(qaGuide.includes(id), `PHASE4_QA_GUIDE.md must contain ${id}`);
  }
  assert.ok(qaGuide.includes('PENDING MANUAL VERIFICATION'));

  console.log('ALL PHASE 4.4 CLIPBOARD PUSH & LASER POINTER TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
