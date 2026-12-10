/**
 * CyberShield Webmail Defense - Popup Controller
 */

document.addEventListener('DOMContentLoaded', () => {
  const bridgeText = document.getElementById('bridge-text');
  const bridgeDot = document.querySelector('.indicator-dot');
  const verdictTag = document.getElementById('verdict-tag');
  const emailSubject = document.getElementById('email-subject');
  const emailSender = document.getElementById('email-sender');
  const scanTime = document.getElementById('scan-time');
  const evidenceContainer = document.getElementById('evidence-container');
  const refreshBtn = document.getElementById('refresh-btn');

  // Check desktop bridge status
  function updateBridgeStatus() {
    chrome.runtime.sendMessage({ action: 'GET_STATUS' }, (res) => {
      if (chrome.runtime.lastError || !res || !res.status || !res.status.online) {
        bridgeDot.className = 'indicator-dot dot-offline';
        bridgeText.innerText = 'Standalone Mode (Offline)';
        bridgeText.style.color = '#F59E0B';
      } else {
        bridgeDot.className = 'indicator-dot dot-online';
        bridgeText.innerText = 'Connected (Desktop Core)';
        bridgeText.style.color = '#10B981';
      }
    });
  }

  // Load latest analysis
  function loadLatestAnalysis() {
    chrome.storage.local.get(['latestAnalysis', 'lastCheckedAt'], (data) => {
      if (!data || !data.latestAnalysis) return;

      const a = data.latestAnalysis;
      if (data.lastCheckedAt) {
        const d = new Date(data.lastCheckedAt);
        scanTime.innerText = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      }

      if (a.subject) emailSubject.innerText = `Subject: ${a.subject}`;
      if (a.fromAddress || a.fromName) emailSender.innerText = `Sender: ${a.fromName || ''} <${a.fromAddress || ''}>`;

      // Verdict tag
      if (a.verdict === 'HIGH_RISK') {
        verdictTag.className = 'verdict-tag verdict-danger';
        verdictTag.innerText = 'High Risk Phishing';
      } else if (a.verdict === 'SUSPICIOUS') {
        verdictTag.className = 'verdict-tag verdict-suspicious';
        verdictTag.innerText = 'Suspicious Indicators';
      } else if (a.verdict === 'NO_INDICATORS') {
        verdictTag.className = 'verdict-tag verdict-safe';
        verdictTag.innerText = 'No Indicators Detected';
      } else {
        verdictTag.className = 'verdict-tag verdict-incomplete';
        verdictTag.innerText = 'Analysis Incomplete';
      }

      // Evidence list
      const evidence = a.evidence || [];
      if (evidence.length > 0) {
        evidenceContainer.innerHTML = evidence.map(e => `
          <div class="evidence-item">
            <span class="bullet">&bull;</span>
            <span>${e}</span>
          </div>
        `).join('');
      } else {
        evidenceContainer.innerHTML = `
          <div style="font-size: 11px; color: #10B981;">
            All inspected headers, hyperlinks, and attachment structures pass heuristic validation.
          </div>
        `;
      }
    });
  }

  updateBridgeStatus();
  loadLatestAnalysis();

  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs && tabs[0]) {
          chrome.tabs.reload(tabs[0].id);
          window.close();
        }
      });
    });
  }
});
