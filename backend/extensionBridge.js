const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
let app;
try {
  app = require('electron').app;
} catch (_) {}
const { EmailThreatEngine } = require('./emailThreatEngine');
const { EmailStorage } = require('./emailStorage');
const { resourceGovernor } = require('./resourceGovernor');

function isAllowedExtensionOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  return (
    /^chrome-extension:\/\/[a-p]{32}$/.test(origin) ||
    /^(chrome|edge)-extension:\/\/[a-z0-9_-]{8,64}$/i.test(origin)
  );
}

function constantTimeTokenMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function formatExtensionAnalysis(saved, rawPayload) {
  const findings = Array.isArray(saved?.findings) ? saved.findings : [];
  const riskLevel = saved?.riskLevel || 'UNKNOWN';
  const verdict = saved?.verdict || (
    riskLevel === 'HIGH_RISK' ? 'HIGH_RISK'
      : riskLevel === 'SUSPICIOUS' ? 'SUSPICIOUS'
      : riskLevel === 'CLEAN' ? 'NO_INDICATORS'
      : (findings.length === 0 ? 'NO_INDICATORS' : 'ANALYSIS_INCOMPLETE')
  );
  const evidence = Array.isArray(saved?.evidence)
    ? saved.evidence
    : findings.map(f => f.evidence || f.explanation).filter(Boolean);
  const score = typeof saved?.score === 'number' ? saved.score : Number(saved?.riskScore || 0);
  const disclaimer = saved?.disclaimer || saved?.explanation || 'Inspection completed by CyberShield Desktop Core.';

  return {
    ...saved,
    subject: saved?.subject || rawPayload?.subject || '(No Subject)',
    fromName: saved?.fromName || saved?.senderName || rawPayload?.fromName || '',
    fromAddress: saved?.fromAddress || saved?.sender || rawPayload?.fromAddress || '',
    verdict,
    riskLevel,
    score,
    evidence,
    disclaimer
  };
}

class ExtensionBridge {
  constructor(portOrOptions = 18492) {
    const opts = typeof portOrOptions === 'object' && portOrOptions !== null
      ? portOrOptions
      : { port: portOrOptions };
    this.port = opts.port !== undefined ? opts.port : 18492;
    this.boundPort = null;
    this.server = null;
    this.authToken = '';
    this.tokenFilePath = opts.tokenFilePath || '';
    this.persistence = opts.persistence || null;
    this.rejectedRebindCount = 0;
    this.initToken();
  }

  initToken() {
    try {
      if (!this.tokenFilePath) {
        let userData = '';
        if (app && typeof app.getPath === 'function') {
          userData = app.getPath('userData');
        } else {
          userData = path.join(process.env.APPDATA || process.cwd(), 'cybershield');
        }
        if (!fs.existsSync(userData)) {
          fs.mkdirSync(userData, { recursive: true });
        }
        this.tokenFilePath = path.join(userData, 'extension_auth.json');
      }

      // Generate or load existing runtime secret (never use static fallback)
      if (fs.existsSync(this.tokenFilePath)) {
        const raw = fs.readFileSync(this.tokenFilePath, 'utf8');
        const data = JSON.parse(raw);
        this.authToken = (typeof data.token === 'string' && data.token.length >= 24)
          ? data.token
          : crypto.randomBytes(24).toString('hex');
      } else {
        this.authToken = crypto.randomBytes(24).toString('hex');
      }
      fs.writeFileSync(this.tokenFilePath, JSON.stringify({ token: this.authToken, port: this.port }), 'utf8');
    } catch (_) {
      this.authToken = crypto.randomBytes(24).toString('hex');
    }
  }

  start() {
    if (this.server) return;

    this.server = http.createServer((req, res) => {
      // 1. Loopback socket enforcement
      const clientIp = req.socket?.remoteAddress;
      if (clientIp !== '127.0.0.1' && clientIp !== '::1' && clientIp !== '::ffff:127.0.0.1') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Loopback access only' }));
        return;
      }

      // 2. Strict Host header defense against DNS rebinding (exact 127.0.0.1:<boundPort> match)
      const activePort = this.boundPort || (this.server && this.server.address()?.port) || this.port;
      const expectedHost = `127.0.0.1:${activePort}`;
      const rawHost = req.headers.host;
      if (typeof rawHost !== 'string' || rawHost !== expectedHost) {
        this.rejectedRebindCount += 1;
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden host header' }));
        return;
      }

      const url = new URL(req.url, `http://${expectedHost}`);
      const origin = req.headers.origin;

      // 3. Minimal unauthenticated readiness probe (/health): exact Host required; reject non-extension Origin if supplied
      if (req.method === 'GET' && url.pathname === '/health') {
        if (origin !== undefined) {
          if (!isAllowedExtensionOrigin(origin)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Forbidden: Untrusted origin' }));
            return;
          }
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, status: 'online' }));
        return;
      }

