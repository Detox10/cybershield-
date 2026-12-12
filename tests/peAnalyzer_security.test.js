const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { analyzePeFile } = require('../backend/peAnalyzer');
const { MailboxManager } = require('../backend/mailboxManager');

/**
 * Construct a minimal synthetic PE32+ binary on disk for unit testing.
 */
function buildSyntheticPe32Plus({
  sectionName = '.text',
  sectionData = Buffer.from('Hello CyberShield PE code\0\0\0\0\0\0\0'),
  sectionCharacteristics = 0x60000020, // MEM_READ | MEM_EXECUTE | CNT_CODE
  dllCharacteristics = 0x0140 // DYNAMIC_BASE (ASLR) | NX_COMPAT (DEP)
} = {}) {
  const eLfanew = 0x80;
  const coffOff = eLfanew + 4;
  const optSize = 240; // PE32+ standard size (112 + 16*8 data directories)
  const optOff = coffOff + 20;
  const secHeaderOff = optOff + optSize;
  const rawPointer = 0x400; // aligned offset past headers
  const rawSize = sectionData.length;

  const buf = Buffer.alloc(rawPointer + rawSize, 0);

  // DOS Header ("MZ" and e_lfanew)
  buf.writeUInt16LE(0x5a4d, 0);
  buf.writeUInt32LE(eLfanew, 0x3c);

  // PE\0\0 Signature
  buf.writeUInt32LE(0x00004550, eLfanew);

  // COFF File Header (x64, 1 section)
  buf.writeUInt16LE(0x8664, coffOff); // IMAGE_FILE_MACHINE_AMD64
  buf.writeUInt16LE(1, coffOff + 2); // NumberOfSections
  buf.writeUInt32LE(Math.floor(Date.now() / 1000), coffOff + 4);
  buf.writeUInt16LE(optSize, coffOff + 16);
  buf.writeUInt16LE(0x0022, coffOff + 18); // EXECUTABLE_IMAGE | LARGE_ADDRESS_AWARE

  // Optional Header (PE32+)
  buf.writeUInt16LE(0x20b, optOff); // PE32+ magic
  buf.writeUInt32LE(0x1000, optOff + 16); // AddressOfEntryPoint
  buf.writeUInt16LE(2, optOff + 68); // IMAGE_SUBSYSTEM_WINDOWS_GUI
  buf.writeUInt16LE(dllCharacteristics, optOff + 70);

  // Section Header (40 bytes)
  Buffer.from(sectionName.slice(0, 8), 'ascii').copy(buf, secHeaderOff);
  buf.writeUInt32LE(rawSize, secHeaderOff + 8); // VirtualSize
  buf.writeUInt32LE(0x1000, secHeaderOff + 12); // VirtualAddress
  buf.writeUInt32LE(rawSize, secHeaderOff + 16); // SizeOfRawData
  buf.writeUInt32LE(rawPointer, secHeaderOff + 20); // PointerToRawData
  buf.writeUInt32LE(sectionCharacteristics, secHeaderOff + 36);

  sectionData.copy(buf, rawPointer);
  return buf;
}

