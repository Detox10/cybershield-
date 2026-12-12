const assert = require('assert');
const crypto = require('crypto');
const { EmailThreatEngine } = require('../backend/emailThreatEngine');
const { EmailStorage } = require('../backend/emailStorage');
const { getMailboxManager } = require('../backend/mailboxManager');
const { initDb, getPrisma } = require('../backend/db');

async function runTests() {
  console.log("==================================================");
  console.log("  CYBERSHIELD EMAIL THREAT DETECTION ENGINE TESTS ");
  console.log("==================================================\n");

  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      process.stdout.write(`• Testing: ${name}... `);
      await fn();
      console.log("[\x1b[32mPASS\x1b[0m]");
      passed++;
    } catch (err) {
      console.log("[\x1b[31mFAIL\x1b[0m]");
      console.error("  Error:", err.message);
      if (err.stack) console.error(" ", err.stack.split('\n')[1]);
      failed++;
    }
  }

  // 1. Legitimate Email
  await test("1. Legitimate clean email with verified SPF/DKIM/DMARC", async () => {
    const cleanEml = `From: "Support Team" <support@trusted-vendor.com>
To: analyst@cybershield.local
Subject: Your Monthly Statement
Date: Mon, 12 Oct 2026 10:00:00 +0000
Message-ID: <clean-123@trusted-vendor.com>
MIME-Version: 1.0
Content-Type: text/plain; charset=utf-8
Authentication-Results: mx.google.com; spf=pass (google.com: domain of support@trusted-vendor.com designates 192.0.2.1 as permitted sender); dkim=pass header.i=@trusted-vendor.com; dmarc=pass

Hello, your monthly statement is now available for review.
Thank you for your business.`;

    const result = await EmailThreatEngine.analyzeEmail(cleanEml);
    assert.strictEqual(result.riskLevel, 'CLEAN', `Expected CLEAN but got ${result.riskLevel}`);
    assert.strictEqual(result.observedSpf, 'PASS');
    assert.strictEqual(result.observedDkim, 'PASS');
    assert.strictEqual(result.observedDmarc, 'PASS');
    assert.strictEqual(result.findings.length, 0, `Expected 0 findings but got ${result.findings.length}`);
  });

  // 2. Spoofed Sender (Display Name Spoofing & Reply-To Mismatch)
  await test("2. Spoofed sender with display name trick and mismatched Reply-To", async () => {
    const spoofedEml = `From: "PayPal Support <support@paypal.com>" <attacker@phishing-relay.org>
Reply-To: credential-harvest@stealth-collect.com
To: victim@cybershield.local
Subject: Important Notification
Date: Mon, 12 Oct 2026 10:00:00 +0000
Message-ID: <spoof-001@phishing-relay.org>
Authentication-Results: mx.google.com; spf=pass

Please review your profile details.`;

    const result = await EmailThreatEngine.analyzeEmail(spoofedEml);
    const hasDisplayNameSpoof = result.findings.some(f => f.rule === 'SENDER_DISPLAY_NAME_SPOOF');
    const hasReplyToMismatch = result.findings.some(f => f.rule === 'SENDER_REPLY_TO_MISMATCH');

    assert.ok(hasDisplayNameSpoof, "Expected SENDER_DISPLAY_NAME_SPOOF finding");
    assert.ok(hasReplyToMismatch, "Expected SENDER_REPLY_TO_MISMATCH finding");
    assert.ok(result.riskScore >= 20, `Risk score should be elevated (got ${result.riskScore})`);
  });

  // 3. Failed Authentication Evidence
  await test("3. Failed authentication evidence (SPF fail, DKIM fail, DMARC fail)", async () => {
    const failedAuthEml = `From: "Bank Admin" <alerts@secure-bank.com>
To: customer@cybershield.local
Subject: Security Alert
Date: Mon, 12 Oct 2026 10:00:00 +0000
Message-ID: <failauth-999@badhost.net>
Authentication-Results: mx.google.com; spf=fail; dkim=fail; dmarc=fail

We detected unusual login activity.`;

    const result = await EmailThreatEngine.analyzeEmail(failedAuthEml);
    assert.strictEqual(result.observedSpf, 'FAIL');
    assert.strictEqual(result.observedDkim, 'FAIL');
    assert.strictEqual(result.observedDmarc, 'FAIL');
    assert.strictEqual(result.riskLevel, 'HIGH_RISK');

    const rules = result.findings.map(f => f.rule);
    assert.ok(rules.includes('AUTH_SPF_FAIL'), "Missing AUTH_SPF_FAIL");
    assert.ok(rules.includes('AUTH_DKIM_FAIL'), "Missing AUTH_DKIM_FAIL");
    assert.ok(rules.includes('AUTH_DMARC_FAIL'), "Missing AUTH_DMARC_FAIL");
  });

  // 4. Lookalike / Punycode Domain
  await test("4. Lookalike domain with Cyrillic homoglyph (pаypal.com)", async () => {
    // Note: The 'а' below is Cyrillic small letter a (U+0430)
    const homoglyphEml = `From: "Security" <alerts@pаypal.com>
To: user@cybershield.local
Subject: Verify Your Account
Date: Mon, 12 Oct 2026 10:00:00 +0000
Message-ID: <homoglyph-123@pаypal.com>

Please click to verify your account.`;

    const result = await EmailThreatEngine.analyzeEmail(homoglyphEml);
    const hasHomoglyphFinding = result.findings.some(f => f.rule === 'SENDER_PUNYCODE_HOMOGLYPH');
    assert.ok(hasHomoglyphFinding, "Expected SENDER_PUNYCODE_HOMOGLYPH finding for Cyrillic homoglyph domain");
    assert.strictEqual(result.riskLevel, 'HIGH_RISK');
  });

  // 5. Suspicious URLs (IP host and Text vs Href mismatch)
  await test("5. Suspicious URL with raw IP address and anchor text mismatch", async () => {
    const phishUrlEml = `From: "Account Team" <notice@updates.org>
To: user@cybershield.local
Subject: Action Required
Date: Mon, 12 Oct 2026 10:00:00 +0000
Content-Type: text/html; charset=utf-8

<p>Please log in here: <a href="http://192.168.1.100/login">https://paypal.com/login</a></p>`;

    const result = await EmailThreatEngine.analyzeEmail(phishUrlEml);
    const hasMismatchedUrl = result.findings.some(f => f.rule === 'URL_TEXT_HREF_MISMATCH');
    const hasIpUrl = result.findings.some(f => f.rule === 'URL_IP_HOST');

    assert.ok(hasMismatchedUrl, "Expected URL_TEXT_HREF_MISMATCH finding");
    assert.ok(hasIpUrl, "Expected URL_IP_HOST finding");
    assert.ok(result.urls.some(u => u.isMismatched), "URL item should have isMismatched = true");
    assert.ok(result.urls.some(u => u.isIpHost), "URL item should have isIpHost = true");
  });

  // 6. Attachment SHA-256 Calculation
  await test("6. Attachment streaming SHA-256 calculation verification", async () => {
    const rawPayload = Buffer.from("SYNTHETIC_SAFE_TEST_ATTACHMENT_DATA_FOR_SHA256_VERIFICATION");
    const expectedSha256 = crypto.createHash('sha256').update(rawPayload).digest('hex');
    const base64Content = rawPayload.toString('base64');

    const attachmentEml = `From: "Colleague" <colleague@company.local>
To: user@cybershield.local
Subject: Test Attachment
Date: Mon, 12 Oct 2026 10:00:00 +0000
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="BOUNDARY123"

--BOUNDARY123
Content-Type: text/plain; charset=utf-8

See attached file.
--BOUNDARY123
Content-Type: text/plain; name="test_data.txt"
Content-Disposition: attachment; filename="test_data.txt"
Content-Transfer-Encoding: base64

${base64Content}
--BOUNDARY123--`;

    const result = await EmailThreatEngine.analyzeEmail(attachmentEml);
    assert.strictEqual(result.attachments.length, 1, "Expected 1 attachment");
    const att = result.attachments[0];
    assert.strictEqual(att.sha256, expectedSha256, `SHA-256 mismatch! Got ${att.sha256}, expected ${expectedSha256}`);
  });

  // 7. Attachment Extension / Content Mismatch (Disguised PE Executable)
  await test("7. Attachment disguised executable (PDF extension with PE 'MZ' magic bytes)", async () => {
    // Create synthetic buffer with Windows PE 'MZ' magic bytes [0x4D, 0x5A]
    const fakePeBuffer = Buffer.alloc(128);
    fakePeBuffer[0] = 0x4D; // 'M'
    fakePeBuffer[1] = 0x5A; // 'Z'
    fakePeBuffer.write("This is a disguised PE executable test fixture", 2);

    const base64Pe = fakePeBuffer.toString('base64');

    const disguisedEml = `From: "Supplier" <billing@supplier-hub.net>
To: accounting@cybershield.local
Subject: Invoice Attached
Date: Mon, 12 Oct 2026 10:00:00 +0000
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="BOUND456"

--BOUND456
Content-Type: text/plain; charset=utf-8

Please check invoice.
--BOUND456
Content-Type: application/pdf; name="invoice_october.pdf"
Content-Disposition: attachment; filename="invoice_october.pdf"
Content-Transfer-Encoding: base64

${base64Pe}
--BOUND456--`;

    const result = await EmailThreatEngine.analyzeEmail(disguisedEml);
    const hasMagicMismatch = result.findings.some(f => f.rule === 'ATTACHMENT_MAGIC_MISMATCH');
    assert.ok(hasMagicMismatch, "Expected ATTACHMENT_MAGIC_MISMATCH finding for PDF with MZ magic bytes");
    assert.strictEqual(result.riskLevel, 'HIGH_RISK');
  });

  // 8. Malformed Email Handling
  await test("8. Malformed/corrupted email handling without crashing", async () => {
    const corruptPayload = Buffer.from([0x00, 0xFF, 0xFE, 0x12, 0x34, 0x56, 0x78]);
    const result = await EmailThreatEngine.analyzeEmail(corruptPayload);
    assert.ok(result, "Result should be returned");
    assert.ok(result.riskLevel === 'UNKNOWN' || result.riskLevel === 'HIGH_RISK');
  });

  // 9. Missing Headers / Unavailable Evidence
  await test("9. Missing headers represented as UNAVAILABLE (never auto-pass)", async () => {
    const missingHeadersEml = `From: simple@domain.local
To: user@domain.local
Subject: Hello
Date: Mon, 12 Oct 2026 10:00:00 +0000

Simple message with zero authentication headers.`;

    const result = await EmailThreatEngine.analyzeEmail(missingHeadersEml);
    assert.strictEqual(result.observedSpf, 'UNAVAILABLE');
    assert.strictEqual(result.observedDkim, 'UNAVAILABLE');
    assert.strictEqual(result.observedDmarc, 'UNAVAILABLE');
    assert.strictEqual(result.riskLevel, 'UNKNOWN', "Should be UNKNOWN when auth evidence is unavailable");
  });

  // 10. Deduplication by Provider Message ID
  await test("10. Deduplication by provider message ID in MailboxManager", async () => {
    const manager = getMailboxManager();
    const testId = `msg-dedup-test-${Date.now()}`;

    // First check: should not exist
    assert.strictEqual(manager.syncedMessageIds.has(testId), false);

    // Simulate observing message
    manager.syncedMessageIds.add(testId);
    manager.saveState();

    // Reload state
    manager.loadState();
    assert.strictEqual(manager.syncedMessageIds.has(testId), true, "Deduplication ID should persist");
  });

  // 11. Provider Authentication Failure Handling
  await test("11. Mailbox provider error handling without crashing", async () => {
    const manager = getMailboxManager();
    const mockId = `mbx-fail-test-${Date.now()}`;

    await manager.configureAccount({
      id: mockId,
      provider: 'GMAIL',
      emailAddress: 'test-user@gmail.com',
      clientId: 'invalid-client-id',
      clientSecret: 'invalid-secret',
      refreshToken: 'invalid-token'
    });

    let threwError = false;
    try {
      await manager.syncAccount(mockId);
    } catch (err) {
      threwError = true;
    }

    assert.ok(threwError, "Expected syncAccount to reject on invalid credentials");
    const summary = manager.getAccountsSummary();
    const acc = summary.find(a => a.id === mockId);
    assert.strictEqual(acc.status, 'ERROR', "Account status should transition to ERROR");
    assert.ok(acc.lastError, "Account should record lastError explanation");

    // Clean up
    manager.removeAccount(mockId);
  });

  // 12. Offline Analysis
  await test("12. Offline analysis execution (no external HTTP dependencies)", async () => {
    const offlineEml = `From: "Offline Admin" <admin@intranet.local>
To: dev@intranet.local
Subject: Internal Notice
Date: Mon, 12 Oct 2026 10:00:00 +0000

Server reboot scheduled at 23:00.`;

    const start = Date.now();
    const result = await EmailThreatEngine.analyzeEmail(offlineEml);
    const duration = Date.now() - start;

    assert.ok(result, "Offline analysis completed");
    assert.ok(duration < 2000, `Offline analysis should be near instantaneous (took ${duration}ms)`);
  });

  // 13. Database Persistence & Incident Creation
  await test("13. SQLite database persistence and Incident creation via Prisma", async () => {
    initDb();
    const prisma = getPrisma();
    assert.ok(prisma, "Prisma client initialized");

    const highRiskEml = `From: "Fraud Department <alert@bank.com>" <scammer@evil-relay.xyz>
Reply-To: phish@attacker-inbox.net
To: victim@cybershield.local
Subject: Urgent: Wire Transfer Account Suspended
Date: Mon, 12 Oct 2026 10:00:00 +0000
Authentication-Results: mx.google.com; spf=fail; dmarc=fail

Urgent wire transfer required. Please click here to verify your identity: http://10.0.0.99/login`;

    const analysis = await EmailThreatEngine.analyzeEmail(highRiskEml);
    assert.strictEqual(analysis.riskLevel, 'HIGH_RISK');

    const saved = await EmailStorage.saveAnalysis(analysis);
    assert.ok(saved.incidentId, "High risk analysis should automatically generate an Incident ID");

    // Verify record exists in SQLite
    const dbRecord = await prisma.emailAnalysis.findUnique({
      where: { id: saved.messageId },
      include: { incident: true, threatIndicators: true, urls: true }
    });

    assert.ok(dbRecord, "EmailAnalysis record must exist in SQLite database");
    assert.strictEqual(dbRecord.riskLevel, 'HIGH_RISK');
    assert.ok(dbRecord.incident, "Incident record must be linked in database");
    assert.strictEqual(dbRecord.incident.vector, 'EMAIL_VECTOR');
  });

  // 14. Browser SPA Navigation Between Different Messages
  await test("14. Browser SPA navigation message switching without stale analysis state", async () => {
    // Simulate opening Email A
    const emailA = `From: "Vendor" <orders@amazon.com>
To: buyer@cybershield.local
Subject: Your Order Shipped
Message-ID: <order-msg-111@amazon.com>
Authentication-Results: mx.google.com; spf=pass; dkim=pass; dmarc=pass

Your item is on the way.`;

    const resultA = await EmailThreatEngine.analyzeEmail(emailA);
    assert.strictEqual(resultA.riskLevel, 'CLEAN');
    assert.strictEqual(resultA.messageId, '<order-msg-111@amazon.com>');

    // Simulate switching to Email B in webmail SPA
    const emailB = `From: "Payroll Office" <hr@phish-corp.net>
To: employee@cybershield.local
Subject: Urgent: Verify Direct Deposit
Message-ID: <payroll-msg-222@phish-corp.net>
Authentication-Results: mx.google.com; spf=fail

Please update your banking details: http://192.168.1.50/update`;

    const resultB = await EmailThreatEngine.analyzeEmail(emailB);
    assert.strictEqual(resultB.messageId, '<payroll-msg-222@phish-corp.net>');
    assert.notStrictEqual(resultB.riskLevel, resultA.riskLevel, "Switched message must evaluate independently");
    assert.strictEqual(resultB.riskLevel, 'HIGH_RISK');
    assert.ok(resultB.findings.some(f => f.rule === 'AUTH_SPF_FAIL'), "Email B must have its own isolated findings");
  });

  console.log("\n==================================================");
  console.log(`  TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log("==================================================");

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error("Test runner fatal error:", err);
  process.exit(1);
});