      // 4. Strict extension Origin allowlist for ALL protected routes and CORS preflight (reject missing/web/null Origin)
      if (!origin || !isAllowedExtensionOrigin(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden: Valid extension Origin header required' }));
        return;
      }

      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CyberShield-Auth, Authorization');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      // 5. Constant-time Auth Token enforcement on ALL protected endpoints (/api/extension/*)
      const authHeader = req.headers['authorization'];
      const bearerToken = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
      const reqToken = String(req.headers['x-cybershield-auth'] || bearerToken || '').trim();

      if (!constantTimeTokenMatch(reqToken, this.authToken)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Invalid extension authorization token' }));
        return;
      }

      // Authenticated status check
      if (req.method === 'GET' && url.pathname === '/api/extension/status') {
        const govStatus = resourceGovernor.getStatus();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          status: 'ONLINE',
          version: '1.1.0',
          appName: 'CyberShield Endpoint Defense',
          governorMode: govStatus.mode,
          isThrottled: govStatus.isThrottled,
          systemLoadWarning: govStatus.systemLoadWarning
        }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/extension/analyze-email') {
        let body = '';
        let aborted = false;
        req.on('data', chunk => {
          body += chunk;
          if (body.length > 25 * 1024 * 1024) { // 25 MB max limit
            aborted = true;
            req.destroy();
          }
        });

        req.on('end', async () => {
          if (aborted) return;
          try {
            const payload = JSON.parse(body);
            // Analyze through CyberShield EmailThreatEngine (supports raw EML & structured webmail payloads)
            const blockedSenders =
              this.persistence && typeof this.persistence.isReady === 'function' && this.persistence.isReady()
                ? await this.persistence.listBlockedSenders({ activeOnly: true })
                : undefined;
            const analysis = await EmailThreatEngine.analyzeEmail(payload, { blockedSenders });
            // Persist to user's local database
            const saved = await EmailStorage.saveAnalysis(analysis);
            const formatted = formatExtensionAnalysis(saved, payload);

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, analysis: formatted }));
          } catch (err) {
            console.error('[ExtensionBridge] analyze-email error:', err);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: err.message || 'Internal analysis error' }));
          }
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/extension/hash-attachment') {
        let body = '';
        req.on('data', chunk => {
          body += chunk;
        });

        req.on('end', async () => {
          try {
            const data = JSON.parse(body);
            const base64Content = data.contentBase64 || '';
            const filename = data.filename || 'attachment';
            const buf = Buffer.from(base64Content, 'base64');
            
            const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
            const md5 = crypto.createHash('md5').update(buf).digest('hex');
            
            // Magic byte verification
            const isMz = buf.length >= 2 && buf[0] === 0x4D && buf[1] === 0x5A;
            const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04;
            const isPdf = buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46;

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              filename,
              sizeBytes: buf.length,
              sha256,
              md5,
              magicType: isMz ? 'PE_EXECUTABLE' : (isZip ? 'ZIP_ARCHIVE' : (isPdf ? 'PDF_DOCUMENT' : 'UNKNOWN_OR_TEXT')),
              isDangerousExecutable: isMz
            }));
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          }
        });
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Endpoint not found' }));
    });

    this.server.on('error', (err) => {
      console.warn('[ExtensionBridge] Server warning:', err.message);
    });

    this.server.listen(this.port, '127.0.0.1', () => {
      const addr = this.server.address();
      this.boundPort = addr && typeof addr.port === 'number' ? addr.port : this.port;
      console.log(`[ExtensionBridge] CyberShield Local Extension Bridge listening on http://127.0.0.1:${this.boundPort}`);
    });
  }

  stop() {
    if (this.server) {
      this.server.close();
      this.server = null;
      this.boundPort = null;
    }
  }

  getToken() {
    return this.authToken;
  }
}

const extensionBridge = new ExtensionBridge();

module.exports = {
  ExtensionBridge,
  extensionBridge,
  isAllowedExtensionOrigin,
  constantTimeTokenMatch,
};
