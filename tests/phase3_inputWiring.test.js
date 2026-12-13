const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PersistenceStore } = require('../backend/persistenceStore');
const { RemoteSupportManager } = require('../backend/remoteSupportManager');
const { InputBridge, resolveInputHelperPaths } = require('../backend/inputBridge');
const {
    supportInjectInputSchema,
    supportV3InputSchema,
    normalizeInputPayloadToV3,
    validateIpcPayload,
    vkToKeyCode,
} = require('../backend/ipcValidation');

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function testSchemasAndLegacyAdapter() {
    console.log('[TEST] 1. v3 input schemas & legacy adapter...');

    // Valid v3 ops
    assert.strictEqual(
        validateIpcPayload(supportV3InputSchema, {
            sessionId: 'sess-1',
            op: 'mv',
            x: 0.25,
            y: 0.75,
            d: 'display-1',
            e: 1,
            s: 1,
        }).ok,
        true
    );
    assert.strictEqual(
        validateIpcPayload(supportV3InputSchema, {
            sessionId: 'sess-1',
            op: 'btn',
            b: 'l',
            dn: true,
            x: 0.5,
            y: 0.5,
            e: 1,
            s: 2,
        }).ok,
        true
    );
    assert.strictEqual(
        validateIpcPayload(supportV3InputSchema, {
            sessionId: 'sess-1',
            op: 'wh',
            dx: 0,
            dy: -120,
            e: 1,
            s: 3,
        }).ok,
        true
    );
    assert.strictEqual(
        validateIpcPayload(supportV3InputSchema, {
            sessionId: 'sess-1',
            op: 'key',
            code: 'KeyA',
            dn: true,
            e: 1,
            s: 4,
        }).ok,
        true
    );
    assert.strictEqual(
        validateIpcPayload(supportV3InputSchema, {
            sessionId: 'sess-1',
            op: 'txt',
            s: 'hello',
            e: 1,
            seq: 5,
        }).ok,
        true
    );

    // Invalid v3 inputs (out-of-bounds, epoch 0, unknown button/op)
    assert.strictEqual(
        validateIpcPayload(supportV3InputSchema, {
            sessionId: 'sess-1',
            op: 'mv',
            x: 1.5,
            y: 0.5,
            e: 1,
        }).ok,
        false
    );
    assert.strictEqual(
        validateIpcPayload(supportV3InputSchema, {
            sessionId: 'sess-1',
            op: 'mv',
            x: 0.5,
            y: 0.5,
            e: 0,
        }).ok,
        false
    );
    assert.strictEqual(
        validateIpcPayload(supportV3InputSchema, {
            sessionId: 'sess-1',
            op: 'btn',
            b: 'bad',
            dn: true,
            e: 1,
        }).ok,
        false
    );

    // VK mapping & legacy payload normalization
    assert.strictEqual(vkToKeyCode(0x41), 'KeyA');
    assert.strictEqual(vkToKeyCode(0x0d), 'Enter');
    assert.strictEqual(vkToKeyCode(0x1b), 'Escape');

    const legacyClick = normalizeInputPayloadToV3({
        sessionId: 'sess-1',
        kind: 'click',
        nx: 0.4,
        ny: 0.6,
        button: 'r',
        controlEpoch: 2,
    });
    assert.strictEqual(legacyClick.ok, true);
    assert.strictEqual(legacyClick.controlEpoch, 2);
    assert.strictEqual(legacyClick.ops.length, 2);
    assert.strictEqual(legacyClick.ops[0].op, 'btn');
    assert.strictEqual(legacyClick.ops[0].b, 'r');
    assert.strictEqual(legacyClick.ops[0].x, 0.4);
    assert.strictEqual(legacyClick.ops[0].dn, true);
    assert.strictEqual(legacyClick.ops[1].dn, false);

    // Epoch 0 legacy payload passes schema (backwards compat) but fails normalize for injection
    assert.strictEqual(
        validateIpcPayload(supportInjectInputSchema, {
            sessionId: 'sess-1',
            kind: 'click',
            controlEpoch: 0,
        }).ok,
        true
    );
    assert.strictEqual(
        normalizeInputPayloadToV3({
            sessionId: 'sess-1',
            kind: 'click',
            controlEpoch: 0,
        }).ok,
        false
    );
}

