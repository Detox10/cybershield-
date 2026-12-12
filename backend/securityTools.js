const crypto = require('crypto');
const https = require('https');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { getNetworkConnections } = require('./telemetry');

const execFileAsync = promisify(execFile);

const RISKY_PORT_CATALOG = {
  21: { service: 'FTP', severity: 'HIGH', risk: 'Cleartext file transfer protocol exposed' },
  23: { service: 'Telnet', severity: 'CRITICAL', risk: 'Unencrypted remote terminal protocol' },
  135: { service: 'RPC Endpoint Mapper', severity: 'MEDIUM', risk: 'Windows RPC listener' },
  139: { service: 'NetBIOS Session', severity: 'HIGH', risk: 'Legacy NetBIOS SMB surface' },
  445: { service: 'SMB', severity: 'HIGH', risk: 'File sharing service often targeted laterally' },
  3389: { service: 'RDP', severity: 'HIGH', risk: 'Remote Desktop Protocol listener' },
  5900: { service: 'VNC', severity: 'HIGH', risk: 'VNC remote display listener' },
  27017: { service: 'MongoDB', severity: 'HIGH', risk: 'Database port listening' },
};

async function auditNetworkSecurity() {
  let wifi = { connected: false, ssid: null, cipher: null, authentication: null, signal: null };
  let dnsServers = [];
  let warnings = [];

  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('netsh', ['wlan', 'show', 'interfaces'], { timeout: 3500 });
      const lines = stdout.split(/\r?\n/);
      const getField = (prefix) => {
        const line = lines.find((l) => l.trim().toLowerCase().startsWith(prefix.toLowerCase()));
        if (!line) return null;
        const idx = line.indexOf(':');
        return idx >= 0 ? line.slice(idx + 1).trim() : null;
      };
      const state = getField('State');
      const ssid = getField('SSID');
      const auth = getField('Authentication');
      const cipher = getField('Cipher');
      const signal = getField('Signal');
      wifi = {
        connected: Boolean(state && state.toLowerCase() === 'connected'),
        ssid,
        authentication: auth,
        cipher,
        signal,
      };
      if (wifi.connected && auth && /open|wep/i.test(auth)) {
        warnings.push(`Weak Wi-Fi authentication (${auth}) detected on ${ssid || 'active WLAN'}.`);
      }
    } catch (_) {}

    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses.Count -gt 0 } | Select-Object InterfaceAlias,ServerAddresses | ConvertTo-Json -Compress',
        ],
        { timeout: 4000 }
      );
      if (stdout && stdout.trim()) {
        const parsed = JSON.parse(stdout);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        dnsServers = list.map((item) => ({
          interface: item.InterfaceAlias || 'Adapter',
          servers: Array.isArray(item.ServerAddresses) ? item.ServerAddresses : [],
        }));
      }
    } catch (_) {}
  }

  const sockets = await getNetworkConnections().catch(() => []);
  const listeningPorts = sockets.filter((s) => String(s.state || '').toUpperCase().includes('LISTEN'));
  const exposedPorts = [];
  const seen = new Set();

  for (const sock of listeningPorts) {
    const portNum = Number(sock.localPort);
    const key = `${sock.protocol}-${portNum}-${sock.localAddress}`;
    if (seen.has(key) || !Number.isFinite(portNum)) continue;
    seen.add(key);

    const isWildcard =
      sock.localAddress === '0.0.0.0' || sock.localAddress === '::' || sock.localAddress === '*';
    const catalog = RISKY_PORT_CATALOG[portNum];
    if (catalog) {
      exposedPorts.push({
        port: portNum,
        protocol: sock.protocol || 'TCP',
        bindAddress: sock.localAddress,
        wildcardExposed: isWildcard,
        pid: sock.pid || 0,
        service: catalog.service,
        severity: isWildcard ? catalog.severity : 'LOW',
        risk: catalog.risk,
      });
      if (isWildcard && (catalog.severity === 'HIGH' || catalog.severity === 'CRITICAL')) {
        warnings.push(`${catalog.service} (:${portNum}) is bound on ${sock.localAddress}`);
      }
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    wifi,
    dnsServers,
    listeningSocketCount: listeningPorts.length,
    flaggedPorts: exposedPorts,
    warnings,
    overallPosture: warnings.length === 0 ? 'GOOD' : warnings.length <= 2 ? 'REVIEW' : 'ACTION_REQUIRED',
  };
}

