const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  runStaticSecurityGates,
  verifyBuildArtifacts,
} = require('../scripts/release_verify');

const ROOT_DIR = path.resolve(__dirname, '..');

async function runTests() {
  console.log('[TEST] 1. Verify package.json, package-lock.json & CHANGELOG v1.1.0 sync...');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '1.1.0', 'package.json version must be 1.1.0');

  const lockHeader = fs.readFileSync(path.join(ROOT_DIR, 'package-lock.json'), 'utf8').slice(0, 400);
  assert.ok(lockHeader.includes('"version": "1.1.0"'), 'package-lock.json root version must be 1.1.0');

  const changelog = fs.readFileSync(path.join(ROOT_DIR, 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes('## [1.1.0]'), 'CHANGELOG.md must contain ## [1.1.0] section');

  const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
  assert.ok(readme.includes('1.1.0'), 'README.md must reference 1.1.0');

  const arch = fs.readFileSync(path.join(ROOT_DIR, 'docs/ARCHITECTURE.md'), 'utf8');
  assert.ok(arch.includes('1.1.0'), 'docs/ARCHITECTURE.md must reference 1.1.0');

  const guide = fs.readFileSync(path.join(ROOT_DIR, 'docs/USER_GUIDE.md'), 'utf8');
  assert.ok(guide.includes('1.1.0'), 'docs/USER_GUIDE.md must reference 1.1.0');

  console.log('[TEST] 2. Verify all 3 physical manual QA checklists exist...');
  for (const rel of ['docs/MULTI_PC_TEST.md', 'docs/INPUT_QA_GUIDE.md', 'docs/PHASE4_QA_GUIDE.md']) {
    const p = path.join(ROOT_DIR, rel);
    assert.ok(fs.existsSync(p), `Missing manual QA checklist: ${rel}`);
    const body = fs.readFileSync(p, 'utf8');
    assert.ok(body.includes('PENDING MANUAL VERIFICATION'), `${rel} must track PENDING MANUAL VERIFICATION items`);
  }

  console.log('[TEST] 3. Verify release_verify.js static gates, build artifacts & CycloneDX 1.5 SBOM...');
  runStaticSecurityGates(ROOT_DIR);
  const { sbomCount, cspCount } = verifyBuildArtifacts(ROOT_DIR);
  assert.ok(sbomCount > 0, 'SBOM must list dependencies');
  assert.ok(cspCount > 0, 'CSP hash manifest must list script hashes');

  console.log('ALL PHASE 5.2 RELEASE READINESS TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
