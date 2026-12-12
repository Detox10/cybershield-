const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const { persistenceStore } = require('./persistenceStore');
const { securityStore } = require('./securityStore');

function isPrivateWebhookHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h)) return true;
  const m = h.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

/**
 * Pure Node.js SMTP client (supports implicit TLS on 465 and STARTTLS on 587/25).
 */
async function sendSmtpEmail({ host, port = 587, secure = true, user, pass, to, subject, text, timeoutMs = 10000 }) {
  if (!host || !to) {
    return { ok: false, error: 'SMTP host and recipient address are required.' };
  }

  const targetPort = Number(port) || 587;
  const useImplicitTls = targetPort === 465 || (secure && targetPort !== 587 && targetPort !== 25);

  return new Promise((resolve) => {
    let socket = null;
    let settled = false;
    let buffer = '';

    const finish = (res) => {
      if (settled) return;
      settled = true;
      try {
        if (socket && !socket.destroyed) socket.destroy();
      } catch (_) {}
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: `SMTP connection timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    const readResponse = () =>
      new Promise((res, rej) => {
        const tryParse = () => {
          const lines = buffer.split(/\r?\n/);
          for (let i = 0; i < lines.length - 1; i++) {
            const line = lines[i];
            if (/^\d{3} /.test(line)) {
              const code = Number(line.slice(0, 3));
              buffer = lines.slice(i + 1).join('\r\n');
              res({ code, raw: line });
              return true;
            }
          }
          return false;
        };

        if (tryParse()) return;

        const onData = (chunk) => {
          buffer += chunk.toString('utf8');
          if (tryParse()) {
            socket.off('data', onData);
            socket.off('error', onErr);
          }
        };
        const onErr = (err) => {
          socket.off('data', onData);
          rej(err);
        };
        socket.on('data', onData);
        socket.once('error', onErr);
      });

    const sendCmd = async (cmd, expectCodes) => {
      socket.write(`${cmd}\r\n`);
      const r = await readResponse();
      if (!expectCodes.includes(r.code)) {
        throw new Error(`SMTP error (${r.code}) on '${cmd.split(' ')[0]}': ${r.raw}`);
      }
      return r;
    };

    const runProtocol = async () => {
      try {
        const greeting = await readResponse();
        if (greeting.code !== 220) {
          throw new Error(`Unexpected SMTP greeting: ${greeting.raw}`);
        }
        await sendCmd('EHLO cybershield.local', [250]);

        if (!useImplicitTls && secure) {
          await sendCmd('STARTTLS', [220]);
          socket = await new Promise((resTls, rejTls) => {
            const upgraded = tls.connect(
              { socket, servername: host, rejectUnauthorized: true },
              () => resTls(upgraded)
            );
            upgraded.once('error', rejTls);
          });
          await sendCmd('EHLO cybershield.local', [250]);
        }

        if (user && pass) {
          await sendCmd('AUTH LOGIN', [334]);
          await sendCmd(Buffer.from(user, 'utf8').toString('base64'), [334]);
          await sendCmd(Buffer.from(pass, 'utf8').toString('base64'), [235]);
        }

        const fromAddr = user && user.includes('@') ? user : 'cybershield@localhost';
        await sendCmd(`MAIL FROM:<${fromAddr}>`, [250]);
        await sendCmd(`RCPT TO:<${to}>`, [250, 251]);
        await sendCmd('DATA', [354]);

        const safeSubject = String(subject || 'CyberShield Alert').replace(/[\r\n]/g, ' ');
        const bodyLines = [
          `From: CyberShield <${fromAddr}>`,
          `To: <${to}>`,
          `Subject: ${safeSubject}`,
          `Date: ${new Date().toUTCString()}`,
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset=UTF-8',
          '',
          String(text || '').replace(/^\./gm, '..'),
          '.',
        ].join('\r\n');

        socket.write(`${bodyLines}\r\n`);
        const dataRes = await readResponse();
        if (dataRes.code !== 250) {
          throw new Error(`SMTP DATA rejected (${dataRes.code}): ${dataRes.raw}`);
        }
        await sendCmd('QUIT', [221]).catch(() => {});
        clearTimeout(timer);
        finish({ ok: true, message: `Email accepted by ${host}:${targetPort}` });
      } catch (err) {
        clearTimeout(timer);
        finish({ ok: false, error: String(err && err.message ? err.message : err) });
      }
    };

    try {
      socket = useImplicitTls
        ? tls.connect({ host, port: targetPort, servername: host, rejectUnauthorized: true }, runProtocol)
        : net.connect({ host, port: targetPort }, runProtocol);
      socket.once('error', (err) => {
        clearTimeout(timer);
        finish({ ok: false, error: String(err && err.message ? err.message : err) });
      });
    } catch (err) {
      clearTimeout(timer);
      finish({ ok: false, error: String(err && err.message ? err.message : err) });
    }
  });
}

function sendJsonPost(targetUrl, bodyObj, headers = {}, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (_) {
      return resolve({ ok: false, error: 'Invalid URL' });
    }

    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isPrivateWebhookHost(parsed.hostname))) {
      return resolve({ ok: false, error: 'External notification endpoints must use HTTPS (HTTP allowed on localhost/LAN only).' });
    }

    const payload = JSON.stringify(bodyObj);
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.request(
      parsed,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'User-Agent': 'CyberShield-Desktop/2.0',
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          if (data.length < 4096) data += chunk.toString('utf8');
        });
        res.on('end', () => {
          const ok = res.statusCode >= 200 && res.statusCode < 300;
          resolve({
            ok,
            statusCode: res.statusCode,
            error: ok ? null : `HTTP ${res.statusCode}: ${data.slice(0, 180)}`,
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
    req.on('error', (err) => {
      resolve({ ok: false, error: String(err && err.message ? err.message : err) });
    });
    req.write(payload);
    req.end();
  });
}

class AlertEngine {
  constructor(deps = {}) {
    this.persistence = deps.persistenceStore || persistenceStore;
    this.security = deps.securityStore || securityStore;
    this.showDesktopNotification = deps.showDesktopNotification || null;
    this.postJson = deps.postJson || sendJsonPost;
    this.sendSmtp = deps.sendSmtp || sendSmtpEmail;

    this.baselineListeningPorts = null;
    this.baselineTaskIds = null;
    this.listeners = new Set();
  }

  setDesktopNotifier(fn) {
    this.showDesktopNotification = fn;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(eventName, payload) {
    for (const fn of this.listeners) {
      try {
        fn(eventName, payload);
      } catch (_) {}
    }
  }

  seedBaselines({ listeningPorts = null, taskIds = null } = {}) {
    if (Array.isArray(listeningPorts)) {
      this.baselineListeningPorts = new Set(listeningPorts.map((p) => String(p)));
    }
    if (Array.isArray(taskIds)) {
      this.baselineTaskIds = new Set(taskIds.map((id) => String(id)));
    }
  }

  evaluateSnapshot(snapshot = {}) {
    const settings = this.security.getSettings();
    const candidates = [];
    const nowIso = new Date().toISOString();

    // Rule 1: NEW_LISTENING_PORT
    const listening = Array.isArray(snapshot.connections)
      ? snapshot.connections.filter((c) => String(c.state || '').toUpperCase() === 'LISTENING' && c.localPort)
      : [];
    if (listening.length > 0) {
      const currentPorts = listening.map((c) => String(c.localPort));
      if (!this.baselineListeningPorts) {
        this.baselineListeningPorts = new Set(currentPorts);
      } else {
        for (const conn of listening) {
          const portStr = String(conn.localPort);
          if (!this.baselineListeningPorts.has(portStr)) {
            this.baselineListeningPorts.add(portStr);
            candidates.push({
              ruleId: 'NEW_LISTENING_PORT',
              dedupeKey: `NEW_LISTENING_PORT:${portStr}:${conn.processName || conn.pid || 'proc'}`,
              severity: Number(portStr) < 1024 || portStr === '4444' || portStr === '1337' ? 'HIGH' : 'MEDIUM',
              title: `New listening TCP port :${portStr} (${conn.processName || `PID ${conn.pid}`})`,
              description: `A newly opened listening socket was detected on ${conn.rawLocal || `:${portStr}`} owned by ${conn.processName || 'Unknown'} (PID ${conn.pid || 0}).`,
              target: `${conn.localAddress || '0.0.0.0'}:${portStr}`,
              source: 'network-monitor',
              timestamp: nowIso,
              metadata: { port: portStr, pid: conn.pid, processName: conn.processName || 'Unknown' },
            });
          }
        }
      }
    }

    // Rule 2: UNSIGNED_STARTUP_ITEM
    const startupItems = Array.isArray(snapshot.startupItems) ? snapshot.startupItems : [];
    for (const item of startupItems) {
      const sig = String(item.signatureStatus || '').trim();
      if (sig && sig !== 'Valid' && sig !== 'Trusted') {
        candidates.push({
          ruleId: 'UNSIGNED_STARTUP_ITEM',
          dedupeKey: `UNSIGNED_STARTUP_ITEM:${item.id || item.name}`,
          severity: 'HIGH',
          title: `Unsigned startup executable: ${item.name}`,
          description: `Startup entry "${item.name}" at ${item.location || 'Registry'} has Authenticode status "${sig}".`,
          target: String(item.command || item.name),
          source: 'startup-auditor',
          timestamp: nowIso,
          metadata: { itemId: item.id, signatureStatus: sig, command: item.command },
        });
      }
    }

    // Rule 3: DEFENDER_DISABLED
    const defender = snapshot.diagnostics?.defender;
    if (defender && (defender.realTime === false || defender.status === 'DISABLED')) {
      candidates.push({
        ruleId: 'DEFENDER_DISABLED',
        dedupeKey: 'DEFENDER_DISABLED:local-host',
        severity: 'CRITICAL',
        title: 'Windows Defender Real-Time Protection Disabled',
        description: 'Microsoft Defender RealTimeProtectionEnabled reported false. Host is exposed without active malware monitoring.',
        target: 'WinDefend',
        source: 'diagnostics',
        timestamp: nowIso,
        metadata: { defender },
      });
    }

    // Rule 4: FIREWALL_OFF
    const firewall = snapshot.diagnostics?.firewall;
    if (firewall && Array.isArray(firewall.profiles)) {
      const offProfiles = firewall.profiles.filter((p) => p.enabled === false).map((p) => p.profile);
      if (offProfiles.length > 0) {
        candidates.push({
          ruleId: 'FIREWALL_OFF',
          dedupeKey: `FIREWALL_OFF:${offProfiles.sort().join(',')}`,
          severity: 'CRITICAL',
          title: `Windows Firewall Disabled (${offProfiles.join(', ')})`,
          description: `Firewall protection is turned off for profile(s): ${offProfiles.join(', ')}.`,
          target: offProfiles.join(', '),
          source: 'diagnostics',
          timestamp: nowIso,
          metadata: { offProfiles },
        });
      }
    }

    // Rule 5: FAILED_LOGON_SPIKE (Event ID 4625 in recent Security log)
    const securityEvents = Array.isArray(snapshot.securityEvents) ? snapshot.securityEvents : [];
    const cutoffMs = Date.now() - 15 * 60 * 1000;
    const failedLogons = securityEvents.filter(
      (ev) => Number(ev.eventId) === 4625 && new Date(ev.timeCreated).getTime() >= cutoffMs
    );
    const failedThreshold = Number(snapshot.failedLogonThreshold || 5);
    if (failedLogons.length >= failedThreshold) {
      const bucket = new Date(Math.floor(Date.now() / (15 * 60 * 1000)) * (15 * 60 * 1000)).toISOString().slice(0, 16);
      candidates.push({
        ruleId: 'FAILED_LOGON_SPIKE',
        dedupeKey: `FAILED_LOGON_SPIKE:${bucket}`,
        severity: 'HIGH',
        title: `Failed Logon Spike (${failedLogons.length} Event 4625 attempts)`,
        description: `Detected ${failedLogons.length} Windows failed logon events (Event ID 4625) within the last 15 minutes.`,
        target: 'Security Event Log (4625)',
        source: 'event-log',
        timestamp: nowIso,
        metadata: { count: failedLogons.length, windowMinutes: 15 },
      });
    }

    // Rule 6: NEW_SCHEDULED_TASK
    const tasks = Array.isArray(snapshot.scheduledTasks) ? snapshot.scheduledTasks : [];
    if (tasks.length > 0) {
      const currentTaskIds = tasks.map((t) => String(t.id || `${t.taskPath || '\\'}${t.name}`));
      if (!this.baselineTaskIds) {
        this.baselineTaskIds = new Set(currentTaskIds);
      } else {
        for (const t of tasks) {
          const tid = String(t.id || `${t.taskPath || '\\'}${t.name}`);
          if (!this.baselineTaskIds.has(tid)) {
            this.baselineTaskIds.add(tid);
            candidates.push({
              ruleId: 'NEW_SCHEDULED_TASK',
              dedupeKey: `NEW_SCHEDULED_TASK:${tid}`,
              severity: 'HIGH',
              title: `New scheduled task created: ${t.name}`,
              description: `Non-Microsoft scheduled task "${t.name}" (${t.taskPath || '\\'}) executes "${t.command || 'Unknown'}".`,
              target: tid,
              source: 'task-scheduler',
              timestamp: nowIso,
              metadata: { taskName: t.name, taskPath: t.taskPath, command: t.command },
            });
          }
        }
      }
    }

    // Rule 7: LARGE_OUTBOUND_TRANSFER
    const txMbps = Number(snapshot.telemetryStats?.network?.txMbps || 0);
    const txThreshold = Number(settings.outboundAlertThresholdMbps || 50);
    if (txMbps >= txThreshold) {
      const bucket = new Date(Math.floor(Date.now() / (5 * 60 * 1000)) * (5 * 60 * 1000)).toISOString().slice(0, 16);
      candidates.push({
        ruleId: 'LARGE_OUTBOUND_TRANSFER',
        dedupeKey: `LARGE_OUTBOUND_TRANSFER:${bucket}`,
        severity: txMbps >= txThreshold * 2 ? 'HIGH' : 'MEDIUM',
        title: `Large outbound network transfer (${txMbps.toFixed(1)} Mbps TX)`,
        description: `Measured outbound throughput (${txMbps.toFixed(1)} Mbps) exceeded configured threshold of ${txThreshold} Mbps.`,
        target: `${txMbps.toFixed(1)} Mbps TX`,
        source: 'telemetry-network',
        timestamp: nowIso,
        metadata: { txMbps, thresholdMbps: txThreshold },
      });
    }

    return candidates;
  }

  async processSnapshot(snapshot = {}) {
    const candidates = this.evaluateSnapshot(snapshot);
    const newlyTriggered = [];

    for (const alert of candidates) {
      const res = await this.persistence.upsertCorrelatedAlert(alert);
      if (res && res.isNew && res.status === 'OPEN') {
        newlyTriggered.push({ ...alert, id: res.id });
      }
    }

    for (const alert of newlyTriggered) {
      await this.dispatchAlert(alert).catch(() => {});
    }

    if (newlyTriggered.length > 0) {
      this._emit('alerts:updated', newlyTriggered);
    }
    return { evaluated: candidates.length, triggered: newlyTriggered };
  }

  async dispatchAlert(alert) {
    const settings = this.security.getSettings();
    const results = {};

    if (settings.notifyDesktop !== false && typeof this.showDesktopNotification === 'function') {
      try {
        await this.showDesktopNotification({
          title: `CyberShield [${alert.severity}]`,
          body: alert.title,
        });
        results.desktop = { ok: true };
      } catch (err) {
        results.desktop = { ok: false, error: String(err && err.message ? err.message : err) };
      }
    }

    if (settings.webhookUrl) {
      const secret = this.security.getDecryptedApiKey('webhook_secret');
      const body = {
        app: 'CyberShield',
        event: 'ALERT_TRIGGERED',
        alert: {
          id: alert.id,
          ruleId: alert.ruleId,
          severity: alert.severity,
          title: alert.title,
          description: alert.description,
          target: alert.target,
          timestamp: alert.timestamp || new Date().toISOString(),
        },
      };
      const headers = {};
      if (secret) {
        const sig = crypto.createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
        headers['X-CyberShield-Signature'] = `sha256=${sig}`;
      }
      results.webhook = await this.postJson(settings.webhookUrl, body, headers);
    }

    const tgToken = this.security.getDecryptedApiKey('telegram_token');
    if (tgToken && settings.telegramChatId) {
      const tgUrl = `https://api.telegram.org/bot${encodeURIComponent(tgToken)}/sendMessage`;
      const text = `[CyberShield ${alert.severity}] ${alert.title}\nRule: ${alert.ruleId}\nTarget: ${alert.target || 'Host'}\n${alert.description}`;
      results.telegram = await this.postJson(tgUrl, {
        chat_id: settings.telegramChatId,
        text,
      });
    }

    if (settings.smtpHost && settings.smtpTo) {
      const smtpPass = this.security.getDecryptedApiKey('smtp_pass');
      results.smtp = await this.sendSmtp({
        host: settings.smtpHost,
        port: settings.smtpPort || 587,
        secure: settings.smtpSecure !== false,
        user: settings.smtpUser || '',
        pass: smtpPass || '',
        to: settings.smtpTo,
        subject: `[CyberShield ${alert.severity}] ${alert.title}`,
        text: `${alert.title}\n\nRule: ${alert.ruleId}\nTarget: ${alert.target || 'Local Host'}\nTime: ${alert.timestamp || new Date().toISOString()}\n\n${alert.description}`,
      });
    }

    return results;
  }

  async testChannel(channel) {
    const clean = String(channel || '').toLowerCase();
    const settings = this.security.getSettings();
    const testAlert = {
      id: `test-${Date.now()}`,
      ruleId: 'TEST_NOTIFICATION',
      severity: 'INFO',
      title: 'CyberShield Test Notification',
      description: 'Verification message dispatched from CyberShield Alerting Settings.',
      target: 'Notification Channel Verification',
      timestamp: new Date().toISOString(),
    };

    if (clean === 'desktop') {
      if (typeof this.showDesktopNotification !== 'function') {
        return { ok: false, channel: 'desktop', error: 'Desktop Notification API unavailable outside Electron runtime.' };
      }
      await this.showDesktopNotification({ title: testAlert.title, body: testAlert.description });
      return { ok: true, channel: 'desktop', message: 'Desktop toast notification sent.' };
    }

    if (clean === 'webhook') {
      if (!settings.webhookUrl) {
        return { ok: false, channel: 'webhook', error: 'Configure a Webhook URL first.' };
      }
      const secret = this.security.getDecryptedApiKey('webhook_secret');
      const body = { app: 'CyberShield', event: 'TEST_NOTIFICATION', alert: testAlert };
      const headers = {};
      if (secret) {
        headers['X-CyberShield-Signature'] =
          'sha256=' + crypto.createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
      }
      return { channel: 'webhook', ...(await this.postJson(settings.webhookUrl, body, headers)) };
    }

    if (clean === 'telegram') {
      const tgToken = this.security.getDecryptedApiKey('telegram_token');
      if (!tgToken || !settings.telegramChatId) {
        return { ok: false, channel: 'telegram', error: 'Telegram Bot Token and Chat ID are both required.' };
      }
      const tgUrl = `https://api.telegram.org/bot${encodeURIComponent(tgToken)}/sendMessage`;
      return {
        channel: 'telegram',
        ...(await this.postJson(tgUrl, {
          chat_id: settings.telegramChatId,
          text: `${testAlert.title}\n${testAlert.description}`,
        })),
      };
    }

    if (clean === 'smtp') {
      if (!settings.smtpHost || !settings.smtpTo) {
        return { ok: false, channel: 'smtp', error: 'SMTP host and recipient email are required.' };
      }
      const smtpPass = this.security.getDecryptedApiKey('smtp_pass');
      return {
        channel: 'smtp',
        ...(await this.sendSmtp({
          host: settings.smtpHost,
          port: settings.smtpPort || 587,
          secure: settings.smtpSecure !== false,
          user: settings.smtpUser || '',
          pass: smtpPass || '',
          to: settings.smtpTo,
          subject: testAlert.title,
          text: `${testAlert.description}\n\nSent at ${testAlert.timestamp}`,
        })),
      };
    }

    return { ok: false, error: `Unknown notification channel '${clean}'` };
  }
}

const alertEngine = new AlertEngine();

module.exports = {
  AlertEngine,
  alertEngine,
  sendSmtpEmail,
  sendJsonPost,
};
