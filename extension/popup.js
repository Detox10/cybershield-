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

      const verdict = a.verdict || (
        a.riskLevel === 'HIGH_RISK' ? 'HIGH_RISK'
          : a.riskLevel === 'SUSPICIOUS' ? 'SUSPICIOUS'
          : a.riskLevel === 'CLEAN' ? 'NO_INDICATORS'
          : 'ANALYSIS_INCOMPLETE'
      );

      // Verdict tag
      if (verdict === 'HIGH_RISK') {
        verdictTag.className = 'verdict-tag verdict-danger';
        verdictTag.innerText = 'High Risk Phishing';
      } else if (verdict === 'SUSPICIOUS') {
        verdictTag.className = 'verdict-tag verdict-suspicious';
        verdictTag.innerText = 'Suspicious Indicators';
      } else if (verdict === 'NO_INDICATORS') {
        verdictTag.className = 'verdict-tag verdict-safe';
        verdictTag.innerText = 'No Indicators Detected';
      } else {
        verdictTag.className = 'verdict-tag verdict-incomplete';
        verdictTag.innerText = 'Analysis Incomplete';
      }

      // Evidence list (safe DOM APIs, no innerHTML with untrusted data)
      const evidence = Array.isArray(a.evidence) ? a.evidence : [];
      evidenceContainer.textContent = '';
      if (evidence.length > 0) {
        for (const entry of evidence) {
          const itemDiv = document.createElement('div');
          itemDiv.className = 'evidence-item';

          const bulletSpan = document.createElement('span');
          bulletSpan.className = 'bullet';
          bulletSpan.textContent = '\u2022';

          const textSpan = document.createElement('span');
          textSpan.textContent = String(entry ?? '');

          itemDiv.appendChild(bulletSpan);
          itemDiv.appendChild(textSpan);
          evidenceContainer.appendChild(itemDiv);
        }
      } else {
        const cleanDiv = document.createElement('div');
        cleanDiv.style.fontSize = '11px';
        cleanDiv.style.color = '#10B981';
        cleanDiv.textContent = 'All inspected headers, hyperlinks, and attachment structures pass heuristic validation.';
        evidenceContainer.appendChild(cleanDiv);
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
