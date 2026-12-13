const assert = require('assert');
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');

const electronBinary = require('electron');
const projectRoot = path.resolve(__dirname, '..');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function fetchJson(url, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch (_) {}
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.exceptions = [];
    this.consoleErrors = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString('utf8')); } catch (_) { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const details = msg.params?.exceptionDetails;
        this.exceptions.push(details?.exception?.description || details?.text || 'Runtime exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value || a.description || '').join(' ');
        this.consoleErrors.push(text);
      }
    });
    await this.send('Runtime.enable');
    await this.send('Page.enable');
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval exception');
    }
    return res.result?.value;
  }

  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

async function runE2E() {
  console.log('--- CyberShield Prompt 7 Live Electron UI + IPC E2E Test Suite ---');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-e2e-p7-'));
  const tempAppData = path.join(tmpRoot, 'appdata');
  const tempUserData = path.join(tmpRoot, 'userdata');
  fs.mkdirSync(tempAppData, { recursive: true });
  fs.mkdirSync(tempUserData, { recursive: true });

  const cdpPort = await getFreePort();
  const childEnv = {
    ...process.env,
    APPDATA: tempAppData,
    LOCALAPPDATA: tempAppData,
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;

  let stdout = '';
  let stderr = '';
  let child = null;
  let cdp = null;

  try {
    child = spawn(
      electronBinary,
      [projectRoot, `--user-data-dir=${tempUserData}`, `--remote-debugging-port=${cdpPort}`],
      { cwd: projectRoot, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    let pageTarget = null;
    for (let i = 0; i < 30; i += 1) {
      await sleep(300);
      if (child.exitCode !== null) {
        throw new Error(`Electron exited prematurely (${child.exitCode})\n${stdout}\n${stderr}`);
      }
      try {
        const list = await fetchJson(`http://127.0.0.1:${cdpPort}/json`);
        const found = (list.data || []).find(
          (t) => t.type === 'page' && typeof t.url === 'string' && t.url.startsWith('app://-/')
        );
        if (found && found.webSocketDebuggerUrl) {
          pageTarget = found;
          break;
        }
      } catch (_) {}
    }

    assert.ok(pageTarget, 'CDP failed to attach to main app://-/ page target');
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();

    // Wait for Next.js client hydration & IconRail mount
    let railReady = false;
    for (let i = 0; i < 20; i += 1) {
      railReady = await cdp.eval(`Boolean(document.querySelector('aside[aria-label="Primary Navigation"]'))`);
      if (railReady) break;
      await sleep(250);
    }
    assert.ok(railReady, 'Primary Navigation IconRail did not mount');

    // Skip onboarding wizard if visible on fresh userData
    await cdp.eval(`(() => {
      const dlg = document.querySelector('[aria-label="CyberShield First-Run Onboarding"]');
      if (!dlg) return false;
      const btns = Array.from(dlg.querySelectorAll('button'));
      const skip = btns.find((b) => /skip setup/i.test(b.textContent || ''));
      if (skip) skip.click();
      return Boolean(skip);
    })()`);
    await sleep(250);

    // Verify Compute Pool is HIDDEN by default behind Labs
    const computeHiddenDefault = await cdp.eval(`(() => {
      return !document.querySelector('aside[aria-label="Primary Navigation"] button[aria-label="Compute Pool"]');
    })()`);
    assert.strictEqual(computeHiddenDefault, true, 'Compute Pool must be hidden from sidebar by default under Labs');

    // Verify backend IPC Labs gate rejects compute enable/submit when Labs is OFF
    const blockedCompute = await cdp.eval(`(async () => {
      const cy = window.cybershield;
      const flags = await cy.getLabsFlags();
      const polRes = await cy.setComputePolicy({ enabled: true });
      const jobRes = await cy.submitComputeJob({
        workloadType: 'SHA256_BATCH_VERIFY',
        items: [{ id: '1', data: 'test' }],
      });
      return { flags, polRes, jobRes };
    })()`);
    assert.strictEqual(blockedCompute.flags?.computePoolEnabled, false, 'getLabsFlags must default false');
    assert.strictEqual(blockedCompute.polRes?.ok, false, 'compute:setPolicy({ enabled: true }) must reject when Labs OFF');
    assert.strictEqual(blockedCompute.jobRes?.ok, false, 'compute:submitJob must reject when Labs OFF');

    // Navigate through ALL 11 default core sidebar sections + key subviews
    const sidebarTabs = [
      'Overview',
      'Threat Graph',
      'Diagnostics',
      'File Scanner',
      'Email Security',
      'Incidents',
      'My Devices',
      'Remote Support',
      'Security Toolkit',
      'System Map',
      'Settings',
    ];

    const visitedSummaries = [];
    for (const label of sidebarTabs) {
      const clicked = await cdp.eval(`(() => {
        const btn = document.querySelector('aside[aria-label="Primary Navigation"] button[aria-label="${label}"]');
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      assert.ok(clicked, `Sidebar navigation button "${label}" was not found`);

      // Wait for next/dynamic lazy chunk + AnimatePresence transition to finish
      let ready = false;
      await sleep(220);
      for (let wait = 0; wait < 25; wait += 1) {
        const state = await cdp.eval(`(() => {
          const main = document.querySelector('main');
          if (!main) return { ok: false, len: 0 };
          const text = (main.innerText || '').trim();
          const hasLoadingSkeleton = Boolean(main.querySelector('div.cs-glass.animate-pulse'));
          return { ok: !hasLoadingSkeleton && text.length > 60, len: text.length, hasLoadingSkeleton };
        })()`);
        if (state && state.ok) {
          ready = true;
          break;
        }
        await sleep(180);
      }
      assert.ok(ready, `View "${label}" rendered blank or remained stuck in loading skeleton`);

      const audit = await cdp.eval(`(() => {
        const main = document.querySelector('main');
        const text = (main && main.innerText) ? main.innerText.trim() : '';
        const preCount = document.querySelectorAll('main pre').length;
        const hasErrorBoundary = /Application error:|ChunkLoadError|Unhandled Runtime Error/i.test(text);
        return { len: text.length, preCount, hasErrorBoundary };
      })()`);

      assert.strictEqual(audit.hasErrorBoundary, false, `Error boundary rendered in "${label}"`);
      assert.strictEqual(audit.preCount, 0, `Raw <pre> JSON/code dump found inside "${label}"`);
      visitedSummaries.push({ view: label, textLength: audit.len });

      // Subtab checks for Diagnostics (Startup/Tasks, Event Log, Updates, Network Monitor) and Incidents (Remediation Center)
      if (label === 'Diagnostics') {
        for (const subLabel of ['Startup & Tasks', 'Event Log', 'Updates', 'Network Monitor']) {
          let subOk = false;
          for (let t = 0; t < 15; t += 1) {
            subOk = await cdp.eval(`(() => {
              const buttons = Array.from(document.querySelectorAll('main button'));
              const target = buttons.find((b) => (b.textContent || '').includes(${JSON.stringify(subLabel)}));
              if (!target) return false;
              target.click();
              return true;
            })()`);
            if (subOk) break;
            await sleep(150);
          }
          assert.ok(subOk, `Diagnostics subtab "${subLabel}" not found`);
          await sleep(250);
          const subLen = await cdp.eval(`(document.querySelector('main')?.innerText || '').trim().length`);
          assert.ok(subLen > 60, `Diagnostics subtab "${subLabel}" rendered empty`);
        }
      }
      if (label === 'Incidents') {
        let remOk = false;
        let lastDebug = null;
        for (let t = 0; t < 25; t += 1) {
          lastDebug = await cdp.eval(`(() => {
            const h1 = document.querySelector('header h1')?.textContent || '';
            const mainText = (document.querySelector('main')?.innerText || '').trim().slice(0, 180);
            const nodes = Array.from(document.querySelectorAll('main button, main [role="radio"], main [role="tab"]'));
            const labels = nodes.map((b) => (b.textContent || '').trim()).filter(Boolean);
            const target = nodes.find((b) => /Remediation/i.test(b.textContent || ''));
            if (target) {
              target.click();
              return { clicked: true, h1, labels };
            }
            return { clicked: false, h1, labels, mainText };
          })()`);
          if (lastDebug?.clicked) {
            remOk = true;
            break;
          }
          await sleep(180);
        }
        assert.ok(remOk, 'Incidents -> Remediation Center subtab not found: ' + JSON.stringify(lastDebug));
        await sleep(300);
        const remText = await cdp.eval(`(document.querySelector('main')?.innerText || '').trim()`);
        assert.ok(remText.includes('Firewall') || remText.includes('Block'), 'Remediation Center content missing');
      }
    }

    // Verify Settings Labs toggle reveals Compute Pool, Compute Pool renders cleanly, and toggling OFF hides it again
    let toggledOn = false;
    for (let i = 0; i < 20; i += 1) {
      toggledOn = await cdp.eval(`(() => {
        const btn = document.querySelector('[data-testid="labs-compute-pool-toggle"]');
        if (!btn || btn.disabled) return false;
        btn.click();
        return true;
      })()`);
      if (toggledOn) break;
      await sleep(150);
    }
    assert.ok(toggledOn, 'Settings Labs Compute Pool toggle button not found or remained disabled');

    let computeAppeared = false;
    for (let i = 0; i < 20; i += 1) {
      computeAppeared = await cdp.eval(`Boolean(document.querySelector('aside[aria-label="Primary Navigation"] button[aria-label="Compute Pool"]'))`);
      if (computeAppeared) break;
      await sleep(150);
    }
    assert.strictEqual(computeAppeared, true, 'Compute Pool should appear in sidebar after toggling Labs ON');

    await cdp.eval(`document.querySelector('aside[aria-label="Primary Navigation"] button[aria-label="Compute Pool"]').click()`);
    let computeReady = false;
    await sleep(220);
    for (let wait = 0; wait < 25; wait += 1) {
      const st = await cdp.eval(`(() => {
        const main = document.querySelector('main');
        if (!main) return { ok: false };
        const text = (main.innerText || '').trim();
        const hasSkel = Boolean(main.querySelector('div.cs-glass.animate-pulse'));
        return { ok: !hasSkel && text.length > 60 && text.includes('Labs / Experimental'), preCount: document.querySelectorAll('main pre').length, hasErr: /Application error:|ChunkLoadError|Unhandled Runtime Error/i.test(text) };
      })()`);
      if (st && st.ok && st.preCount === 0 && !st.hasErr) {
        computeReady = true;
        break;
      }
      await sleep(180);
    }
    assert.strictEqual(computeReady, true, 'Compute Pool view did not render cleanly with Labs banner');
    visitedSummaries.push({ view: 'Compute Pool (Labs ON)', textLength: 1 });

    // Return to Settings and toggle Labs OFF
    await cdp.eval(`document.querySelector('aside[aria-label="Primary Navigation"] button[aria-label="Settings"]').click()`);
    let settingsToggleBack = false;
    for (let i = 0; i < 30; i += 1) {
      settingsToggleBack = await cdp.eval(`(() => {
        const btn = document.querySelector('[data-testid="labs-compute-pool-toggle"]');
        if (!btn || btn.disabled || btn.getAttribute('aria-checked') !== 'true') return false;
        btn.click();
        return true;
      })()`);
      if (settingsToggleBack) break;
      await sleep(150);
    }
    assert.ok(settingsToggleBack, 'Settings Labs toggle not found when turning Compute Pool back OFF');

    let computeHiddenAgain = false;
    for (let i = 0; i < 20; i += 1) {
      computeHiddenAgain = await cdp.eval(`!document.querySelector('aside[aria-label="Primary Navigation"] button[aria-label="Compute Pool"]')`);
      if (computeHiddenAgain) break;
      await sleep(150);
    }
    assert.strictEqual(computeHiddenAgain, true, 'Compute Pool must disappear from sidebar when Labs toggled OFF');

    // Verify real live IPC round-trips from inside the sandboxed renderer context
    const ipcChecks = await cdp.eval(`(async () => {
      const cy = window.cybershield;
      if (!cy) return { error: 'window.cybershield missing' };
      const [stats, health, integrity, vaultCap, geoLocal, winSec] = await Promise.all([
        cy.getStats(),
        cy.getSystemHealthMap(),
        cy.verifyAuditIntegrity(),
        cy.getVaultCapability(),
        cy.lookupIpGeo({ ip: '192.168.1.1' }),
        cy.getWindowSecurityStatus(),
      ]);
      return {
        telemetryStatus: stats?.telemetryStatus,
        healthNodeCount: Array.isArray(health?.nodes) ? health.nodes.length : 0,
        auditValid: integrity?.valid,
        vaultAvailable: vaultCap?.available,
        geoPrivate: geoLocal?.isPrivate,
        contentProtectionEnabled: winSec?.contentProtectionEnabled,
      };
    })()`);

    assert.strictEqual(ipcChecks.telemetryStatus, 'LIVE', 'Telemetry IPC status should be LIVE');
    assert.strictEqual(ipcChecks.healthNodeCount, 8, 'System health map should report 8 nodes');
    assert.strictEqual(ipcChecks.auditValid, true, 'SQLite audit hash chain should verify cleanly');
    assert.strictEqual(ipcChecks.vaultAvailable, false, 'Vault capability should honestly report disabled in Electron v24 without Argon2');
    assert.strictEqual(ipcChecks.geoPrivate, true, 'Offline GeoIP should classify 192.168.1.1 as private');
    assert.strictEqual(ipcChecks.contentProtectionEnabled, true, 'Window contentProtectionEnabled must be true');

    // Assert zero uncaught renderer exceptions and zero [L3] console errors
    assert.strictEqual(cdp.exceptions.length, 0, `Renderer exceptions: ${cdp.exceptions.join('; ')}`);
    assert.strictEqual(cdp.consoleErrors.length, 0, `Renderer console.error calls: ${cdp.consoleErrors.join('; ')}`);

    const l3Lines = stdout.split(/\r?\n/).filter((l) => l.includes('[Renderer] [L3]'));
    const l2Lines = stdout.split(/\r?\n/).filter((l) => l.includes('[Renderer] [L2]'));
    assert.strictEqual(l3Lines.length, 0, `Main captured [L3] errors:\n${l3Lines.join('\n')}`);
    assert.strictEqual(l2Lines.length, 0, `Main captured [L2] warnings:\n${l2Lines.join('\n')}`);

    console.log(`✓ Verified all 11 default core tabs + Labs Compute Pool toggle-on/toggle-off + Diagnostics/Remediation subtabs cleanly (0 blank, 0 raw <pre>)`);
    console.log('✓ Verified live renderer IPC round-trips: stats=LIVE, 8 health nodes, audit chain valid, honest vault gate, offline GeoIP');
    console.log('✓ Verified zero renderer console errors ([L3]), zero warnings ([L2]), zero uncaught exceptions');
    console.log('ELECTRON PROMPT-7 E2E SUITE PASSED!');
  } finally {
    if (cdp) {
      cdp.close();
      try { cdp.ws.terminate(); } catch (_) {}
    }
    if (child && child.pid) {
      killProcessTree(child.pid);
    }
    await sleep(400);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

runE2E()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('ELECTRON PROMPT-7 E2E FAILED:', err);
    process.exit(1);
  });
