/**
 * CyberShield Webmail Defense - Standalone Client-Side Heuristics Engine
 * Performs local inspection of webmail DOM data with zero server dependencies.
 */

const CyberShieldHeuristics = {
  DANGEROUS_EXTENSIONS: [
    '.exe', '.scr', '.vbs', '.bat', '.cmd', '.pif', '.hta', '.cpl',
    '.jar', '.js', '.jse', '.wsf', '.wsh', '.ps1', '.iso', '.img', '.vhd'
  ],

  MACRO_EXTENSIONS: [
    '.docm', '.xlsm', '.pptm', '.dotm', '.xltm', '.xlam'
  ],

  HIGH_RISK_KEYWORDS: [
    /wire\s*transfer/i,
    /urgent\s*payment/i,
    /gift\s*card/i,
    /payroll\s*update/i,
    /direct\s*deposit/i,
    /account\s*suspended/i,
    /password\s*expired/i,
    /security\s*breach/i,
    /immediate\s*action\s*required/i,
    /verify\s*your\s*identity/i,
    /crypto\s*wallet/i,
    /invoice\s*overdue/i
  ],

  BRAND_DOMAINS: {
    'paypal': 'paypal.com',
    'microsoft': 'microsoft.com',
    'office365': 'office.com',
    'google': 'google.com',
    'apple': 'apple.com',
    'amazon': 'amazon.com',
    'netflix': 'netflix.com',
    'chase': 'chase.com',
    'wellsfargo': 'wellsfargo.com',
    'bankofamerica': 'bankofamerica.com'
  },

  /**
   * Analyze email metadata and content
   * @param {Object} emailData
   * @returns {Object} Analysis result
   */
  analyze(emailData) {
    if (!emailData || (!emailData.from && !emailData.subject && !emailData.body)) {
      return {
        verdict: 'ANALYSIS_INCOMPLETE',
        severity: 'LOW',
        score: 0,
        indicators: [],
        evidence: ['Message content could not be completely parsed from webmail interface.'],
        disclaimer: 'Analysis incomplete: Wait for message to finish loading.'
      };
    }

    const indicators = [];
    const evidence = [];
    let score = 0;

    const fromAddress = (emailData.fromAddress || '').toLowerCase().trim();
    const fromName = (emailData.fromName || '').trim();
    const replyTo = (emailData.replyTo || '').toLowerCase().trim();
    const subject = (emailData.subject || '').trim();
    const bodyText = (emailData.body || '').trim();
    const links = Array.isArray(emailData.links) ? emailData.links : [];
    const attachments = Array.isArray(emailData.attachments) ? emailData.attachments : [];
    const authHeaders = emailData.authStatus || {};

    // 1. Sender Spoofing & Display Name Impersonation
    if (fromName && fromAddress) {
      const fromDomain = fromAddress.includes('@') ? fromAddress.split('@')[1] : '';
      
      // Check if display name impersonates a major brand while sent from unrelated domain
      for (const [brand, legitDomain] of Object.entries(this.BRAND_DOMAINS)) {
        if (fromName.toLowerCase().includes(brand) && !fromDomain.endsWith(legitDomain)) {
          score += 35;
          indicators.push('DISPLAY_NAME_BRAND_SPOOF');
          evidence.push(`Display name claims to be "${fromName}", but sender email domain is "${fromDomain}" (expected "${legitDomain}").`);
        }
      }

      // Check Punycode / Homoglyph lookalike domains
      if (fromDomain.startsWith('xn--') || /[\u0400-\u04FF]/.test(fromDomain)) {
        score += 45;
        indicators.push('PUNYCODE_HOMOGLYPH_DOMAIN');
        evidence.push(`Sender domain "${fromDomain}" uses punycode or internationalized homoglyphs to imitate legitimate names.`);
      }
    }

    // 2. Reply-To Mismatch
    if (replyTo && fromAddress && replyTo !== fromAddress) {
      const replyDomain = replyTo.includes('@') ? replyTo.split('@')[1] : '';
      const fromDomain = fromAddress.includes('@') ? fromAddress.split('@')[1] : '';
      if (replyDomain && fromDomain && replyDomain !== fromDomain) {
        score += 25;
        indicators.push('REPLY_TO_DOMAIN_MISMATCH');
        evidence.push(`Reply-To address ("${replyTo}") directs to a different domain than sender ("${fromAddress}").`);
      }
    }

    // 3. Hyperlink Mismatch (Phishing URL obfuscation)
    for (const link of links) {
      const visibleText = (link.text || '').trim();
      const href = (link.href || '').trim();

      if (!href) continue;

      // Check if visible text looks like a URL but points somewhere else
      const textUrlMatch = visibleText.match(/^https?:\/\/([^\/\s]+)/i);
      if (textUrlMatch) {
        const textDomain = textUrlMatch[1].toLowerCase();
        try {
          const parsedHref = new URL(href);
          const hrefDomain = parsedHref.hostname.toLowerCase();
          
          if (textDomain !== hrefDomain && !hrefDomain.endsWith('.' + textDomain)) {
            score += 40;
            indicators.push('MISLEADING_LINK_DESTINATION');
            evidence.push(`Visible link text displays "${textDomain}", but actual destination points to "${hrefDomain}".`);
          }
        } catch (_) {}
      }

      // IP address in URL hostname
      try {
        const parsed = new URL(href);
        if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(parsed.hostname)) {
          score += 30;
          indicators.push('RAW_IP_LINK');
          evidence.push(`Link destination uses a raw IP address ("${parsed.hostname}") instead of a domain name.`);
        }
      } catch (_) {}
    }

    // 4. Dangerous Attachments
    for (const att of attachments) {
      const filename = (att.name || '').toLowerCase();
      
      // Double extension check (e.g. invoice.pdf.exe)
      if (/\.[a-z0-9]{2,4}\.(exe|scr|vbs|bat|cmd|pif|hta)$/i.test(filename)) {
        score += 50;
        indicators.push('DOUBLE_EXTENSION_ATTACHMENT');
        evidence.push(`Attachment "${att.name}" uses a deceptive double extension to conceal an executable binary.`);
      }

      // Direct executable extension
      for (const ext of this.DANGEROUS_EXTENSIONS) {
        if (filename.endsWith(ext)) {
          score += 45;
          indicators.push('EXECUTABLE_ATTACHMENT');
          evidence.push(`Attachment "${att.name}" has dangerous file extension "${ext}".`);
          break;
        }
      }

      // Macro documents
      for (const ext of this.MACRO_EXTENSIONS) {
        if (filename.endsWith(ext)) {
          score += 25;
          indicators.push('MACRO_DOCUMENT_ATTACHMENT');
          evidence.push(`Attachment "${att.name}" contains Microsoft Office VBA macros capable of running code.`);
          break;
        }
      }
    }

    // 5. High-Risk Subject & Body BEC Keywords
    const fullContent = `${subject} ${bodyText}`;
    for (const pattern of this.HIGH_RISK_KEYWORDS) {
      if (pattern.test(fullContent)) {
        score += 15;
        indicators.push('URGENT_BEC_PATTERN');
        evidence.push(`Detected urgent financial/security keyword pattern matching: ${pattern.toString()}`);
        break;
      }
    }

    // 6. Trusted Authentication Failures (SPF / DKIM / DMARC)
    if (authHeaders.spf === 'fail' || authHeaders.spf === 'softfail') {
      score += 20;
      indicators.push('SPF_VALIDATION_FAILURE');
      evidence.push('Sender SPF authentication failed; sending server not authorized by domain policy.');
    }
    if (authHeaders.dkim === 'fail') {
      score += 20;
      indicators.push('DKIM_VALIDATION_FAILURE');
      evidence.push('Cryptographic DKIM signature failed validation or was modified in transit.');
    }
    if (authHeaders.dmarc === 'fail') {
      score += 25;
      indicators.push('DMARC_POLICY_REJECT');
      evidence.push('DMARC alignment check failed for sender domain.');
    }

    // Classification Decision
    let verdict = 'NO_INDICATORS';
    let severity = 'LOW';

    if (score >= 40 || indicators.includes('DOUBLE_EXTENSION_ATTACHMENT') || indicators.includes('PUNYCODE_HOMOGLYPH_DOMAIN')) {
      verdict = 'HIGH_RISK';
      severity = 'CRITICAL';
    } else if (score >= 20 || indicators.length > 0) {
      verdict = 'SUSPICIOUS';
      severity = 'MEDIUM';
    }

    const disclaimer = verdict === 'NO_INDICATORS'
      ? 'No indicators detected by available heuristic checks. Note: Heuristic scanning does not guarantee an email is completely virus-free.'
      : 'Review flagged evidence carefully before clicking links or executing attachments.';

    return {
      verdict,
      severity,
      score,
      indicators: [...new Set(indicators)],
      evidence: evidence.length > 0 ? evidence : ['All sender headers, URLs, and attachment characteristics are within normal parameters.'],
      disclaimer,
      timestamp: new Date().toISOString()
    };
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CyberShieldHeuristics };
}
