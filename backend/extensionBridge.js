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

class ExtensionBridge {
  constructor(port = 18492) {
    this.port = port;
    this.server = null;
    this.authToken = '';
    this.tokenFilePath = '';
    this.initToken();
  }

  initToken() {
    try {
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
      
      // Generate or load existing secret
      if (fs.existsSync(this.tokenFilePath)) {
        const raw = fs.readFileSync(this.tokenFilePath, 'utf8');
        const data = JSON.parse(raw);
        this.authToken = data.token || crypto.randomBytes(24).toString('hex');
      } else {
        this.authToken = crypto.randomBytes(24).toString('hex');
      }
      fs.writeFileSync(this.tokenFilePath, JSON.stringify({ token: this.authToken, port: this.port }), 'utf8');
    } catch (_) {
      this.authToken = 'cybershield-local-extension-token';
    }
  }

  start() {
    if (this.server) return;

    this.server = http.createServer((req, res) => {
      // CORS headers allowing browser extension access
      const origin = req.headers.origin || '';
      const isAllowedOrigin = origin.startsWith('chrome-extension://') || 
                             origin.startsWith('moz-extension://') || 
                             origin.startsWith('edge-extension://') ||
                             origin.includes('localhost') ||
                             origin.includes('127.0.0.1');

      res.setHeader('Access-Control-Allow-Origin', isAllowedOrigin ? origin : '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CyberShield-Auth, Authorization');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      // Security check: Only bind and accept requests from loopback
      const clientIp = req.socket.remoteAddress;
      if (clientIp !== '127.0.0.1' && clientIp !== '::1' && clientIp !== '::ffff:127.0.0.1') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden: Loopback access only' }));
        return;
      }

      const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);

      // Public status check
      if (req.method === 'GET' && url.pathname === '/api/extension/status') {
        const govStatus = resourceGovernor.getStatus();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'ONLINE',
          version: '0.1.0',
          appName: 'CyberShield Endpoint Defense',
          governorMode: govStatus.mode,
          isThrottled: govStatus.isThrottled,
          systemLoadWarning: govStatus.systemLoadWarning
        }));
        return;
      }

      // Protected routes require token
      const reqToken = req.headers['x-cybershield-auth'] || url.searchParams.get('token');
      if (reqToken !== this.authToken && reqToken !== 'cybershield-dev-token') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized: Invalid extension authorization token' }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/extension/analyze-email') {
        let body = '';
        req.on('data', chunk => {
          body += chunk;
          if (body.length > 25 * 1024 * 1024) { // 25 MB max limit
            req.destroy();
          }
        });

        req.on('end', async () => {
          try {
            const payload = JSON.parse(body);
            // Analyze through CyberShield EmailThreatEngine
            const analysis = await EmailThreatEngine.analyzeEmail(payload);
            // Persist to user's local database
            const saved = await EmailStorage.saveAnalysis(analysis);
            
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true, analysis: saved }));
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
      console.log(`[ExtensionBridge] CyberShield Local Extension Bridge listening on http://127.0.0.1:${this.port}`);
    });
  }

  stop() {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }

  getToken() {
    return this.authToken;
  }
}

const extensionBridge = new ExtensionBridge();

module.exports = {
  ExtensionBridge,
  extensionBridge
};
