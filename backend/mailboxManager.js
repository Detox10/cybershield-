const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
let app, safeStorage;
try {
  const electron = require('electron');
  app = electron.app;
  safeStorage = electron.safeStorage;
} catch (_) {}
const { EmailThreatEngine } = require('./emailThreatEngine');
const { EmailStorage } = require('./emailStorage');

class MailboxManager {
  constructor(options = {}) {
    this.customBaseDir = options.baseDir || null;
    this.forceFallbackKey = Boolean(options.forceFallbackKey);
    this.configFile = null;
    this.dedupFile = null;
    this.fallbackKeyFile = null;
    this.cachedFallbackKey = null;
    this.accounts = [];
    this.syncedMessageIds = new Set();
    this.syncIntervals = new Map();
    this.isSyncing = new Map();
    this.initPaths();
    this.loadState();
  }

  initPaths() {
    try {
      const userData =
        this.customBaseDir || (app ? app.getPath('userData') : path.join(process.cwd(), 'temp_data'));
      if (!fs.existsSync(userData)) {
        fs.mkdirSync(userData, { recursive: true });
      }
      this.configFile = path.join(userData, 'mailboxes.json');
      this.dedupFile = path.join(userData, 'synced_message_ids.json');
      this.fallbackKeyFile = path.join(userData, '.mailbox_fallback.key');
    } catch (_) {
      this.configFile = path.join(process.cwd(), 'mailboxes.json');
      this.dedupFile = path.join(process.cwd(), 'synced_message_ids.json');
      this.fallbackKeyFile = path.join(process.cwd(), '.mailbox_fallback.key');
    }
  }

  getOrCreateFallbackKey() {
    if (this.cachedFallbackKey && this.cachedFallbackKey.length === 32) {
      return this.cachedFallbackKey;
    }

    try {
      if (this.fallbackKeyFile && fs.existsSync(this.fallbackKeyFile)) {
        const hex = fs.readFileSync(this.fallbackKeyFile, 'utf8').trim();
        if (/^[0-9a-fA-F]{64}$/.test(hex)) {
          this.cachedFallbackKey = Buffer.from(hex, 'hex');
          return this.cachedFallbackKey;
        }
      }
    } catch (_) {}

    const newKey = crypto.randomBytes(32);
    try {
      fs.writeFileSync(this.fallbackKeyFile, newKey.toString('hex'), {
        encoding: 'utf8',
        mode: 0o600
      });
      if (process.platform !== 'win32') {
        fs.chmodSync(this.fallbackKeyFile, 0o600);
      }
    } catch (_) {}
    this.cachedFallbackKey = newKey;
    return this.cachedFallbackKey;
  }

  encryptSecret(secret) {
    if (!secret) return '';
    try {
      if (!this.forceFallbackKey && safeStorage && safeStorage.isEncryptionAvailable()) {
        const encrypted = safeStorage.encryptString(secret);
        return 'safe:' + encrypted.toString('base64');
      }
    } catch (_) {}
    // Per-installation CSPRNG AES-256-CBC fallback key when OS safeStorage is unavailable
    const key = this.getOrCreateFallbackKey();
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    let enc = cipher.update(secret, 'utf8', 'base64');
    enc += cipher.final('base64');
    return 'aes:' + iv.toString('base64') + ':' + enc;
  }

  decryptSecret(encryptedStr) {
    if (!encryptedStr) return '';
    try {
      if (!this.forceFallbackKey && encryptedStr.startsWith('safe:') && safeStorage && safeStorage.isEncryptionAvailable()) {
        const buf = Buffer.from(encryptedStr.slice(5), 'base64');
        return safeStorage.decryptString(buf);
      }
      if (encryptedStr.startsWith('aes:')) {
        const parts = encryptedStr.split(':');
        const iv = Buffer.from(parts[1], 'base64');
        const data = parts[2];
        const key = this.getOrCreateFallbackKey();
        const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
        let dec = decipher.update(data, 'base64', 'utf8');
        dec += decipher.final('utf8');
        return dec;
      }
    } catch (_) {}
    return '';
  }

