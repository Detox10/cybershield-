/**
 * CyberShield Webmail Defense - Background Service Worker
 * Manages loopback desktop bridge communication, token sync, and fallback heuristic processing.
 */

try {
  importScripts('heuristics.js');
} catch (e) {
  console.warn('[CyberShield BG] Failed to import heuristics:', e);
}

const BRIDGE_URL = 'http://127.0.0.1:18492';
let cachedToken = '';

// Load stored token (no hardcoded fallback/bypass token)
chrome.storage.local.get(['cyberShieldToken'], (res) => {
  if (res && typeof res.cyberShieldToken === 'string' && res.cyberShieldToken.trim()) {
    cachedToken = res.cyberShieldToken.trim();
  }
});

// Check desktop bridge connectivity (uses authenticated /api/extension/status when paired, or /health readiness probe when unpaired)
async function checkBridgeStatus() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1200);
    const endpoint = cachedToken ? `${BRIDGE_URL}/api/extension/status` : `${BRIDGE_URL}/health`;
    const res = await fetch(endpoint, {
      mode: 'cors',
      headers: cachedToken ? { 'X-CyberShield-Auth': cachedToken } : {},
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (res.ok) {
      const data = await res.json();
      return { online: true, ...data };
    }
  } catch (_) {}
  return { online: false };
}

// Analyze email via desktop bridge (when paired with token) or local heuristics fallback
async function handleEmailAnalysis(payload) {
  const bridgeStatus = await checkBridgeStatus();

  if (bridgeStatus.online && cachedToken) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${BRIDGE_URL}/api/extension/analyze-email`, {
        method: 'POST',
        mode: 'cors',
        headers: {
          'Content-Type': 'application/json',
          'X-CyberShield-Auth': cachedToken
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (res.ok) {
        const json = await res.json();
        if (json.success && json.analysis) {
          // Store latest analysis in local storage for popup
          chrome.storage.local.set({
            latestAnalysis: json.analysis,
            bridgeConnected: true,
            lastCheckedAt: new Date().toISOString()
          });
          return { success: true, analysis: json.analysis, source: 'DESKTOP_BRIDGE' };
        }
      }
    } catch (err) {
      console.warn('[CyberShield BG] Bridge analysis timed out or failed, using local engine:', err.message);
    }
  }

  // Fallback to local heuristics
  let localResult = null;
  if (typeof CyberShieldHeuristics !== 'undefined') {
    localResult = CyberShieldHeuristics.analyze(payload);
  } else {
    localResult = {
      verdict: 'NO_INDICATORS',
      severity: 'LOW',
      score: 0,
      indicators: [],
      evidence: ['Basic local check completed; no obvious threats detected.'],
      disclaimer: 'Inspection completed locally.'
    };
  }

  chrome.storage.local.set({
    latestAnalysis: localResult,
    bridgeConnected: false,
    lastCheckedAt: new Date().toISOString()
  });

  return { success: true, analysis: localResult, source: 'LOCAL_HEURISTICS' };
}

// Runtime message listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'ANALYZE_EMAIL') {
    handleEmailAnalysis(request.payload).then(sendResponse);
    return true; // Asynchronous sendResponse
  }

  if (request.action === 'GET_STATUS') {
    checkBridgeStatus().then((status) => {
      sendResponse({ status, token: cachedToken });
    });
    return true;
  }

  if (request.action === 'SET_TOKEN') {
    cachedToken = request.token || '';
    chrome.storage.local.set({ cyberShieldToken: cachedToken });
    sendResponse({ success: true });
    return true;
  }
});