async function testIntegratedRemoteSupportAndInputBridge() {
    console.log('[TEST] 2. Integrated RemoteSupportManager + dryRun InputBridge...');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-phase33-'));
    const dbPath = path.join(tmpDir, 'test.db');
    const store = new PersistenceStore();
    await store.init(dbPath);

    const { helperPath, hashManifestPath } = resolveInputHelperPaths({ appRoot: process.cwd() });
    assert.ok(fs.existsSync(helperPath), `Missing built helper at ${helperPath}`);
    assert.ok(fs.existsSync(hashManifestPath), `Missing hash manifest at ${hashManifestPath}`);

    const bridge = new InputBridge({
        helperPath,
        hashManifestPath,
        dryRun: true,
        coalesceIntervalMs: 5,
        heartbeatIntervalMs: 250,
        watchdogMs: 5000,
        maxEventsPerSecond: 10,
        getDisplays: () => [
            {
                id: 1,
                bounds: { x: 0, y: 0, width: 1920, height: 1080 },
                scaleFactor: 1,
            },
        ],
    });

    const mgr = new RemoteSupportManager({ persistence: store, inputBridge: bridge });

    let activeSessionId = null;
    bridge.on('rate-cap-revoked', async ({ count, limit }) => {
        rateCapTriggered = true;
        if (activeSessionId) {
            await mgr.revokeControlForRateCap({
                sessionId: activeSessionId,
                count,
                limit,
            });
        }
    });

    try {
        const invite = mgr.createInvite({
            operatorName: 'Helper',
            scamWarningAcknowledged: true,
        });
        assert.strictEqual(invite.ok, true);

        const approved = mgr.approveSession({
            code: invite.code,
            targetName: 'Recipient',
            scamWarningAcknowledged: true,
        });
        assert.strictEqual(approved.ok, true);
        const sessionId = approved.sessionId;
        activeSessionId = sessionId;

        // Grant remote control (starts helper in dry-run mode)
        const grantRes = await mgr.setControlConsent({
            sessionId,
            remoteControlAllowed: true,
            allowLocalOwner: true,
        });
        assert.strictEqual(grantRes.ok, true);
        assert.strictEqual(grantRes.remoteControlAllowed, true);
        assert.strictEqual(grantRes.controlEpoch, 1);

        await bridge.start();
        bridge.setEpoch(grantRes.controlEpoch);
        await sleep(60);

        // Dispatch valid v3 operations
        const d1 = bridge.dispatchInput({ op: 'mv', px: 100, py: 120, e: 1, s: 1 });
        assert.strictEqual(d1.ok, true);
        const d2 = bridge.dispatchInput({ op: 'btn', b: 'l', dn: true, e: 1, s: 2 });
        assert.strictEqual(d2.ok, true);
        const d3 = bridge.dispatchInput({ op: 'wh', dx: 0, dy: 120, e: 1, s: 3 });
        assert.strictEqual(d3.ok, true);
        const d4 = bridge.dispatchInput({ op: 'key', code: 'KeyA', dn: true, e: 1, s: 4 });
        assert.strictEqual(d4.ok, true);
        const d5 = bridge.dispatchInput({ op: 'txt', s: 'ok', e: 1, seq: 5 });
        assert.strictEqual(d5.ok, true);

        // Revoke consent -> bumps controlEpoch to 2, calls inputBridge.revokeSync(2)
        const revokeRes = await mgr.setControlConsent({
            sessionId,
            remoteControlAllowed: false,
            allowLocalOwner: true,
        });
        assert.strictEqual(revokeRes.ok, true);
        assert.strictEqual(revokeRes.remoteControlAllowed, false);
        assert.strictEqual(revokeRes.controlEpoch, 2);

        // Stale epoch 1 must be dropped
        const staleRes = bridge.dispatchInput({ op: 'btn', b: 'l', dn: true, e: 1, s: 6 });
        assert.strictEqual(staleRes.ok, false);
        assert.strictEqual(staleRes.reason, 'STALE_EPOCH');

        // Re-grant -> epoch 3, then exceed rate cap (>10 events/sec) -> auto-revoke
        const regrant = await mgr.setControlConsent({
            sessionId,
            remoteControlAllowed: true,
            allowLocalOwner: true,
        });
        assert.strictEqual(regrant.controlEpoch, 3);
        bridge.setEpoch(3);
        await sleep(40);

        for (let i = 0; i < 15; i += 1) {
            bridge.dispatchInput({ op: 'btn', b: 'l', dn: i % 2 === 0, e: 3, s: 10 + i });
        }
        await sleep(80);
        assert.strictEqual(rateCapTriggered, true, 'Expected rate-cap-revoked event to fire');
        const postCapSession = mgr.sessions.get(sessionId);
        assert.strictEqual(postCapSession.remoteControlAllowed, false);
        assert.strictEqual(postCapSession.controlEpoch, 4);

        await sleep(120);
        const audits = await store.listRemoteSupportAudit(50);
        assert.ok(
            audits.some((row) => row.event === 'CONTROL_AUTO_REVOKED_RATE_CAP'),
            'Expected CONTROL_AUTO_REVOKED_RATE_CAP audit entry'
        );
        const integrity = await store.verifyAuditIntegrity();
        assert.strictEqual(integrity.valid, true);

        // Tampered helper binary fails closed with HELPER_HASH_MISMATCH
        const tamperedExe = path.join(tmpDir, 'tampered-helper.exe');
        fs.copyFileSync(helperPath, tamperedExe);
        fs.appendFileSync(tamperedExe, Buffer.from('TAMPER'));

        const tamperedBridge = new InputBridge({
            helperPath: tamperedExe,
            hashManifestPath,
            dryRun: true,
        });
        const startTampered = await tamperedBridge.start();
        assert.strictEqual(startTampered.ok, false);
        assert.strictEqual(startTampered.code, 'HELPER_HASH_MISMATCH');

        mgr.recordAudit('INPUT_HELPER_INTEGRITY_FAILED', postCapSession, {
            reason: startTampered.code,
        });
        await sleep(120);
        const auditsAfterTamper = await store.listRemoteSupportAudit(50);
        assert.ok(
            auditsAfterTamper.some((row) => row.event === 'INPUT_HELPER_INTEGRITY_FAILED'),
            'Expected INPUT_HELPER_INTEGRITY_FAILED audit entry'
        );
        const integrity2 = await store.verifyAuditIntegrity();
        assert.strictEqual(integrity2.valid, true);
    } finally {
        await bridge.shutdown().catch(() => {});
        try { await mgr.stopSession({ reason: 'TEST_CLEANUP' }); } catch (_) {}
        await store.close().catch(() => {});
        await sleep(100);
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    }
}