async function runTests() {
  console.log('--- CyberShield Native PE Analyzer & Core Security Hardening Tests ---');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-pe-sec-'));

  try {
    // 1. Non-PE text/JSON and truncated MZ binaries handled cleanly
    const txtPath = path.join(tmpDir, 'notes.json');
    fs.writeFileSync(txtPath, JSON.stringify({ hello: 'world' }));
    const nonPeRes = await analyzePeFile(txtPath, { skipAuthenticode: true });
    assert.strictEqual(nonPeRes.isPe, false);
    assert.strictEqual(nonPeRes.classification, 'NOT_PE');

    const badMzPath = path.join(tmpDir, 'truncated.exe');
    const badMz = Buffer.alloc(64, 0);
    badMz.writeUInt16LE(0x5a4d, 0);
    badMz.writeUInt32LE(0x00ffffff, 0x3c); // Points far past EOF
    fs.writeFileSync(badMzPath, badMz);
    const truncRes = await analyzePeFile(badMzPath, { skipAuthenticode: true });
    assert.strictEqual(truncRes.isPe, false);
    console.log('✓ Test 1 Passed: Non-PE and truncated e_lfanew files handled safely without throwing');

    // 2. Normal unsigned PE32+ binary parses headers, sections, ASLR/DEP flags, and UNSIGNED_PE
    const cleanPePath = path.join(tmpDir, 'clean_unsigned.exe');
    fs.writeFileSync(cleanPePath, buildSyntheticPe32Plus());
    const cleanPe = await analyzePeFile(cleanPePath, { skipAuthenticode: true });
    assert.strictEqual(cleanPe.isPe, true);
    assert.strictEqual(cleanPe.format, 'PE32+');
    assert.strictEqual(cleanPe.machine, 'x64 (AMD64)');
    assert.strictEqual(cleanPe.subsystem, 'Windows GUI');
    assert.strictEqual(cleanPe.securityFlags.aslr, true);
    assert.strictEqual(cleanPe.securityFlags.depNx, true);
    assert.strictEqual(cleanPe.classification, 'UNSIGNED_PE');
    assert.strictEqual(cleanPe.sections.length, 1);
    assert.strictEqual(cleanPe.sections[0].name, '.text');
    assert.strictEqual(cleanPe.sections[0].isWritableExecutable, false);
    assert.ok(cleanPe.sections[0].entropy < 7.2);
    console.log('✓ Test 2 Passed: Synthetic PE32+ binary parsed cleanly as UNSIGNED_PE with ASLR/DEP flags');

    // 3. Anomalous W+X + high-entropy .upx0 binary flags SUSPICIOUS_PE
    const packedPePath = path.join(tmpDir, 'packed_wx.exe');
    const randomPayload = crypto.randomBytes(4096);
    fs.writeFileSync(
      packedPePath,
      buildSyntheticPe32Plus({
        sectionName: '.upx0',
        sectionData: randomPayload,
        sectionCharacteristics: 0xe0000020, // READ | WRITE | EXECUTE (W+X)
        dllCharacteristics: 0x0000 // ASLR & DEP disabled
      })
    );
    const suspPe = await analyzePeFile(packedPePath, { skipAuthenticode: true });
    assert.strictEqual(suspPe.isPe, true);
    assert.strictEqual(suspPe.classification, 'SUSPICIOUS_PE');
    assert.strictEqual(suspPe.sections[0].name, '.upx0');
    assert.strictEqual(suspPe.sections[0].isWritableExecutable, true);
    assert.ok(suspPe.sections[0].entropy >= 7.2);
    assert.ok(suspPe.indicators.some((i) => i.includes('Writable + Executable (W+X)')));
    assert.ok(suspPe.indicators.some((i) => i.includes('High-entropy section')));
    console.log('✓ Test 3 Passed: Anomalous W+X high-entropy .upx0 binary flagged as SUSPICIOUS_PE');

    // 4. MailboxManager CSPRNG fallback key & encryption round-trip (independent of COMPUTERNAME)
    const mbDir = path.join(tmpDir, 'mailbox-data');
    const mb1 = new MailboxManager({ baseDir: mbDir, forceFallbackKey: true });
    const keyFile = path.join(mbDir, '.mailbox_fallback.key');

    const secret = 'oauth-refresh-token-top-secret-value';
    const encrypted = mb1.encryptSecret(secret);
    assert.ok(encrypted.startsWith('aes:'));
    assert.ok(fs.existsSync(keyFile), 'Expected random .mailbox_fallback.key to be persisted');
    const keyHex = fs.readFileSync(keyFile, 'utf8').trim();
    assert.ok(/^[0-9a-fA-F]{64}$/.test(keyHex), 'Expected 32-byte hex CSPRNG key');
    assert.strictEqual(mb1.decryptSecret(encrypted), secret);

    const prevComputerName = process.env.COMPUTERNAME;
    try {
      process.env.COMPUTERNAME = 'DIFFERENT-HOST-NAME-PROOF';
      const mb2 = new MailboxManager({ baseDir: mbDir, forceFallbackKey: true });
      assert.strictEqual(mb2.decryptSecret(encrypted), secret);
    } finally {
      if (prevComputerName === undefined) delete process.env.COMPUTERNAME;
      else process.env.COMPUTERNAME = prevComputerName;
    }

    // Verify source security hardening invariants
    const mainSrc = fs.readFileSync(path.resolve(__dirname, '..', 'main.js'), 'utf8');
    const mailboxSrc = fs.readFileSync(path.resolve(__dirname, '..', 'backend', 'mailboxManager.js'), 'utf8');
    assert.strictEqual(mainSrc.includes('bypassCSP'), false, 'bypassCSP must be removed from main.js');
    assert.strictEqual(mainSrc.includes('Content-Security-Policy'), true, 'Strict CSP must exist in main.js');
    assert.strictEqual(mainSrc.includes('validateReadableUserFile'), true);
    assert.strictEqual(mailboxSrc.includes('COMPUTERNAME'), false, 'COMPUTERNAME must not be used for key derivation');
    assert.strictEqual(mailboxSrc.includes('cybershield-key'), false, 'Static key fallback must be removed');
    console.log('✓ Test 4 Passed: CSPRNG .mailbox_fallback.key round-trip & main.js CSP/path invariants verified');

    console.log('\nALL 4 PE ANALYZER & CORE SECURITY HARDENING TESTS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('❌ PE Analyzer & Security test failed:', err);
  process.exit(1);
});
