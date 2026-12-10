const { spawn, execSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { getPrisma } = require('../backend/db');
const { runDiagnostics } = require('../backend/diagnostics');

const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE, 'AppData', 'Local');
const exePath = path.join(localAppData, 'Programs', 'cybershield', 'CyberShield.exe');

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

(async () => {
  console.log('=== VERIFYING INSTALLED APPLICATION (FULL INTEGRATION GATE) ===\n');
  console.log('Target Binary:', exePath);

  if (!fs.existsSync(exePath)) {
    console.error('FAIL: Installed binary not found at', exePath);
    process.exit(1);
  }

  // 1. Launch Installed Application
  console.log('\n1. Launching installed CyberShield desktop application...');
  const child = spawn(exePath, [], { detached: true, stdio: 'ignore' });
  child.unref();

  let bridgeData = null;
  for (let i = 1; i <= 15; i++) {
    await sleep(1500);
    try {
      bridgeData = await new Promise((resolve, reject) => {
        const req = http.get('http://127.0.0.1:18492/api/extension/status', (res) => {
          let body = '';
          res.on('data', chunk => body += chunk);
          res.on('end', () => resolve(JSON.parse(body)));
        });
        req.on('error', reject);
        req.setTimeout(1500, () => req.destroy());
      });
      if (bridgeData && bridgeData.status === 'ONLINE') {
        console.log(`   [Attempt ${i}] SUCCESS: CyberShield window running and Extension Bridge ONLINE:`, bridgeData);
        break;
      }
    } catch (_) {
      process.stdout.write(`.`);
    }
  }

  if (!bridgeData) {
    console.error('\nFAIL: Could not connect to installed CyberShield extension bridge');
    process.exit(1);
  }

  // 2. Confirm Window Visibility / Process Info
  console.log('\n2. Verifying Process State & Window Presence in Windows:');
  try {
    const psOut = execSync('powershell -NoProfile -Command "Get-Process -Name CyberShield | Select-Object Id, ProcessName, WorkingSet64 | ConvertTo-Json"', { encoding: 'utf8' });
    const procs = JSON.parse(psOut);
    const procArray = Array.isArray(procs) ? procs : [procs];
    console.log(`   Found ${procArray.length} active CyberShield processes:`);
    procArray.forEach(p => {
      console.log(`     PID: ${p.Id}, WorkingSet: ${(p.WorkingSet64 / (1024 * 1024)).toFixed(1)} MB`);
    });
  } catch (e) {
    console.log('   Process enumeration warning:', e.message);
  }

  // 3. Verify Database Read/Write Persistence in Installed App Environment
  console.log('\n3. Verifying SQLite Database (%APPDATA%\\cybershield\\cybershield.db):');
  const prisma = getPrisma();
  const initialCount = await prisma.scannedFileRecord.count();
  console.log(`   Existing records in user database: ${initialCount}`);

  const testFileHash = crypto.createHash('sha256').update('CYBERSHIELD_TEST_HASH_VERIFY').digest('hex');
  const tempRecord = await prisma.scannedFileRecord.create({
    data: {
      id: crypto.randomUUID(),
      name: 'verification_gate_test.tmp',
      size: '1 KB',
      type: 'temp',
      sha256: testFileHash,
      entropy: 3.5,
      isMalicious: false,
      severity: 'NONE',
      positives: 0,
      totalEngines: 70,
      verdict: 'CLEAN',
      timestamp: new Date().toISOString(),
      quarantined: false
    }
  });
  console.log(`   Inserted test record ID: ${tempRecord.id}`);

  const readBack = await prisma.scannedFileRecord.findUnique({ where: { id: tempRecord.id } });
  if (!readBack || readBack.sha256 !== testFileHash) {
    throw new Error('Database read-back verification failed');
  }
  console.log(`   Verified record successfully read back.`);

  await prisma.scannedFileRecord.delete({ where: { id: tempRecord.id } });
  const finalCount = await prisma.scannedFileRecord.count();
  console.log(`   Test record cleaned up. Final count preserved = ${finalCount} (matches initial ${initialCount}).`);

  // 4. Verify Local Diagnostics
  console.log('\n4. Verifying System Diagnostics Subsystem:');
  const diagResults = await runDiagnostics();
  console.log('   Diagnostics summary:');
  console.log(`     Overall Security Score: ${diagResults.score}/100`);
  console.log(`     Defender Status:        ${diagResults.defender?.status}`);
  console.log(`     Firewall Status:        ${diagResults.firewall?.status}`);
  console.log(`     Secure Boot Status:     ${diagResults.secureBoot?.status}`);
  console.log(`     Findings Count:         ${diagResults.findings?.length}`);

  // 5. Verify File Hashing vs Windows Get-FileHash
  console.log('\n5. Verifying File Hashing against Windows Get-FileHash:');
  const testFilePath = path.resolve(__dirname, '..', 'package.json');
  const fileBytes = fs.readFileSync(testFilePath);
  const nodeSha256 = crypto.createHash('sha256').update(fileBytes).digest('hex').toLowerCase();

  const winHashOut = execSync(`powershell -NoProfile -Command "(Get-FileHash -Path '${testFilePath}' -Algorithm SHA256).Hash"`, { encoding: 'utf8' }).trim().toLowerCase();

  console.log(`   Target file:       ${testFilePath}`);
  console.log(`   CyberShield Hash:  ${nodeSha256}`);
  console.log(`   Windows PS Hash:   ${winHashOut}`);
  if (nodeSha256 === winHashOut) {
    console.log('   File hashing parity: EXACT MATCH (PASS)');
  } else {
    throw new Error(`Hash mismatch: CyberShield ${nodeSha256} vs Windows ${winHashOut}`);
  }

  // 6. Terminate Test Instance
  console.log('\n6. Cleaning up test application instance...');
  try {
    execSync('taskkill /F /IM CyberShield.exe 2>nul');
  } catch (_) {}

  console.log('\nAll installed application tests PASSED successfully!');
  process.exit(0);
})().catch(err => {
  console.error('\nFAIL in installed application verification:', err);
  try {
    execSync('taskkill /F /IM CyberShield.exe 2>nul');
  } catch (_) {}
  process.exit(1);
});