function checkPasswordHibp(password, customFetchRangeFn = null) {
  if (typeof password !== 'string' || password.length === 0) {
    return Promise.resolve({ ok: false, error: 'Enter a password or passphrase to check.' });
  }
  const sha1Hex = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = sha1Hex.slice(0, 5);
  const suffix = sha1Hex.slice(5);

  const matchSuffix = (rangeBody) => {
    const lines = String(rangeBody || '').split(/\r?\n/);
    for (const line of lines) {
      const [candidateSuffix, countStr] = line.trim().split(':');
      if (candidateSuffix && candidateSuffix.toUpperCase() === suffix) {
        return {
          ok: true,
          pwned: true,
          count: Number(countStr) || 1,
          prefixSent: prefix,
          checkedAt: new Date().toISOString(),
        };
      }
    }
    return {
      ok: true,
      pwned: false,
      count: 0,
      prefixSent: prefix,
      checkedAt: new Date().toISOString(),
    };
  };

  if (typeof customFetchRangeFn === 'function') {
    return Promise.resolve(customFetchRangeFn(prefix)).then(matchSuffix);
  }

  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: 'api.pwnedpasswords.com',
        path: `/range/${prefix}`,
        method: 'GET',
        headers: {
          'Add-Padding': 'true',
          'User-Agent': 'CyberShield-Security-Center/2.0',
        },
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          if (body.length < 512 * 1024) body += chunk.toString('utf8');
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            resolve({ ok: false, error: `HIBP API unavailable (HTTP ${res.statusCode})` });
            return;
          }
          resolve(matchSuffix(body));
        });
      }
    );
    req.setTimeout(8000, () => {
      req.destroy(new Error('HIBP range lookup timed out'));
    });
    req.on('error', (err) => {
      resolve({
        ok: false,
        offline: true,
        prefixSent: prefix,
        error: `Cannot reach HIBP range API (${String(err.message || err)}). Zero password bytes left this device.`,
      });
    });
    req.end();
  });
}

function buildDeterministicExplanation(alert = {}) {
  const title = String(alert.title || 'Security Event');
  const category = String(alert.category || alert.type || 'Telemetry');
  const severity = String(alert.severity || 'MEDIUM').toUpperCase();
  const detail = String(alert.description || alert.summary || 'Observed endpoint security event.');

  let likelyCause = 'Unexpected configuration drift or flagged local artifact activity.';
  const steps = [];

  if (category.toLowerCase().includes('email') || title.toLowerCase().includes('phish')) {
    likelyCause = 'Inbound email triggered sender authentication (SPF/DKIM/DMARC), spoofed brand, or suspicious URL heuristics.';
    steps.push('Do not open attachments or follow embedded links from the sender.');
    steps.push('Verify sender domain spelling manually before replying.');
    steps.push('Use "Block Sender (Policy Logged)" or quarantine the message.');
  } else if (category.toLowerCase().includes('scan') || title.toLowerCase().includes('pe') || title.toLowerCase().includes('file')) {
    likelyCause = 'Executable or script matched suspicious entropy, unsigned binary, or YARA-style indicator heuristics.';
    steps.push('Inspect the Authenticode publisher and PE section permissions (look for W+X sections).');
    steps.push('Quarantine the artifact into the CyberShield Quarantine Vault before running it.');
    steps.push('Optionally verify the SHA-256 digest with VirusTotal in File Scanner.');
  } else if (category.toLowerCase().includes('incident') || severity === 'CRITICAL' || severity === 'HIGH') {
    likelyCause = 'High-priority endpoint security posture failure or correlated telemetry anomaly.';
    steps.push('Verify Windows Defender Real-Time Protection and Firewall profiles in Diagnostics.');
    steps.push('Inspect listening sockets and top memory processes for unfamiliar executables.');
    steps.push('Document containment actions in Incident Response.');
  } else {
    steps.push('Review the structured evidence fields in the Alert Drawer.');
    steps.push('Run a fresh Diagnostics posture check to confirm host baseline stability.');
  }

  return {
    ok: true,
    mode: 'LOCAL_HEURISTIC',
    title,
    severity,
    summary: `${title} (${severity}) was flagged under ${category}. ${detail}`,
    likelyCause,
    impact:
      severity === 'CRITICAL' || severity === 'HIGH'
        ? 'Potential exposure of host credentials, defense evasion, or unauthorized code execution if unaddressed.'
        : 'Low-to-moderate hardening opportunity or informational operational signal.',
    nextSteps: steps,
    generatedAt: new Date().toISOString(),
  };
}

