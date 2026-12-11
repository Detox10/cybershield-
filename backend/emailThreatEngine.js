const crypto = require('crypto');
let simpleParser = null;
try {
  const mp = require('mailparser');
  simpleParser = mp.simpleParser;
} catch (err) {
  console.error('[EmailThreatEngine] Notice: mailparser deferred or unavailable at initial import:', err.message);
}

/**
 * Common homoglyph mappings (Cyrillic, Greek to Latin lookalikes)
 */
const HOMOGLYPHS = {
  'а': 'a', 'с': 'c', 'е': 'e', 'о': 'o', 'р': 'p', 'х': 'x', 'у': 'y',
  'А': 'A', 'В': 'B', 'С': 'C', 'Е': 'E', 'Н': 'H', 'К': 'K', 'М': 'M',
  'О': 'O', 'Р': 'P', 'Т': 'T', 'Х': 'X', 'У': 'Y', 'і': 'i', 'ј': 'j',
  'ѕ': 's', 'ԁ': 'd', 'ԛ': 'q', 'ԝ': 'w'
};

const KNOWN_TARGET_DOMAINS = [
  'paypal.com', 'microsoft.com', 'google.com', 'apple.com', 'amazon.com',
  'chase.com', 'wellsfargo.com', 'bankofamerica.com', 'netflix.com',
  'irs.gov', 'dropbox.com', 'docusign.com', 'office.com', 'linkedin.com'
];

const RISKY_EXTENSIONS = new Set([
  'exe', 'scr', 'bat', 'cmd', 'pif', 'cpl', 'vbs', 'js', 'jse',
  'wsf', 'ps1', 'hta', 'iso', 'img', 'vhd', 'docm', 'xlsm', 'pptm'
]);

const FILE_MAGIC_SIGNATURES = [
  { type: 'PE_EXECUTABLE', magic: [0x4D, 0x5A], ext: ['exe', 'dll', 'sys', 'scr', 'cpl'] },
  { type: 'ZIP_ARCHIVE', magic: [0x50, 0x4B, 0x03, 0x04], ext: ['zip', 'docx', 'xlsx', 'pptx', 'jar', 'apk'] },
  { type: 'PDF_DOCUMENT', magic: [0x25, 0x50, 0x44, 0x46], ext: ['pdf'] },
  { type: 'ELF_EXECUTABLE', magic: [0x7F, 0x45, 0x4C, 0x46], ext: ['elf', 'bin'] },
  { type: '7Z_ARCHIVE', magic: [0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C], ext: ['7z'] },
  { type: 'RAR_ARCHIVE', magic: [0x52, 0x61, 0x72, 0x21, 0x1A, 0x07], ext: ['rar'] }
];

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB

/**
 * Checks if a string contains homoglyphs or lookalikes of popular domains
 */
function checkHomoglyphsAndLookalikes(domain) {
  if (!domain || typeof domain !== 'string') return null;
  const lower = domain.toLowerCase();

  // Punycode detection
  if (lower.includes('xn--')) {
    return {
      type: 'PUNYCODE_DETECTED',
      details: `Domain contains Internationalized Domain Name (Punycode): ${domain}`
    };
  }

  // Check character-by-character for non-ASCII homoglyphs
  let normalized = '';
  let hasHomoglyph = false;
  for (const char of domain) {
    if (HOMOGLYPHS[char]) {
      normalized += HOMOGLYPHS[char];
      hasHomoglyph = true;
    } else {
      normalized += char;
    }
  }

  if (hasHomoglyph) {
    return {
      type: 'HOMOGLYPH_DETECTED',
      details: `Domain uses non-ASCII characters that mimic Latin letters: ${domain} (looks like ${normalized})`,
      normalized
    };
  }

  // Check lookalike against high-value target domains
  for (const target of KNOWN_TARGET_DOMAINS) {
    if (lower !== target && (lower.includes(target.replace('.com', '')) || levenshteinDistance(lower, target) === 1)) {
      return {
        type: 'TARGET_LOOKALIKE',
        details: `Domain '${domain}' is a suspicious lookalike/typo-squat of trusted brand '${target}'`
      };
    }
  }

  return null;
}

function levenshteinDistance(a, b) {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const matrix = [];
  for (let i = 0; i <= b.length; i++) matrix[i] = [i];
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }
  return matrix[b.length][a.length];
}

/**
 * Detect file type from magic bytes
 */
function detectMagicType(buffer) {
  if (!buffer || buffer.length < 4) return null;
  for (const sig of FILE_MAGIC_SIGNATURES) {
    let match = true;
    for (let i = 0; i < sig.magic.length; i++) {
      if (buffer[i] !== sig.magic[i]) {
        match = false;
        break;
      }
    }
    if (match) return sig;
  }
  return null;
}

