const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { discoverUnitTestFiles } = require('../scripts/run_unit_tests');

const ROOT = path.resolve(__dirname, '..');

const PRUNED_LEGACY_PACKAGES = [
  '@google/genai',
  '@hookform/resolvers',
  '@radix-ui/react-dialog',
  '@radix-ui/react-dropdown-menu',
  '@radix-ui/react-tabs',
  '@radix-ui/react-toast',
  '@tanstack/react-query',
  'axios',
  'class-variance-authority',
  'clsx',
  'ioredis',
  'lottie-react',
  'react-hook-form',
  'react-markdown',
  'tailwind-merge',
  'tsx',
  'wait-on',
  '@types/mailparser',
  '@types/ws',
];

const FORBIDDEN_NATIVE_PACKAGES = [
  'node-gyp',
  'better-sqlite3',
  'keytar',
  'argon2',
  '@nut-tree-fork/nut-js',
];

function runTests() {
  console.log('--- Phase 1.12: CI Workflow, Dependency Hygiene & SBOM Test Suite ---');

  // 1. CI Workflow Verification
  const ciPath = path.join(ROOT, '.github', 'workflows', 'ci.yml');
  assert.strictEqual(fs.existsSync(ciPath), true, '.github/workflows/ci.yml must exist');
  const ciText = fs.readFileSync(ciPath, 'utf8');
  assert.ok(ciText.includes('runs-on: windows-latest'), 'CI must target windows-latest');
  assert.ok(/permissions:\s*\r?\n\s*contents:\s*read/.test(ciText), 'CI must use least-privilege contents: read');
  for (const requiredCmd of [
    'npm ci',
    'npx tsc --noEmit',
    'npm run lint',
    'npm run build',
    'npm run test:unit',
    'node tests/electron_runtime_smoke.js',
    'node tests/electron_e2e_prompt7.js',
    'npm run sbom',
    'npm audit --json',
  ]) {
    assert.ok(ciText.includes(requiredCmd), `CI workflow missing required step/command: ${requiredCmd}`);
  }
  assert.ok(ciText.includes('continue-on-error: true'), 'npm audit step must be non-blocking');
  console.log('✓ Test 1 Passed: .github/workflows/ci.yml enforces windows-latest security & test pipeline');

  // 2. Dependency Hygiene & Zero Native Addon Check
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const agentPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'agent', 'package.json'), 'utf8'));

  assert.strictEqual(pkg.scripts?.['test:unit'], 'node scripts/run_unit_tests.js');
  assert.strictEqual(pkg.scripts?.gateway, undefined, 'Dead gateway script must be removed');
  assert.strictEqual(pkg.scripts?.['build:agent'], undefined, 'Dead build:agent script must be removed');

  const allRootDeps = new Set([
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ]);
  for (const legacy of PRUNED_LEGACY_PACKAGES) {
    assert.strictEqual(allRootDeps.has(legacy), false, `Pruned legacy package still in package.json: ${legacy}`);
  }
  for (const nat of FORBIDDEN_NATIVE_PACKAGES) {
    assert.strictEqual(allRootDeps.has(nat), false, `Forbidden native addon in package.json: ${nat}`);
  }

  assert.strictEqual(
    Object.keys(agentPkg.dependencies || {}).length,
    0,
    'agent/package.json must have 0 external runtime dependencies'
  );
  assert.strictEqual(
    Object.keys(agentPkg.devDependencies || {}).length,
    0,
    'agent/package.json must have 0 devDependencies'
  );
  console.log('✓ Test 2 Passed: package.json & agent/package.json pruned clean with 0 native/legacy bloat');

  // 3. CycloneDX SBOM Validity Check
  const sbomPath = path.join(ROOT, 'docs', 'sbom.cdx.json');
  assert.strictEqual(fs.existsSync(sbomPath), true, 'docs/sbom.cdx.json must exist');
  const sbom = JSON.parse(fs.readFileSync(sbomPath, 'utf8'));
  assert.strictEqual(sbom.bomFormat, 'CycloneDX');
  assert.ok(Array.isArray(sbom.components) && sbom.components.length > 0, 'SBOM must list components');

  const sbomNames = new Set(sbom.components.map((c) => c.name));
  // clsx remains solely as a transitive dependency of recharts; the other 18 pruned packages must be absent from SBOM
  const transitiveKeptByRecharts = new Set(['clsx']);
  for (const legacy of PRUNED_LEGACY_PACKAGES) {
    if (transitiveKeptByRecharts.has(legacy)) continue;
    assert.strictEqual(sbomNames.has(legacy), false, `Pruned legacy package still listed in SBOM: ${legacy}`);
  }

  // 4. Deterministic unit test discovery sanity check
  const discovered = discoverUnitTestFiles();
  assert.ok(discovered.length >= 29, `Expected at least 29 unit test suites, found ${discovered.length}`);
  console.log(`✓ Test 3 Passed: CycloneDX SBOM (${sbom.components.length} components) & ${discovered.length} unit suites verified`);

  console.log('ALL PHASE 1.12 CI, DEPENDENCY & SBOM TESTS PASSED!');
}

runTests();
