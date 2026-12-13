const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  applyWindowContentProtection,
  getWindowSecurityStatus,
  clearWindowSecurityRecordsForTests,
} = require('../backend/windowSecurity');

async function main() {
  console.log('--- CyberShield Phase 1.1 Content Protection Tests ---');

  // Test 1: Mock BrowserWindow invokes setContentProtection(true) once
  clearWindowSecurityRecordsForTests();
  const calls = [];
  const mockWin = {
    setContentProtection(flag) {
      calls.push(flag);
    },
  };

  const res = applyWindowContentProtection(mockWin, 'mainWindow');
  assert.strictEqual(res.applied, true);
  assert.strictEqual(res.label, 'mainWindow');
  assert.deepStrictEqual(calls, [true], 'setContentProtection(true) must be called exactly once');

  const status = getWindowSecurityStatus();
  assert.strictEqual(status.contentProtectionEnabled, true);
  assert.strictEqual(status.windows.length, 1);

  // Test 2: Graceful warning / non-throw when unsupported or throwing
  clearWindowSecurityRecordsForTests();
  const unsupported = applyWindowContentProtection({}, 'legacyWin');
  assert.strictEqual(unsupported.applied, false);
  const throwingWin = {
    setContentProtection() {
      throw new Error('OS rejected capture guard');
    },
  };
  const failed = applyWindowContentProtection(throwingWin, 'throwWin');
  assert.strictEqual(failed.applied, false);
  assert.ok(failed.error.includes('OS rejected capture guard'));
  clearWindowSecurityRecordsForTests();
  console.log('✓ Test 1 Passed: applyWindowContentProtection calls setContentProtection(true) cleanly & tracks status');

  // Test 3: Static repository invariant — EVERY `new BrowserWindow(` in main.js & backend/*.js
  // MUST apply content protection (count matches count of instantiations).
  const rootDir = path.resolve(__dirname, '..');
  const candidateFiles = [
    path.join(rootDir, 'main.js'),
    ...fs
      .readdirSync(path.join(rootDir, 'backend'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.join(rootDir, 'backend', f)),
  ];

  let totalWindowsFound = 0;
  for (const filePath of candidateFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    const instantiations = (content.match(/new\s+BrowserWindow\s*\(/g) || []).length;
    if (instantiations === 0) continue;

    totalWindowsFound += instantiations;
    const protections = (content.match(/applyWindowContentProtection\s*\(/g) || []).length;
    const relPath = path.relative(rootDir, filePath).replace(/\\/g, '/');
    assert.ok(
      protections >= instantiations,
      `${relPath} has ${instantiations} new BrowserWindow(s) but only ${protections} applyWindowContentProtection() calls`
    );
    console.log(`  Verified ${relPath}: ${instantiations} BrowserWindow(s) -> ${protections} protection call(s)`);
  }

  assert.ok(totalWindowsFound >= 3, `Expected >= 3 BrowserWindow instantiations across repo, found ${totalWindowsFound}`);
  console.log(`✓ Test 2 Passed: Static invariant verified across all ${totalWindowsFound} production BrowserWindow instance(s)`);
  console.log('ALL PHASE 1.1 CONTENT PROTECTION TESTS PASSED!');
}

main().catch((err) => {
  console.error('PHASE 1.1 TEST FAILED:', err);
  process.exit(1);
});