async function testStaticMainAudit() {
    console.log('[TEST] 3. Static audit of main.js...');

    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'main.js'), 'utf8');
    const legacyTokens = ['SendInput', 'SetCursorPos', 'mouse_event', 'keybd_event'];
    for (const token of legacyTokens) {
        assert.strictEqual(
            mainSrc.includes(token),
            false,
            `Legacy Win32 input injection token still present in main.js: ${token}`
        );
    }

    assert.ok(mainSrc.includes('inputBridge.dispatchInput'), 'Expected inputBridge.dispatchInput in main.js');
    assert.ok(mainSrc.includes('inputBridge.start('), 'Expected inputBridge.start in main.js');
    assert.ok(mainSrc.includes('inputBridge.shutdown('), 'Expected inputBridge.shutdown in main.js');

    // Verify new IPC handlers call validateSender(event)
    for (const ch of ["'support:getInputBridgeStatus'", "'support:getDisplays'"]) {
        const idx = mainSrc.indexOf(ch);
        assert.ok(idx !== -1, `Missing IPC handler ${ch}`);
        const slice = mainSrc.slice(idx, idx + 400);
        assert.ok(slice.includes('validateSender(event)'), `Handler ${ch} missing validateSender(event)`);
    }
}

async function main() {
    await testSchemasAndLegacyAdapter();
    await testIntegratedRemoteSupportAndInputBridge();
    await testStaticMainAudit();
    console.log('ALL PHASE 3.3 INPUT WIRING TESTS PASSED');
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
