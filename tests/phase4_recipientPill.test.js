const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  RecipientPillManager,
  computePillBounds,
  DEFAULT_PILL_WIDTH,
  DEFAULT_PILL_HEIGHT,
} = require('../backend/recipientPillManager');
const { isInputTargetingCyberShield } = require('../backend/windowSecurity');

function createFakeWindowFactory() {
  const created = [];

  class FakeBrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.destroyed = false;
      this.alwaysOnTopArgs = [];
      this.contentProtectionCalls = [];
      this.loadedFiles = [];
      this.sentMessages = [];
      this.windowOpenHandler = null;
      this.navListeners = [];
      this.didFinishListeners = [];
      this.closedListeners = [];

      const self = this;
      this.webContents = {
        id: 700 + created.length,
        isDestroyed: () => self.destroyed,
        send: (ch, payload) => self.sentMessages.push({ ch, payload }),
        setWindowOpenHandler: (fn) => {
          self.windowOpenHandler = fn;
        },
        on: (evt, fn) => {
          if (evt === 'will-navigate') self.navListeners.push(fn);
          if (evt === 'did-finish-load') self.didFinishListeners.push(fn);
        },
      };

      created.push(this);
    }

    setAlwaysOnTop(flag, level) {
      this.alwaysOnTopArgs.push({ flag, level });
    }

    setContentProtection(flag) {
      this.contentProtectionCalls.push(flag);
    }

    setBounds(b) {
      this.bounds = { ...b };
    }

    getBounds() {
      return { ...this.bounds };
    }

    showInactive() {}
    show() {}

    isDestroyed() {
      return this.destroyed;
    }

    on(evt, fn) {
      if (evt === 'closed') this.closedListeners.push(fn);
    }

    loadFile(p) {
      this.loadedFiles.push(p);
      for (const fn of this.didFinishListeners) fn();
      return Promise.resolve();
    }

    destroy() {
      this.destroyed = true;
      for (const fn of this.closedListeners) fn();
    }
  }

  return { FakeBrowserWindow, created };
}

function testComputePillBounds() {
  console.log('[TEST] 1. computePillBounds positioning & negative-origin multi-monitor...');

  const std = computePillBounds({ x: 0, y: 0, width: 1920, height: 1080 });
  assert.strictEqual(std.width, DEFAULT_PILL_WIDTH);
  assert.strictEqual(std.height, DEFAULT_PILL_HEIGHT);
  assert.strictEqual(std.x, Math.round((1920 - DEFAULT_PILL_WIDTH) / 2));
  assert.strictEqual(std.y, 14);

  const negLeft = computePillBounds({ x: -1920, y: 0, width: 1920, height: 1040 });
  assert.strictEqual(negLeft.x, -1920 + Math.round((1920 - DEFAULT_PILL_WIDTH) / 2));
  assert.strictEqual(negLeft.y, 14);
}

function testRecipientPillManagerSecurityAndLifecycle() {
  console.log('[TEST] 2. RecipientPillManager security flags, CSP/navigation & lifecycle...');

  const { FakeBrowserWindow, created } = createFakeWindowFactory();
  const mgr = new RecipientPillManager({
    BrowserWindowCtor: FakeBrowserWindow,
    pillHtmlPath: path.join(process.cwd(), 'backend', 'pill', 'pill.html'),
    preloadPillPath: path.join(process.cwd(), 'preload_pill.js'),
  });

  const showRes = mgr.show(
    {
      helperName: 'Alice\nHelper<script>',
      remoteControlEnabled: false,
      controlPaused: false,
      reconnecting: false,
      connectionPathLabel: 'Direct (LAN)',
    },
    { x: 0, y: 0, width: 1920, height: 1040 }
  );
  assert.strictEqual(showRes.ok, true);
  assert.strictEqual(showRes.created, true);
  assert.strictEqual(created.length, 1);
  assert.strictEqual(mgr.isOpen(), true);
  assert.strictEqual(mgr.getWebContentsId(), 700);

  const win = created[0];
  assert.strictEqual(win.opts.webPreferences.contextIsolation, true);
  assert.strictEqual(win.opts.webPreferences.nodeIntegration, false);
  assert.strictEqual(win.opts.webPreferences.sandbox, true);
  assert.strictEqual(win.opts.webPreferences.webSecurity, true);
  assert.strictEqual(win.opts.alwaysOnTop, true);
  assert.strictEqual(win.opts.skipTaskbar, true);
  assert.strictEqual(win.opts.frame, false);
  assert.deepStrictEqual(win.contentProtectionCalls, [true]);
  assert.deepStrictEqual(win.alwaysOnTopArgs[0], { flag: true, level: 'screen-saver' });

  // Popup & external navigation denial
  assert.deepStrictEqual(win.windowOpenHandler({ url: 'https://evil.example' }), { action: 'deny' });
  let prevented = false;
  win.navListeners[0]({ preventDefault: () => { prevented = true; } }, 'https://evil.example');
  assert.strictEqual(prevented, true);

  // Sanitized state sent on did-finish-load + update
  assert.strictEqual(win.sentMessages.length, 1);
  assert.strictEqual(win.sentMessages[0].ch, 'support-pill:state');
  assert.strictEqual(win.sentMessages[0].payload.helperName.includes('\n'), false);

  mgr.update({ remoteControlEnabled: true, controlPaused: true });
  assert.strictEqual(win.sentMessages.length, 2);
  assert.strictEqual(win.sentMessages[1].payload.remoteControlEnabled, true);
  assert.strictEqual(win.sentMessages[1].payload.controlPaused, true);

  // Destroy & idempotency
  const hide1 = mgr.hideAndDestroy();
  assert.strictEqual(hide1.ok, true);
  assert.strictEqual(hide1.closed, true);
  assert.strictEqual(mgr.isOpen(), false);
  assert.strictEqual(mgr.getBounds(), null);
  assert.strictEqual(mgr.getWebContentsId(), null);

  const hide2 = mgr.hideAndDestroy();
  assert.strictEqual(hide2.ok, true);
  assert.strictEqual(hide2.closed, false);
}