  loadState() {
    try {
      if (fs.existsSync(this.configFile)) {
        const raw = fs.readFileSync(this.configFile, 'utf8');
        this.accounts = JSON.parse(raw);
      }
    } catch (e) {
      this.accounts = [];
    }

    try {
      if (fs.existsSync(this.dedupFile)) {
        const raw = fs.readFileSync(this.dedupFile, 'utf8');
        const list = JSON.parse(raw);
        this.syncedMessageIds = new Set(list);
      }
    } catch (e) {
      this.syncedMessageIds = new Set();
    }
  }

  saveState() {
    try {
      fs.writeFileSync(this.configFile, JSON.stringify(this.accounts, null, 2), 'utf8');
      fs.writeFileSync(this.dedupFile, JSON.stringify(Array.from(this.syncedMessageIds)), 'utf8');
    } catch (err) {
      console.error("Failed to save mailbox manager state:", err);
    }
  }

  /**
   * Return account status summary without exposing credentials
   */
  getAccountsSummary() {
    return this.accounts.map(acc => ({
      id: acc.id,
      provider: acc.provider, // 'GMAIL' | 'OUTLOOK'
      emailAddress: acc.emailAddress,
      isEnabled: Boolean(acc.isEnabled),
      isConnected: Boolean(acc.encryptedRefreshToken || acc.refreshToken),
      lastSyncTime: acc.lastSyncTime || null,
      lastError: acc.lastError || null,
      status: !(acc.encryptedRefreshToken || acc.refreshToken) ? 'UNCONFIGURED' : (acc.lastError ? 'ERROR' : (acc.isEnabled ? 'MONITORING' : 'PAUSED')),
      syncIntervalMinutes: acc.syncIntervalMinutes || 15
    }));
  }

  /**
   * Configure an account with OAuth client credentials or tokens
   */
  async configureAccount({ id, provider, emailAddress, clientId, clientSecret, tenantId, refreshToken, syncIntervalMinutes }) {
    let account = this.accounts.find(a => a.id === id);
    if (!account) {
      account = {
        id: id || `mbx-${crypto.randomUUID()}`,
        provider: provider.toUpperCase(),
        emailAddress: emailAddress || 'pending@configured',
        isEnabled: true,
        lastSyncTime: null,
        lastError: null,
        syncIntervalMinutes: syncIntervalMinutes || 15
      };
      this.accounts.push(account);
    }

    if (clientId) account.clientId = clientId.trim();
    if (clientSecret) account.encryptedClientSecret = this.encryptSecret(clientSecret.trim());
    if (tenantId) account.tenantId = tenantId.trim();
    if (refreshToken) account.encryptedRefreshToken = this.encryptSecret(refreshToken.trim());
    if (emailAddress) account.emailAddress = emailAddress.trim();
    if (typeof syncIntervalMinutes === 'number') account.syncIntervalMinutes = syncIntervalMinutes;

    account.lastError = null;
    this.saveState();
    return this.getAccountsSummary();
  }

  /**
   * Toggle account monitoring
   */
  toggleAccount(id, isEnabled) {
    const acc = this.accounts.find(a => a.id === id);
    if (acc) {
      acc.isEnabled = Boolean(isEnabled);
      this.saveState();
    }
    return this.getAccountsSummary();
  }

  /**
   * Remove account
   */
  removeAccount(id) {
    this.accounts = this.accounts.filter(a => a.id !== id);
    this.saveState();
    return this.getAccountsSummary();
  }

