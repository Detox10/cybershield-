const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { LocalGeoIpIndex } = require('../backend/systemAdminTools');
const { executeSafeRemediation } = require('../backend/diagnostics');

const ROOT_DIR = path.resolve(__dirname, '..');

async function runTests() {
  console.log('[TEST] 1. Electron 44 sandboxed File.path fix (webUtils.getPathForFile & system:selectFile)...');
  const preloadSrc = fs.readFileSync(path.join(ROOT_DIR, 'preload.js'), 'utf8');
  assert.ok(preloadSrc.includes('webUtils'), 'preload.js must import webUtils from electron');
  assert.ok(preloadSrc.includes('getPathForFile'), 'preload.js must expose getPathForFile(file)');
  assert.ok(preloadSrc.includes("'system:selectFile'"), 'preload.js must expose selectFile');

  const mainSrc = fs.readFileSync(path.join(ROOT_DIR, 'main.js'), 'utf8');
  const selFileIdx = mainSrc.indexOf("'system:selectFile'");
  assert.ok(selFileIdx !== -1, 'main.js must register system:selectFile');
  assert.ok(
    mainSrc.slice(selFileIdx, selFileIdx + 350).includes('validateSender(event)'),
    'system:selectFile must enforce validateSender(event)'
  );

  const scanSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/flows/ScanFlow.tsx'), 'utf8');
  assert.ok(scanSrc.includes('cy.getPathForFile(file)'), 'ScanFlow must resolve dropped files via webUtils.getPathForFile');
  assert.ok(scanSrc.includes('cy?.selectFile'), 'ScanFlow Browse button must invoke native selectFile');

  console.log('[TEST] 2. Browser extension pairing UI & EmailSecurityFlow token card...');
  const popupHtml = fs.readFileSync(path.join(ROOT_DIR, 'extension/popup.html'), 'utf8');
  assert.ok(popupHtml.includes('id="token-input"'), 'extension/popup.html must include pairing token input');
  assert.ok(popupHtml.includes('id="save-token-btn"'), 'extension/popup.html must include Pair button');
  assert.ok(!/<script>[\s\S]*<\/script>/i.test(popupHtml), 'extension/popup.html must have zero inline scripts');

  const popupJs = fs.readFileSync(path.join(ROOT_DIR, 'extension/popup.js'), 'utf8');
  assert.ok(popupJs.includes('SET_TOKEN'), 'extension/popup.js must dispatch SET_TOKEN cleanly');
  assert.ok(!popupJs.includes('.innerHTML'), 'extension/popup.js must have zero innerHTML assignments');

  const emailFlowSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/flows/EmailSecurityFlow.tsx'), 'utf8');
  assert.ok(emailFlowSrc.includes('getExtensionToken'), 'EmailSecurityFlow must expose pairing token UI cleanly');

  console.log('[TEST] 3. OnboardingWizard governor mode parity...');
  const onboardSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/cs2/OnboardingWizard.tsx'), 'utf8');
  assert.ok(onboardSrc.includes('LOW_RESOURCE'), 'OnboardingWizard must use LOW_RESOURCE');
  assert.ok(onboardSrc.includes('NORMAL'), 'OnboardingWizard must use NORMAL');
  assert.ok(!onboardSrc.includes('LOW_POWER'), 'OnboardingWizard must not emit invalid LOW_POWER mode');
  assert.ok(!onboardSrc.includes('PERFORMANCE'), 'OnboardingWizard must not emit invalid PERFORMANCE mode');

  console.log('[TEST] 4. Built-in starter Offline GeoIP dataset + empty constructor compatibility...');
  const emptyGeo = new LocalGeoIpIndex();
  assert.strictEqual(emptyGeo.lookup('8.8.8.8').message, 'No local GeoIP database loaded');
  const loaded = emptyGeo.loadStarterDefaults();
  assert.strictEqual(loaded.ok, true);
  assert.strictEqual(loaded.isStarter, true);
  assert.ok(loaded.count >= 20, 'Starter GeoIP CSV should index public resolvers & cloud ranges');
  const cfLookup = emptyGeo.lookup('1.1.1.1');
  assert.strictEqual(cfLookup.matched, true);
  assert.ok(cfLookup.org.includes('Cloudflare'));
  const gLookup = emptyGeo.lookup('8.8.8.8');
  assert.strictEqual(gLookup.matched, true);
  assert.ok(gLookup.org.includes('Google'));

  console.log('[TEST] 5. Allowlisted Windows Defender remediation validation...');
  const badRem = await executeSafeRemediation('EVAL_ARBITRARY_CMD');
  assert.strictEqual(badRem.ok, false);

  console.log('ALL DAY-TO-DAY USABILITY & BUGFIX TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
