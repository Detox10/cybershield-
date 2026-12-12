const assert = require('assert');
const { CyberShieldHeuristics } = require('../extension/heuristics');

console.log('--- Testing CyberShield Webmail Heuristics Engine ---');

// Test 1: Benign email
{
  const result = CyberShieldHeuristics.analyze({
    subject: 'Quarterly Team Sync Agenda',
    fromName: 'Sarah Jenkins',
    fromAddress: 's.jenkins@acme-corp.com',
    body: 'Hi team, please find attached the discussion notes for tomorrow morning meeting.',
    links: [{ text: 'Google Meet', href: 'https://meet.google.com/abc-defg-hij' }],
    attachments: [{ name: 'meeting_notes.pdf' }]
  });
  assert.strictEqual(result.verdict, 'NO_INDICATORS');
  assert.strictEqual(result.severity, 'LOW');
  assert.strictEqual(result.indicators.length, 0);
  console.log('✓ Test 1 Passed: Benign legitimate email classified as NO_INDICATORS');
}

// Test 2: Display name brand spoofing
{
  const result = CyberShieldHeuristics.analyze({
    subject: 'Action Required: Your PayPal Account Has Been Limited',
    fromName: 'PayPal Security Support',
    fromAddress: 'service@secure-verify-update.ru',
    body: 'Your account was flagged for suspicious activity. Log in now.',
    links: [{ text: 'Resolve Limitation', href: 'http://secure-verify-update.ru/login' }]
  });
  assert.strictEqual(result.verdict, 'SUSPICIOUS');
  assert.ok(result.indicators.includes('DISPLAY_NAME_BRAND_SPOOF'));
  console.log('✓ Test 2 Passed: Display name brand spoofing flagged as SUSPICIOUS');
}

// Test 3: Punycode / Homoglyph domain
{
  const result = CyberShieldHeuristics.analyze({
    subject: 'Microsoft Security Alert',
    fromName: 'Microsoft Support',
    fromAddress: 'admin@xn--microsft-p0a.com',
    body: 'Password reset requested.'
  });
  assert.strictEqual(result.verdict, 'HIGH_RISK');
  assert.ok(result.indicators.includes('PUNYCODE_HOMOGLYPH_DOMAIN'));
  console.log('✓ Test 3 Passed: Punycode / Homoglyph domain flagged as HIGH_RISK');
}

// Test 4: Misleading hyperlink destination
{
  const result = CyberShieldHeuristics.analyze({
    subject: 'Please verify document',
    fromName: 'IT Department',
    fromAddress: 'it@company.com',
    body: 'Click here to confirm your Office 365 identity: https://login.microsoftonline.com/auth',
    links: [{ text: 'https://login.microsoftonline.com/auth', href: 'https://evil-credential-harvester.com/stealer' }]
  });
  assert.strictEqual(result.verdict, 'HIGH_RISK');
  assert.ok(result.indicators.includes('MISLEADING_LINK_DESTINATION'));
  console.log('✓ Test 4 Passed: Misleading hyperlink flagged as HIGH_RISK');
}

// Test 5: Double extension dangerous attachment
{
  const result = CyberShieldHeuristics.analyze({
    subject: 'Overdue Invoice #94821',
    fromName: 'Accounts Payable',
    fromAddress: 'billing@contractor.com',
    body: 'Please review the attached invoice PDF urgently.',
    attachments: [{ name: 'Invoice_October_94821.pdf.exe' }]
  });
  assert.strictEqual(result.verdict, 'HIGH_RISK');
  assert.ok(result.indicators.includes('DOUBLE_EXTENSION_ATTACHMENT'));
  console.log('✓ Test 5 Passed: Double extension attachment flagged as HIGH_RISK');
}

// Test 6: Incomplete analysis when content missing
{
  const result = CyberShieldHeuristics.analyze(null);
  assert.strictEqual(result.verdict, 'ANALYSIS_INCOMPLETE');
  console.log('✓ Test 6 Passed: Incomplete analysis handled cleanly');
}

console.log('All 6 extension heuristic unit tests PASSED cleanly!');