  /**
   * Sync a mailbox account using official provider APIs
   */
  async syncAccount(id) {
    const account = this.accounts.find(a => a.id === id);
    if (!account) {
      throw new Error(`Account ${id} not found`);
    }

    if (this.isSyncing.get(id)) {
      return { status: 'ALREADY_SYNCING', account: id };
    }

    this.isSyncing.set(id, true);

    try {
      const clientSecret = this.decryptSecret(account.encryptedClientSecret);
      const refreshToken = this.decryptSecret(account.encryptedRefreshToken);

      if (!account.clientId || !clientSecret || !refreshToken) {
        throw new Error(`OAuth credentials incomplete. Client ID, Client Secret, and Refresh Token are required for ${account.provider}.`);
      }

      let newMessages = [];
      if (account.provider === 'GMAIL') {
        newMessages = await this.syncGmail(account, clientSecret, refreshToken);
      } else if (account.provider === 'OUTLOOK') {
        newMessages = await this.syncOutlook(account, clientSecret, refreshToken);
      } else {
        throw new Error(`Unsupported provider: ${account.provider}`);
      }

      // Analyze newly discovered messages
      const processedResults = [];
      for (const msg of newMessages) {
        if (!this.syncedMessageIds.has(msg.id)) {
          this.syncedMessageIds.add(msg.id);
          const analysis = await EmailThreatEngine.analyzeEmail(msg.rawEml || msg);
          const saved = await EmailStorage.saveAnalysis(analysis);
          processedResults.push(saved);
        }
      }

      account.lastSyncTime = new Date().toISOString();
      account.lastError = null;
      this.saveState();

      return {
        status: 'SUCCESS',
        accountId: id,
        syncedCount: newMessages.length,
        newThreatsCount: processedResults.filter(r => r.riskLevel !== 'CLEAN').length,
        lastSyncTime: account.lastSyncTime
      };

    } catch (err) {
      account.lastError = err.message || 'Synchronization failed';
      this.saveState();
      throw err;
    } finally {
      this.isSyncing.set(id, false);
    }
  }

  /**
   * Exchange Google refresh token and query Gmail API
   */
  async syncGmail(account, clientSecret, refreshToken) {
    // 1. Refresh OAuth access token
    const tokenParams = new URLSearchParams({
      client_id: account.clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    });

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenParams.toString()
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      throw new Error(`Google OAuth error (${tokenRes.status}): ${errText}`);
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;

    // 2. Fetch list of recent messages (max 20)
    const listUrl = 'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=20';
    const listRes = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!listRes.ok) {
      throw new Error(`Gmail API messages list failed: ${listRes.statusText}`);
    }

    const listData = await listRes.json();
    const messagesMeta = listData.messages || [];

    // 3. Retrieve raw message MIME for newly observed messages
    const retrievedMessages = [];
    for (const item of messagesMeta) {
      if (this.syncedMessageIds.has(item.id)) continue;

      const getUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${item.id}?format=raw`;
      const getRes = await fetch(getUrl, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });

      if (getRes.ok) {
        const msgJson = await getRes.json();
        // Base64url decode raw EML
        const rawEml = Buffer.from(msgJson.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
        retrievedMessages.push({
          id: item.id,
          rawEml
        });
      }
    }

    return retrievedMessages;
  }

  /**
   * Exchange Microsoft OAuth token and query Microsoft Graph API
   */
  async syncOutlook(account, clientSecret, refreshToken) {
    const tenant = account.tenantId || 'common';
    const tokenUrl = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`;

    const tokenParams = new URLSearchParams({
      client_id: account.clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: 'https://graph.microsoft.com/Mail.Read offline_access'
    });

    const tokenRes = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenParams.toString()
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      throw new Error(`Microsoft OAuth error (${tokenRes.status}): ${errText}`);
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;

    // Query messages with MIME content
    const graphUrl = 'https://graph.microsoft.com/v1.0/me/messages?$top=20&$select=id,subject,from,receivedDateTime';
    const graphRes = await fetch(graphUrl, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!graphRes.ok) {
      throw new Error(`Microsoft Graph API request failed: ${graphRes.statusText}`);
    }

    const data = await graphRes.json();
    const messages = data.value || [];

    const retrievedMessages = [];
    for (const msg of messages) {
      if (this.syncedMessageIds.has(msg.id)) continue;

      // Get raw MIME content
      const mimeUrl = `https://graph.microsoft.com/v1.0/me/messages/${msg.id}/$value`;
      const mimeRes = await fetch(mimeUrl, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });

      if (mimeRes.ok) {
        const rawEml = await mimeRes.text();
        retrievedMessages.push({
          id: msg.id,
          rawEml
        });
      }
    }

    return retrievedMessages;
  }
}

let instance = null;
function getMailboxManager() {
  if (!instance) {
    instance = new MailboxManager();
  }
  return instance;
}

module.exports = { MailboxManager, getMailboxManager };
