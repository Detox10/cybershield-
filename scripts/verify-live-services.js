const { checkPasswordHibp, explainAlertWithAi } = require('../backend/securityTools');
const { lookupVirusTotalHash } = require('../backend/extendedScanner');

const EICAR_SHA256 = '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f';

async function main() {
  console.log('======================================================');
  console.log('  CyberShield 1.0.0 — Live External Services Verification');
  console.log('======================================================\n');

  // 1. HIBP k-Anonymity Check (Keyless — sends only 5 SHA-1 hex prefix characters)
  console.log('[1/3] Checking HIBP k-Anonymity Range API (keyless prefix lookup)...');
  try {
    const hibp = await checkPasswordHibp('password');
    if (hibp.ok) {
      console.log(`  PASS: prefixSent=${hibp.prefixSent}, pwned=${hibp.pwned}, count=${hibp.count}`);
    } else {
      console.log(`  UNAVAILABLE: ${hibp.error}`);
    }
  } catch (err) {
    console.log(`  ERROR: ${String(err.message || err)}`);
  }

  // 2. VirusTotal v3 API Check (Requires VIRUSTOTAL_API_KEY)
  console.log('\n[2/3] Checking VirusTotal v3 API (EICAR known test hash)...');
  const vtKey = (process.env.VIRUSTOTAL_API_KEY || '').trim();
  if (!vtKey) {
    console.log('  SKIPPED: VIRUSTOTAL_API_KEY is not set in environment.');
    console.log('  To verify live: $env:VIRUSTOTAL_API_KEY="your_key"; node scripts/verify-live-services.js');
  } else {
    try {
      const vt = await lookupVirusTotalHash(EICAR_SHA256, vtKey);
      if (vt.ok) {
        console.log(`  PASS: positives=${vt.positives}/${vt.totalEngines}, malicious=${vt.isMalicious}`);
      } else {
        console.log(`  FAILED/UNAVAILABLE: ${vt.error}`);
      }
    } catch (err) {
      console.log(`  ERROR: ${String(err.message || err)}`);
    }
  }

  // 3. AI Alert Explainer (Uses GEMINI_API_KEY or OPENAI_API_KEY; falls back to offline explainer)
  console.log('\n[3/3] Checking AI Alert Explainer...');
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  const sampleAlert = {
    title: 'Unsigned PE Binary with W+X Section',
    severity: 'HIGH',
    category: 'File Scanner',
    description: 'PE section .upx0 marked writable+executable with Shannon entropy 7.68.',
  };

  if (!geminiKey && !openaiKey) {
    const offline = await explainAlertWithAi({ alert: sampleAlert, apiKey: '' });
    console.log('  SKIPPED LIVE CLOUD AI: Neither GEMINI_API_KEY nor OPENAI_API_KEY is set.');
    console.log(`  OFFLINE FALLBACK PASS: mode=${offline.mode}, summary="${offline.summary.slice(0, 90)}..."`);
    console.log('  To verify live cloud AI: $env:GEMINI_API_KEY="your_key"; node scripts/verify-live-services.js');
  } else {
    try {
      const provider = geminiKey ? 'gemini' : 'openai';
      const apiKey = geminiKey || openaiKey;
      const ai = await explainAlertWithAi({ alert: sampleAlert, apiKey, provider });
      console.log(`  RESULT (${provider}): mode=${ai.mode}, ok=${ai.ok}, summary="${String(ai.summary || '').slice(0, 100)}..."`);
    } catch (err) {
      console.log(`  ERROR: ${String(err.message || err)}`);
    }
  }

  console.log('\nDone.');
}

main().catch((err) => {
  console.error('verify-live-services fatal error:', err);
  process.exit(1);
});