async function explainAlertWithAi({ alert, apiKey = null, provider = 'gemini' }) {
  const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!cleanKey) {
    return buildDeterministicExplanation(alert);
  }

  const promptText = `You are a concise cybersecurity analyst helping a desktop user understand an alert.
Return STRICT JSON with keys: summary (1-2 sentences), likelyCause (1 sentence), impact (1 sentence), nextSteps (array of 3 short strings).
Alert:
Title: ${String(alert?.title || 'Event')}
Severity: ${String(alert?.severity || 'INFO')}
Category: ${String(alert?.category || 'General')}
Description: ${String(alert?.description || '')}`;

  if (provider === 'openai') {
    return await new Promise((resolve) => {
      const payload = JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: promptText }],
        max_tokens: 320,
      });
      const req = https.request(
        {
          hostname: 'api.openai.com',
          path: '/v1/chat/completions',
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanKey}`,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => {
            if (raw.length < 64 * 1024) raw += c.toString('utf8');
          });
          res.on('end', () => {
            try {
              const outer = JSON.parse(raw);
              const content = outer?.choices?.[0]?.message?.content;
              const inner = JSON.parse(content);
              resolve({
                ok: true,
                mode: 'CLOUD_AI (OpenAI)',
                title: String(alert?.title || 'Alert'),
                severity: String(alert?.severity || 'INFO'),
                summary: String(inner.summary || ''),
                likelyCause: String(inner.likelyCause || ''),
                impact: String(inner.impact || ''),
                nextSteps: Array.isArray(inner.nextSteps) ? inner.nextSteps.slice(0, 4).map(String) : [],
                generatedAt: new Date().toISOString(),
              });
            } catch (_) {
              resolve({
                ...buildDeterministicExplanation(alert),
                fallbackNote: `OpenAI call failed (HTTP ${res.statusCode}); using local analyzer.`,
              });
            }
          });
        }
      );
      req.setTimeout(10000, () => req.destroy(new Error('OpenAI timeout')));
      req.on('error', () => resolve(buildDeterministicExplanation(alert)));
      req.write(payload);
      req.end();
    });
  }

  // Gemini REST v1beta
  return await new Promise((resolve) => {
    const payload = JSON.stringify({
      contents: [{ parts: [{ text: promptText }] }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 320 },
    });
    const req = https.request(
      {
        hostname: 'generativelanguage.googleapis.com',
        path: `/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(cleanKey)}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => {
          if (raw.length < 64 * 1024) raw += c.toString('utf8');
        });
        res.on('end', () => {
          try {
            const outer = JSON.parse(raw);
            const text = outer?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const inner = JSON.parse(text);
            resolve({
              ok: true,
              mode: 'CLOUD_AI (Gemini)',
              title: String(alert?.title || 'Alert'),
              severity: String(alert?.severity || 'INFO'),
              summary: String(inner.summary || ''),
              likelyCause: String(inner.likelyCause || ''),
              impact: String(inner.impact || ''),
              nextSteps: Array.isArray(inner.nextSteps) ? inner.nextSteps.slice(0, 4).map(String) : [],
              generatedAt: new Date().toISOString(),
            });
          } catch (_) {
            resolve({
              ...buildDeterministicExplanation(alert),
              fallbackNote: `Gemini API unavailable (HTTP ${res.statusCode}); using local analyzer.`,
            });
          }
        });
      }
    );
    req.setTimeout(10000, () => req.destroy(new Error('Gemini timeout')));
    req.on('error', () => resolve(buildDeterministicExplanation(alert)));
    req.write(payload);
    req.end();
  });
}

module.exports = {
  auditNetworkSecurity,
  checkPasswordHibp,
  explainAlertWithAi,
  buildDeterministicExplanation,
};