class EmailThreatEngine {
  static async evaluateSenderPolicies(senderAddress, messageId, options = {}) {
    const clean = String(senderAddress || '').trim().toLowerCase();
    if (!clean) return { blockedFinding: null, allowlisted: false };

    let blockedList = Array.isArray(options.blockedSenders) ? options.blockedSenders : null;
    if (!blockedList) {
      try {
        const { persistenceStore } = require('./persistenceStore');
        if (persistenceStore && typeof persistenceStore.isReady === 'function' && persistenceStore.isReady()) {
          blockedList = await persistenceStore.listBlockedSenders({ activeOnly: true });
        }
      } catch (_) {}
    }

    const senderDomain = clean.includes('@') ? clean.split('@')[1] : '';
    for (const entry of blockedList || []) {
      if (!entry || entry.active === false) continue;
      const target = String(entry.sender || entry || '').trim().toLowerCase();
      if (!target) continue;
      const matched =
        clean === target ||
        (target.startsWith('@') && senderDomain && senderDomain === target.slice(1)) ||
        (!target.includes('@') && senderDomain && senderDomain === target);
      if (matched) {
        return {
          blockedFinding: {
            findingId: `fnd-${crypto.randomUUID()}`,
            messageId,
            timestamp: new Date().toISOString(),
            severity: 'CRITICAL',
            rule: 'BLOCKED_SENDER',
            evidence: `Sender '${senderAddress}' matched user Blocked Senders list ('${target}')`,
            explanation: entry.reason || 'This sender or domain was explicitly blocked via CyberShield Remediation.',
            source: 'POLICY_BLOCKLIST',
            recommendedAction: 'Quarantine message and do not reply or open attachments.',
            confidenceMethod: 'EXPLICIT_BLOCKLIST',
          },
          allowlisted: false,
        };
      }
    }
    return { blockedFinding: null, allowlisted: false };
  }

  /**
   * Parse and analyze an EML string or Buffer
   */
  static async analyzeEmail(emlInput, options = {}) {
    const findings = [];
    let parsed;

    try {
      if (!simpleParser) {
        try {
          const mp = require('mailparser');
          simpleParser = mp.simpleParser;
        } catch (loadErr) {
          throw new Error('Email analysis engine unavailable: mailparser module could not be loaded: ' + loadErr.message);
        }
      }

      if (typeof emlInput === 'string' || Buffer.isBuffer(emlInput)) {
        parsed = await simpleParser(emlInput);
      } else if (emlInput && typeof emlInput === 'object') {
        if (!(emlInput.headers instanceof Map)) {
          return await this.analyzeStructuredEmail(emlInput, options);
        }
        parsed = emlInput;
      } else {
        throw new Error('Invalid email input: Expected raw EML string, buffer, or parsed object');
      }
    } catch (err) {
      if (err.message && err.message.startsWith('Email analysis engine unavailable:')) {
        throw err;
      }
      return {
        messageId: 'unknown',
        subject: 'Corrupted / Malformed Email',
        sender: 'UNKNOWN',
        recipient: 'UNKNOWN',
        date: new Date().toISOString(),
        riskScore: 60,
        riskLevel: 'UNKNOWN',
        findings: [{
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId: 'malformed',
          timestamp: new Date().toISOString(),
          severity: 'HIGH',
          rule: 'CORRUPTED_EMAIL_STRUCTURE',
          evidence: String(err.message),
          explanation: 'The email payload could not be parsed according to RFC 5322 MIME standards.',
          source: 'HEADER_AUTH',
          recommendedAction: 'Isolate message and do not attempt to open attachments or links.',
          confidenceMethod: 'PARSER_SYNTAX_ERROR'
        }],
        observedSpf: 'UNAVAILABLE',
        observedDkim: 'UNAVAILABLE',
        observedDmarc: 'UNAVAILABLE',
        headers: [],
        urls: [],
        attachments: [],
        explanation: 'Failed to parse email message payload.'
      };
    }

    const messageId = parsed.messageId || `msg-${crypto.randomUUID()}`;
    const subject = parsed.subject || '(No Subject)';
    const senderAddress = parsed.from?.value?.[0]?.address || '';
    const senderName = parsed.from?.value?.[0]?.name || '';
    const replyToAddress = parsed.replyTo?.value?.[0]?.address || '';
    const recipientAddress = parsed.to ? (Array.isArray(parsed.to) ? parsed.to[0]?.value?.[0]?.address : parsed.to.value?.[0]?.address) : '';
    const emailDate = parsed.date ? new Date(parsed.date).toISOString() : new Date().toISOString();

    // 1. Analyze Headers and Authentication
    const headersList = [];
    parsed.headers.forEach((value, key) => {
      headersList.push({
        key,
        value: typeof value === 'string' ? value : JSON.stringify(value)
      });
    });

    const authAnalysis = this.analyzeAuthentication(parsed.headers, senderAddress, senderName, replyToAddress, messageId);
    findings.push(...authAnalysis.findings);

    // 2. Analyze URLs
    const urlAnalysis = this.analyzeUrls(parsed.text || '', parsed.html || '', messageId);
    findings.push(...urlAnalysis.findings);

    // 3. Analyze Attachments
    const attachmentAnalysis = this.analyzeAttachments(parsed.attachments || [], messageId);
    findings.push(...attachmentAnalysis.findings);

    // 4. Content and BEC Heuristics
    const contentAnalysis = this.analyzeContentHeuristics(subject, parsed.text || '', senderAddress, messageId);
    findings.push(...contentAnalysis.findings);

    const senderPolicy = await this.evaluateSenderPolicies(senderAddress, messageId, options);
    if (senderPolicy.blockedFinding) findings.push(senderPolicy.blockedFinding);

    // 5. Calculate Final Risk Score and Classification
    let riskScore = 0;
    for (const f of findings) {
      if (f.severity === 'CRITICAL') riskScore += 45;
      else if (f.severity === 'HIGH') riskScore += 25;
      else if (f.severity === 'MEDIUM') riskScore += 15;
      else if (f.severity === 'LOW') riskScore += 5;
    }
    riskScore = Math.min(100, riskScore);

    let riskLevel = 'CLEAN';
    if (findings.some(f => f.severity === 'CRITICAL') || riskScore >= 50) {
      riskLevel = 'HIGH_RISK';
    } else if (findings.some(f => f.severity === 'HIGH' || f.severity === 'MEDIUM') || riskScore >= 20) {
      riskLevel = 'SUSPICIOUS';
    } else if (authAnalysis.observedSpf === 'UNAVAILABLE' && authAnalysis.observedDkim === 'UNAVAILABLE' && findings.length === 0) {
      riskLevel = 'UNKNOWN';
    }

    return {
      messageId,
      subject,
      sender: senderAddress,
      senderName,
      replyTo: replyToAddress,
      recipient: recipientAddress,
      date: emailDate,
      observedSpf: authAnalysis.observedSpf,
      observedDkim: authAnalysis.observedDkim,
      observedDmarc: authAnalysis.observedDmarc,
      authTrustLevel: authAnalysis.authTrustLevel,
      riskScore,
      riskLevel,
      findings,
      headers: headersList.slice(0, 100),
      urls: urlAnalysis.urls,
      attachments: attachmentAnalysis.attachments,
      explanation: this.buildOverallExplanation(riskLevel, findings)
    };
  }

