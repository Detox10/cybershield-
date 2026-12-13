const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const TESTS_DIR = path.join(ROOT_DIR, 'tests');

function discoverUnitTestFiles(testsDir = TESTS_DIR) {
  if (!fs.existsSync(testsDir)) return [];
  return fs
    .readdirSync(testsDir)
    .filter((name) => name.endsWith('.test.js'))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => path.join(testsDir, name));
}

function runAllUnitTests() {
  const files = discoverUnitTestFiles();
  if (files.length === 0) {
    console.error('[test:unit] No *.test.js files found in tests/');
    process.exit(1);
  }

  const suiteStart = Date.now();
  const childEnv = {
    ...process.env,
    CYBERSHIELD_DISABLE_PROTOCOL_REG: '1',
  };

  let passed = 0;
  const failures = [];

  for (const filePath of files) {
    const relName = path.basename(filePath);
    const t0 = Date.now();
    console.log(`\n=== Running ${relName} ===`);
    const res = spawnSync(process.execPath, [filePath], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: childEnv,
    });
    const elapsedMs = Date.now() - t0;
    if (res.status === 0 && !res.error) {
      passed += 1;
      console.log(`--- PASS: ${relName} (${elapsedMs}ms) ---`);
    } else {
      const reason = res.error ? res.error.message : `exit code ${res.status}`;
      failures.push({ file: relName, reason, elapsedMs });
      console.error(`--- FAIL: ${relName} (${reason}, ${elapsedMs}ms) ---`);
    }
  }

  const totalMs = Date.now() - suiteStart;
  console.log('\n==================================================');
  console.log(`CyberShield Unit Suite Summary: ${passed}/${files.length} passed, ${failures.length} failed (${totalMs}ms)`);
  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`  FAILED: ${f.file} (${f.reason})`);
    }
    process.exit(1);
  }
}

if (require.main === module) {
  runAllUnitTests();
}

module.exports = { discoverUnitTestFiles };