function testHelperClickExclusionAgainstPillBounds() {
  console.log('[TEST] 3. Helper-click exclusion (C1) against pill bounds...');

  const pillBounds = computePillBounds({ x: 0, y: 0, width: 1920, height: 1080 });
  const mainBounds = { x: 100, y: 200, width: 1000, height: 700 };
  const windowStates = [
    { bounds: mainBounds, focused: false },
    { bounds: pillBounds, focused: false },
  ];

  // Click directly inside the floating pill ("Stop Sharing" / "Pause Control") -> DROPPED
  const clickOnPill = isInputTargetingCyberShield({
    kind: 'btn',
    screenX: pillBounds.x + Math.round(pillBounds.width / 2),
    screenY: pillBounds.y + Math.round(pillBounds.height / 2),
    windowStates,
  });
  assert.strictEqual(clickOnPill.blocked, true);
  assert.strictEqual(clickOnPill.reason, 'TARGET_IS_CYBERSHIELD_WINDOW');

  // Click safely outside both CyberShield windows -> ALLOWED
  const clickOutside = isInputTargetingCyberShield({
    kind: 'btn',
    screenX: 1500,
    screenY: 600,
    windowStates,
  });
  assert.strictEqual(clickOutside.blocked, false);
}

function testStaticCspAndIpcGuards() {
  console.log('[TEST] 4. Static CSP, zero-innerHTML, preload isolation & IPC sender guards...');

  const pillHtml = fs.readFileSync(path.join(process.cwd(), 'backend', 'pill', 'pill.html'), 'utf8');
  assert.ok(pillHtml.includes("Content-Security-Policy"));
  assert.strictEqual(pillHtml.includes('unsafe-inline'), false, 'pill.html must never use unsafe-inline');
  assert.strictEqual(/<script[^>]*>[^<]+<\/script>/i.test(pillHtml), false, 'pill.html must have zero inline scripts');

  const pillJs = fs.readFileSync(path.join(process.cwd(), 'backend', 'pill', 'pill.js'), 'utf8');
  assert.strictEqual(pillJs.includes('innerHTML'), false, 'pill.js must use textContent only (zero innerHTML)');

  const preloadPill = fs.readFileSync(path.join(process.cwd(), 'preload_pill.js'), 'utf8');
  assert.ok(preloadPill.includes("'cybershieldPill'"));
  assert.strictEqual(preloadPill.includes("'cybershield'"), false, 'preload_pill must not expose main cybershield API');
  for (const m of ['onStateUpdate', 'pauseControl', 'stopSharing', 'focusMainWindow']) {
    assert.ok(preloadPill.includes(m), `preload_pill missing method ${m}`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('preload_pill.js'), 'package.json build.files must include preload_pill.js');
  assert.ok(pkg.build.files.includes('backend/**/*'), 'package.json build.files must include backend/**/*');

  const mainSrc = fs.readFileSync(path.join(process.cwd(), 'main.js'), 'utf8');
  for (const ch of ["'support-pill:pauseControl'", "'support-pill:stopSharing'", "'support-pill:focusMain'"]) {
    const idx = mainSrc.indexOf(ch);
    assert.ok(idx !== -1, `Missing pill IPC handler ${ch}`);
    assert.ok(mainSrc.slice(idx, idx + 250).includes('validatePillSender(event)'), `${ch} missing validatePillSender`);
  }
  const syncIdx = mainSrc.indexOf("'support:syncRecipientPill'");
  assert.ok(syncIdx !== -1, 'Missing support:syncRecipientPill');
  const syncSlice = mainSrc.slice(syncIdx, syncIdx + 250);
  assert.ok(syncSlice.includes('validateSender(event)'));
  assert.ok(syncSlice.includes('validateIpcPayload(supportSyncPillSchema'));

  const viewSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'cs2', 'RemoteSupportView.tsx'),
    'utf8'
  );
  assert.ok(viewSrc.includes('syncRecipientPill'));
  assert.ok(viewSrc.includes('onSupportPillAction'));
}

function main() {
  testComputePillBounds();
  testRecipientPillManagerSecurityAndLifecycle();
  testHelperClickExclusionAgainstPillBounds();
  testStaticCspAndIpcGuards();
  console.log('ALL PHASE 4.3 RECIPIENT CONTROL PILL TESTS PASSED');
}

main();