  /**
   * Analyze a structured webmail DOM payload (from browser extension)
   * safely without requiring raw MIME headers.
   */
  static async analyzeStructuredEmail(payload = {}, options = {}) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid structured email payload');
    }

    const messageId = payload.messageId || payload.id || `msg-${crypto.randomUUID()}`;
    const subject = String(payload.subject || '(No Subject)').trim();
    const senderAddress = String(payload.fromAddress || payload.sender || '').trim();
    const senderName = String(payload.fromName || payload.senderName || '').trim();
    const replyToAddress = String(payload.replyTo || '').trim();
    const recipientAddress = String(payload.recipient || '').trim();
    const bodyText = String(payload.body || payload.text || '').trim();
    const links = Array.isArray(payload.links) ? payload.links : [];
    const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];
    const emailDate = payload.date ? new Date(payload.date).toISOString() : new Date().toISOString();

    const headerMap = new Map();
    if (payload.headers instanceof Map) {
      payload.headers.forEach((v, k) => headerMap.set(String(k).toLowerCase(), v));
    } else if (Array.isArray(payload.headers)) {
      for (const h of payload.headers) {
        if (h && h.key) headerMap.set(String(h.key).toLowerCase(), h.value);
      }
    } else if (payload.headers && typeof payload.headers === 'object') {
      for (const [k, v] of Object.entries(payload.headers)) {
        headerMap.set(String(k).toLowerCase(), v);
      }
    }

    const findings = [];
    const authAnalysis = this.analyzeAuthentication(headerMap, senderAddress, senderName, replyToAddress, messageId);
    findings.push(...authAnalysis.findings);

    // Brand display-name spoofing check for webmail DOM payloads
    if (senderName && senderAddress) {
      const senderDomain = senderAddress.split('@')[1]?.toLowerCase() || '';
      const lowerName = senderName.toLowerCase();
      for (const target of KNOWN_TARGET_DOMAINS) {
        const brand = target.split('.')[0];
        if (brand && lowerName.includes(brand) && senderDomain && !senderDomain.endsWith(target)) {
          findings.push({
            findingId: `fnd-${crypto.randomUUID()}`,
            messageId,
            timestamp: new Date().toISOString(),
            severity: 'HIGH',
            rule: 'SENDER_DISPLAY_NAME_BRAND_SPOOF',
            evidence: `Display Name "${senderName}" impersonates '${target}' from external domain '${senderDomain}'`,
            explanation: `The sender display name references '${brand}', but the actual sender domain '${senderDomain}' does not belong to '${target}'.`,
            source: 'SENDER_ALIGNMENT',
            recommendedAction: 'Do not trust the display name; verify the actual sender address.',
            confidenceMethod: 'BRAND_DISPLAY_NAME_ALIGNMENT'
          });
          break;
        }
      }
    }

    const urlAnalysis = this.analyzeUrls(bodyText, '', messageId);
    const seenUrls = new Set(urlAnalysis.urls.map(u => u.url));
    findings.push(...urlAnalysis.findings);

    for (const link of links) {
      if (!link) continue;
      const href = typeof link === 'string' ? link.trim() : String(link.href || '').trim();
      const text = typeof link === 'string' ? '' : String(link.text || '').trim();
      if ((href.startsWith('http://') || href.startsWith('https://')) && !seenUrls.has(href)) {
        this.processUrl(href, text, messageId, urlAnalysis.urls, seenUrls, findings);
      }
    }

    const attachmentAnalysis = this.analyzeAttachments(rawAttachments, messageId);
    findings.push(...attachmentAnalysis.findings);

    const contentAnalysis = this.analyzeContentHeuristics(subject, bodyText, senderAddress, messageId);
    findings.push(...contentAnalysis.findings);

    const senderPolicy = await this.evaluateSenderPolicies(senderAddress, messageId, options);
    if (senderPolicy.blockedFinding) findings.push(senderPolicy.blockedFinding);

    let riskScore = 0;
    for (const f of findings) {
      if (f.severity === 'CRITICAL') riskScore += 45;
      else if (f.severity === 'HIGH') riskScore += 25;
      else if (f.severity === 'MEDIUM') riskScore += 15;
      else if (f.severity === 'LOW') riskScore += 5;
    }
    riskScore = Math.min(100, riskScore);

    let riskLevel = 'CLEAN';
    let verdict = 'NO_INDICATORS';
    if (findings.some(f => f.severity === 'CRITICAL') || riskScore >= 50) {
      riskLevel = 'HIGH_RISK';
      verdict = 'HIGH_RISK';
    } else if (findings.some(f => f.severity === 'HIGH' || f.severity === 'MEDIUM') || riskScore >= 20) {
      riskLevel = 'SUSPICIOUS';
      verdict = 'SUSPICIOUS';
    }

    const headersList = [];
    headerMap.forEach((value, key) => {
      headersList.push({
        key,
        value: typeof value === 'string' ? value : JSON.stringify(value)
      });
    });

    const explanation = findings.length === 0
      ? 'Webmail content, links, and attachment metadata passed desktop heuristic validation with no threat indicators.'
      : this.buildOverallExplanation(riskLevel, findings);

    return {
      messageId,
      subject,
      sender: senderAddress,
      senderName,
      fromAddress: senderAddress,
      fromName: senderName,
      replyTo: replyToAddress,
      recipient: recipientAddress,
      date: emailDate,
      observedSpf: authAnalysis.observedSpf,
      observedDkim: authAnalysis.observedDkim,
      observedDmarc: authAnalysis.observedDmarc,
      authTrustLevel: authAnalysis.authTrustLevel,
      riskScore,
      score: riskScore,
      riskLevel,
      verdict,
      findings,
      evidence: findings.map(f => f.evidence || f.explanation).filter(Boolean),
      headers: headersList.slice(0, 100),
      urls: urlAnalysis.urls,
      attachments: attachmentAnalysis.attachments,
      explanation,
      disclaimer: explanation
    };
  }

  /**
   * Header Authentication Analysis
   */
  static analyzeAuthentication(headers, senderAddress, senderName, replyToAddress, messageId) {
    const findings = [];
    let observedSpf = 'UNAVAILABLE';
    let observedDkim = 'UNAVAILABLE';
    let observedDmarc = 'UNAVAILABLE';
    let authTrustLevel = 'UNTRUSTED_OR_MISSING';

    const authResultsHeader = headers.get('authentication-results');
    const receivedSpfHeader = headers.get('received-spf');
    const returnPathHeader = headers.get('return-path');
    const dkimSignatureHeader = headers.get('dkim-signature');

    // Parse Authentication-Results
    if (authResultsHeader) {
      const authStr = typeof authResultsHeader === 'string' ? authResultsHeader : JSON.stringify(authResultsHeader);
      const lower = authStr.toLowerCase();

      // Check if originating from a recognized trusted receiving MTA
      if (lower.includes('google.com') || lower.includes('outlook.com') || lower.includes('protection.outlook.com') || lower.includes('mimecast') || lower.includes('mx.')) {
        authTrustLevel = 'VERIFIED_RECIPIENT_MTA';
      } else {
        authTrustLevel = 'UNVERIFIED_HEADER';
      }

      // SPF
      const spfMatch = lower.match(/spf=([a-z]+)/);
      if (spfMatch) {
        observedSpf = spfMatch[1].toUpperCase();
      }

      // DKIM
      const dkimMatch = lower.match(/dkim=([a-z]+)/);
      if (dkimMatch) {
        observedDkim = dkimMatch[1].toUpperCase();
      }

      // DMARC
      const dmarcMatch = lower.match(/dmarc=([a-z]+)/);
      if (dmarcMatch) {
        observedDmarc = dmarcMatch[1].toUpperCase();
      }
    } else if (receivedSpfHeader) {
      const spfStr = typeof receivedSpfHeader === 'string' ? receivedSpfHeader : JSON.stringify(receivedSpfHeader);
      const firstWord = spfStr.trim().split(/\s+/)[0]?.toLowerCase();
      if (firstWord) observedSpf = firstWord.toUpperCase();
    }

    if (dkimSignatureHeader && observedDkim === 'UNAVAILABLE') {
      observedDkim = 'PRESENT_UNVERIFIED';
    }

    // Flag SPF Failures
    if (observedSpf === 'FAIL' || observedSpf === 'PERMERROR') {
      findings.push({
        findingId: `fnd-${crypto.randomUUID()}`,
        messageId,
        timestamp: new Date().toISOString(),
        severity: 'HIGH',
        rule: 'AUTH_SPF_FAIL',
        evidence: `SPF=${observedSpf} in recipient authentication headers`,
        explanation: `The sending server's IP address is explicitly not authorized to send mail on behalf of the domain '${senderAddress.split('@')[1] || 'unknown'}'.`,
        source: 'HEADER_AUTH',
        recommendedAction: 'Treat sender domain with high skepticism. Do not click links or trust urgent requests.',
        confidenceMethod: 'RFC_7208_SPF_POLICY'
      });
    }

    // Flag DKIM Failures
    if (observedDkim === 'FAIL') {
      findings.push({
        findingId: `fnd-${crypto.randomUUID()}`,
        messageId,
        timestamp: new Date().toISOString(),
        severity: 'HIGH',
        rule: 'AUTH_DKIM_FAIL',
        evidence: `DKIM=${observedDkim}`,
        explanation: 'Cryptographic DKIM signature failed verification. The message body or headers may have been tampered with in transit.',
        source: 'HEADER_AUTH',
        recommendedAction: 'Verify communication authenticity via an independent out-of-band channel.',
        confidenceMethod: 'RFC_6376_CRYPTOGRAPHIC_VERIFICATION'
      });
    }

    // Flag DMARC Failures
    if (observedDmarc === 'FAIL') {
      findings.push({
        findingId: `fnd-${crypto.randomUUID()}`,
        messageId,
        timestamp: new Date().toISOString(),
        severity: 'CRITICAL',
        rule: 'AUTH_DMARC_FAIL',
        evidence: `DMARC=${observedDmarc}`,
        explanation: 'Domain-based Message Authentication (DMARC) alignment failed. The message violates the sender domain owner\'s published anti-spoofing policy.',
        source: 'HEADER_AUTH',
        recommendedAction: 'Quarantine or reject message. High likelihood of sender impersonation.',
        confidenceMethod: 'RFC_7489_DMARC_ALIGNMENT'
      });
    }

    // Sender alignment: From vs Return-Path
    const senderDomain = senderAddress.split('@')[1]?.toLowerCase();
    if (returnPathHeader) {
      const returnPathStr = (typeof returnPathHeader === 'string' ? returnPathHeader : JSON.stringify(returnPathHeader)).replace(/[<>]/g, '').trim();
      const returnPathDomain = returnPathStr.split('@')[1]?.toLowerCase();
      if (senderDomain && returnPathDomain && senderDomain !== returnPathDomain) {
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'MEDIUM',
          rule: 'SENDER_RETURN_PATH_MISMATCH',
          evidence: `From: ${senderAddress} vs Return-Path: ${returnPathStr}`,
          explanation: `The visible sender domain (${senderDomain}) does not align with the bounce envelope Return-Path (${returnPathDomain}).`,
          source: 'SENDER_ALIGNMENT',
          recommendedAction: 'Inspect message routing hops to ensure this is an authorized relay or mailing list.',
          confidenceMethod: 'ENVELOPE_ALIGNMENT_CHECK'
        });
      }
    }

    // Reply-To mismatch
    if (replyToAddress && senderAddress) {
      const replyToDomain = replyToAddress.split('@')[1]?.toLowerCase();
      if (senderDomain && replyToDomain && senderDomain !== replyToDomain) {
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'HIGH',
          rule: 'SENDER_REPLY_TO_MISMATCH',
          evidence: `From: ${senderAddress} vs Reply-To: ${replyToAddress}`,
          explanation: `Replies will be secretly routed to a completely different domain (${replyToDomain}) than the visible sender (${senderDomain}). Classic phishing technique.`,
          source: 'SENDER_ALIGNMENT',
          recommendedAction: 'Do not reply to this message. Confirm recipient address before communicating.',
          confidenceMethod: 'HEADER_ROUTING_DIVERGENCE'
        });
      }
    }

    // Display Name Spoofing
    if (senderName && senderAddress) {
      const embeddedEmailMatch = senderName.match(/[\w.-]+@[\w.-]+\.[a-zA-Z]{2,}/);
      if (embeddedEmailMatch && embeddedEmailMatch[0].toLowerCase() !== senderAddress.toLowerCase()) {
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'HIGH',
          rule: 'SENDER_DISPLAY_NAME_SPOOF',
          evidence: `Display Name: "${senderName}" vs Actual Address: <${senderAddress}>`,
          explanation: `The display name mimics a different email address (${embeddedEmailMatch[0]}) to deceive email client previews while sending from <${senderAddress}>.`,
          source: 'SENDER_ALIGNMENT',
          recommendedAction: 'Do not trust the display name. Check the actual sender envelope.',
          confidenceMethod: 'DISPLAY_NAME_EXTRACTION_MATCH'
        });
      }
    }

    // Punycode / Lookalike on sender domain
    if (senderDomain) {
      const lookalike = checkHomoglyphsAndLookalikes(senderDomain);
      if (lookalike) {
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'CRITICAL',
          rule: 'SENDER_PUNYCODE_HOMOGLYPH',
          evidence: `Sender Domain: ${senderDomain} (${lookalike.type})`,
          explanation: lookalike.details,
          source: 'SENDER_ALIGNMENT',
          recommendedAction: 'Block domain immediately. The domain is deliberately impersonating a legitimate brand.',
          confidenceMethod: 'HOMOGLYPH_UNICODE_ANALYSIS'
        });
      }
    }

    return {
      observedSpf,
      observedDkim,
      observedDmarc,
      authTrustLevel,
      findings
    };
  }

  /**
   * Extract & analyze URLs in HTML and Plain Text
   */
  static analyzeUrls(textContent, htmlContent, messageId) {
    const findings = [];
    const urls = [];
    const seenUrls = new Set();

    // 1. Extract from HTML <a> tags with href and anchor text
    if (htmlContent) {
      const anchorRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi;
      let match;
      while ((match = anchorRegex.exec(htmlContent)) !== null) {
        const href = match[1].trim();
        const rawAnchorText = match[2].replace(/<[^>]+>/g, '').trim();

        if (href.startsWith('http://') || href.startsWith('https://')) {
          this.processUrl(href, rawAnchorText, messageId, urls, seenUrls, findings);
        }
      }
    }

    // 2. Extract plain text URLs
    const plainUrlRegex = /(https?:\/\/[^\s"'<>]+)/g;
    const bodyContent = `${textContent} ${htmlContent}`;
    const plainMatches = bodyContent.match(plainUrlRegex) || [];
    for (const rawUrl of plainMatches) {
      const cleanUrl = rawUrl.replace(/[.,;:)]+$/, '');
      if (!seenUrls.has(cleanUrl)) {
        this.processUrl(cleanUrl, '', messageId, urls, seenUrls, findings);
      }
    }

    return { urls, findings };
  }

  static processUrl(urlStr, anchorText, messageId, urls, seenUrls, findings) {
    seenUrls.add(urlStr);
    let domain = '';
    let isIpHost = false;
    let isMismatched = false;
    let isPunycodeOrLookalike = false;
    let riskLevel = 'SAFE';

    try {
      const parsedUrl = new URL(urlStr);
      domain = parsedUrl.hostname;

      // Check IP address as hostname (e.g. http://192.168.1.1 or http://45.33.32.156)
      const ipV4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
      if (ipV4Regex.test(domain) || domain.startsWith('[') || domain.includes(':')) {
        isIpHost = true;
        riskLevel = 'HIGH';
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'HIGH',
          rule: 'URL_IP_HOST',
          evidence: `URL targets raw IP address: ${urlStr}`,
          explanation: 'Legitimate services use registered domain names. Direct IP-based URLs are commonly used by attackers to bypass domain reputation blocklists.',
          source: 'URL_ANALYSIS',
          recommendedAction: 'Do not visit IP-hosted URLs.',
          confidenceMethod: 'RFC_3986_HOST_INSPECTION'
        });
      }

      // Check Mismatched anchor text vs href
      if (anchorText && (anchorText.startsWith('http://') || anchorText.startsWith('https://') || anchorText.includes('.com') || anchorText.includes('.org'))) {
        try {
          const displayDomain = new URL(anchorText.startsWith('http') ? anchorText : `https://${anchorText}`).hostname;
          if (displayDomain && domain && displayDomain.toLowerCase() !== domain.toLowerCase()) {
            isMismatched = true;
            riskLevel = 'CRITICAL';
            findings.push({
              findingId: `fnd-${crypto.randomUUID()}`,
              messageId,
              timestamp: new Date().toISOString(),
              severity: 'CRITICAL',
              rule: 'URL_TEXT_HREF_MISMATCH',
              evidence: `Displayed link: "${anchorText}" leads to hidden destination: "${urlStr}"`,
              explanation: `Deceptive hyperlink destination mismatch. The text suggests you are visiting '${displayDomain}', but clicking directs to '${domain}'.`,
              source: 'URL_ANALYSIS',
              recommendedAction: 'Do not click the link. Phishing credential harvesting tactic.',
              confidenceMethod: 'DOM_ANCHOR_HREF_COMPARISON'
            });
          }
        } catch (_) {}
      }

      // Check Punycode / Lookalike on URL domain
      const lookalike = checkHomoglyphsAndLookalikes(domain);
      if (lookalike) {
        isPunycodeOrLookalike = true;
        riskLevel = 'HIGH';
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'HIGH',
          rule: 'URL_PUNYCODE_LOOKALIKE',
          evidence: `URL domain: ${domain} (${lookalike.type})`,
          explanation: lookalike.details,
          source: 'URL_ANALYSIS',
          recommendedAction: 'Block URL at perimeter gateway.',
          confidenceMethod: 'HOMOGLYPH_UNICODE_ANALYSIS'
        });
      }

      // Check URL obfuscation (e.g. userinfo trick http://google.com@evil.com)
      if (parsedUrl.username || parsedUrl.password) {
        riskLevel = 'HIGH';
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'HIGH',
          rule: 'URL_USERINFO_OBFUSCATION',
          evidence: `Obfuscated URL structure: ${urlStr}`,
          explanation: 'The URL uses the userinfo syntax to disguise the real destination host behind a fake brand name.',
          source: 'URL_ANALYSIS',
          recommendedAction: 'Avoid interacting with userinfo-obfuscated URLs.',
          confidenceMethod: 'URL_SYNTAX_PARSER'
        });
      }

    } catch (err) {
      domain = 'invalid-url';
      riskLevel = 'SUSPICIOUS';
    }

    urls.push({
      url: urlStr,
      domain,
      anchorText: anchorText || null,
      isIpHost,
      isMismatched,
      isPunycodeOrLookalike,
      riskLevel
    });
  }

  /**
   * Attachment inspection: file size, streaming SHA-256, magic byte signatures, extension mismatch
   */
  static analyzeAttachments(rawAttachments, messageId) {
    const findings = [];
    const attachments = [];

    for (const att of (Array.isArray(rawAttachments) ? rawAttachments : [])) {
      if (!att) continue;
      const filename = att.filename || att.name || 'unknown_attachment';
      const sizeBytes = att.size || (att.content ? att.content.length : 0);
      const mimeType = att.contentType || 'application/octet-stream';
      let riskLevel = 'SAFE';

      // 1. File Size Verification
      if (sizeBytes > MAX_ATTACHMENT_BYTES) {
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'MEDIUM',
          rule: 'ATTACHMENT_SIZE_EXCEEDED',
          evidence: `File '${filename}' size: ${Math.round(sizeBytes / 1024 / 1024)}MB (limit: 25MB)`,
          explanation: 'File exceeds maximum safe inspection size limit.',
          source: 'ATTACHMENT_ANALYSIS',
          recommendedAction: 'Quarantine attachment for offline sandbox analysis.',
          confidenceMethod: 'BYTE_LENGTH_CHECK'
        });
      }

      // 2. Genuine SHA-256 and MD5 Calculation
      let sha256 = 'UNAVAILABLE';
      let md5 = 'UNAVAILABLE';
      let buffer = null;

      if (att.content) {
        buffer = Buffer.isBuffer(att.content) ? att.content : Buffer.from(att.content);
        sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
        md5 = crypto.createHash('md5').update(buffer).digest('hex');
      }

      // 3. Extract Extension
      const extMatch = filename.toLowerCase().match(/\.([a-z0-9]+)$/);
      const ext = extMatch ? extMatch[1] : '';

      // Check Double Extensions (e.g. invoice.pdf.exe)
      const doubleExtMatch = filename.toLowerCase().match(/\.([a-z0-9]+)\.([a-z0-9]+)$/);
      if (doubleExtMatch) {
        const outerExt = doubleExtMatch[2];
        if (RISKY_EXTENSIONS.has(outerExt)) {
          riskLevel = 'CRITICAL';
          findings.push({
            findingId: `fnd-${crypto.randomUUID()}`,
            messageId,
            timestamp: new Date().toISOString(),
            severity: 'CRITICAL',
            rule: 'ATTACHMENT_DOUBLE_EXTENSION',
            evidence: `Attachment name: '${filename}'`,
            explanation: `The file uses a double extension masking an executable script or payload as a '${doubleExtMatch[1]}' document.`,
            source: 'ATTACHMENT_ANALYSIS',
            recommendedAction: 'Do not open or execute. Immediate quarantine required.',
            confidenceMethod: 'EXTENSION_REGEX_ANALYSIS'
          });
        }
      }

      // 4. Magic Bytes Inspection & Mismatch Detection
      const detectedSig = buffer ? detectMagicType(buffer) : null;

      if (detectedSig) {
        if (detectedSig.type === 'PE_EXECUTABLE' && ext !== 'exe' && ext !== 'dll') {
          riskLevel = 'CRITICAL';
          findings.push({
            findingId: `fnd-${crypto.randomUUID()}`,
            messageId,
            timestamp: new Date().toISOString(),
            severity: 'CRITICAL',
            rule: 'ATTACHMENT_MAGIC_MISMATCH',
            evidence: `File '${filename}' has extension .${ext} but binary starts with PE executable magic 'MZ' (0x4D 0x5A)`,
            explanation: 'Severe disguise detected. A Windows executable binary is disguised under a benign file extension.',
            source: 'ATTACHMENT_ANALYSIS',
            recommendedAction: 'Block file immediately. Malicious trojan delivery indicator.',
            confidenceMethod: 'MAGIC_BYTE_SIGNATURE_VERIFICATION'
          });
        }
      }

      // 5. High-Risk Extension Flags
      if (RISKY_EXTENSIONS.has(ext)) {
        if (riskLevel !== 'CRITICAL') riskLevel = 'HIGH';
        findings.push({
          findingId: `fnd-${crypto.randomUUID()}`,
          messageId,
          timestamp: new Date().toISOString(),
          severity: 'HIGH',
          rule: 'ATTACHMENT_HIGH_RISK_EXT',
          evidence: `Executable/script attachment: '${filename}' (.${ext})`,
          explanation: `High-risk executable format (.${ext}) capable of executing arbitrary code on the host operating system.`,
          source: 'ATTACHMENT_ANALYSIS',
          recommendedAction: 'Strip or quarantine attachment.',
          confidenceMethod: 'FILE_EXTENSION_POLICY'
        });
      }

      attachments.push({
        filename,
        sizeBytes,
        mimeType,
        sha256,
        md5,
        magicType: detectedSig ? detectedSig.type : 'UNKNOWN_OR_TEXT',
        riskLevel
      });
    }

    return { attachments, findings };
  }

  /**
   * Content and Business Email Compromise (BEC) Heuristics
   */
  static analyzeContentHeuristics(subject, bodyText, senderAddress, messageId) {
    const findings = [];
    const text = `${subject} ${bodyText}`.toLowerCase();

    // 1. Urgent Credential Harvesting
    const urgencyKeywords = ['account suspended', 'immediate action required', 'verify your identity', 'password expires', 'unauthorized login detected', 'billing error update'];
    const credentialKeywords = ['click here to verify', 'reset your password', 'login to update', 'confirm credentials', 're-activate your account'];

    const hasUrgency = urgencyKeywords.some(kw => text.includes(kw));
    const hasCredentialRequest = credentialKeywords.some(kw => text.includes(kw));

    if (hasUrgency && hasCredentialRequest) {
      findings.push({
        findingId: `fnd-${crypto.randomUUID()}`,
        messageId,
        timestamp: new Date().toISOString(),
        severity: 'HIGH',
        rule: 'CREDENTIAL_HARVESTING_URGENCY',
        evidence: `Urgent call to action combined with credential verification keywords in message body.`,
        explanation: 'Message pairs manufactured urgency (e.g. account suspension threats) with credential verification links, typical of spear-phishing.',
        source: 'CONTENT_HEURISTICS',
        recommendedAction: 'Navigate to service directly via trusted bookmarks; do not use provided links.',
        confidenceMethod: 'NATURAL_LANGUAGE_KEYWORD_ALIGNMENT'
      });
    }

    // 2. Business Email Compromise (BEC) Financial/Gift Card/Wire Transfer
    const becWireKeywords = ['wire transfer', 'swift transfer', 'urgent payment', 'change bank account', 'new banking details', 'send wire today'];
    const becGiftCardKeywords = ['buy gift cards', 'apple gift card', 'steam gift card', 'ebay gift card', 'scratch off the codes'];

    if (becWireKeywords.some(kw => text.includes(kw))) {
      findings.push({
        findingId: `fnd-${crypto.randomUUID()}`,
        messageId,
        timestamp: new Date().toISOString(),
        severity: 'HIGH',
        rule: 'BEC_WIRE_TRANSFER_REQUEST',
        evidence: 'Keywords indicating urgent wire transfer or bank account change detected.',
        explanation: 'Suspicious financial redirection request characteristic of Business Email Compromise (BEC) executive fraud.',
        source: 'CONTENT_HEURISTICS',
        recommendedAction: 'Verify wire/payment changes through a verbal telephone confirmation with established contacts.',
        confidenceMethod: 'FINANCIAL_TRANSACTION_HEURISTICS'
      });
    }

    if (becGiftCardKeywords.some(kw => text.includes(kw))) {
      findings.push({
        findingId: `fnd-${crypto.randomUUID()}`,
        messageId,
        timestamp: new Date().toISOString(),
        severity: 'HIGH',
        rule: 'BEC_GIFT_CARD_FRAUD',
        evidence: 'Urgent gift card purchase request detected.',
        explanation: 'Executive impersonation scam soliciting untraceable gift card codes.',
        source: 'CONTENT_HEURISTICS',
        recommendedAction: 'Flag as fraudulent request. Do not purchase gift cards.',
        confidenceMethod: 'FINANCIAL_TRANSACTION_HEURISTICS'
      });
    }

    return { findings };
  }

  static buildOverallExplanation(riskLevel, findings) {
    if (riskLevel === 'CLEAN') {
      return 'All structural, header authentication, URL, and attachment integrity checks completed cleanly without detected threat indicators.';
    }
    if (riskLevel === 'UNKNOWN') {
      return 'Insufficient or unverified header and authentication evidence. Message lacks verifiable SPF/DKIM data.';
    }
    const criticalCount = findings.filter(f => f.severity === 'CRITICAL').length;
    const highCount = findings.filter(f => f.severity === 'HIGH').length;
    const mediumCount = findings.filter(f => f.severity === 'MEDIUM').length;

    return `Detected ${findings.length} security indicators (${criticalCount} Critical, ${highCount} High, ${mediumCount} Medium) requiring analyst investigation.`;
  }
}

module.exports = { EmailThreatEngine };
