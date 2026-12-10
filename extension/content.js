/**
 * CyberShield Webmail Defense - Content Script
 * Monitors Gmail & Outlook SPAs, extracts email context safely, and renders live inspection banners.
 */

(function () {
  'use strict';

  let currentInspectedId = null;
  let debounceTimer = null;
  const isGmail = window.location.hostname === 'mail.google.com';
  const isOutlook = window.location.hostname.includes('outlook.');

  console.log(`[CyberShield] Content script initialized on ${window.location.hostname}`);

  // Clear existing injected banners
  function clearBanners() {
    const banners = document.querySelectorAll('.cs-banner-container');
    banners.forEach(b => b.remove());
  }

  // Extract email data from Gmail DOM
  function extractGmailData() {
    const subjectEl = document.querySelector('h2.hP') || document.querySelector('.ha h2');
    const senderEl = document.querySelector('span.gD');
    const bodyEl = document.querySelector('.a3s.aiL') || document.querySelector('.a3s');

    if (!subjectEl && !senderEl && !bodyEl) {
      return null;
    }

    const subject = subjectEl ? subjectEl.innerText.trim() : 'No Subject';
    const fromName = senderEl ? (senderEl.getAttribute('name') || senderEl.innerText.trim()) : '';
    const fromAddress = senderEl ? (senderEl.getAttribute('email') || '') : '';
    const body = bodyEl ? bodyEl.innerText.trim() : '';

    // Links
    const links = [];
    if (bodyEl) {
      const anchorEls = bodyEl.querySelectorAll('a[href]');
      anchorEls.forEach(a => {
        const href = a.getAttribute('href') || '';
        const text = a.innerText.trim();
        if (href && !href.startsWith('mailto:') && !href.startsWith('javascript:')) {
          links.push({ href, text });
        }
      });
    }

    // Attachments
    const attachments = [];
    const attEls = document.querySelectorAll('.aZO, [download_url], .aQH');
    attEls.forEach(el => {
      const name = el.innerText.trim() || el.getAttribute('download_url') || 'attachment';
      attachments.push({ name });
    });

    // Unique ID for this message state
    const messageId = `${fromAddress}_${subject}_${body.slice(0, 50)}`;

    return {
      provider: 'GMAIL',
      id: messageId,
      subject,
      fromName,
      fromAddress,
      body,
      links,
      attachments,
      mountTarget: bodyEl ? bodyEl.parentElement : (subjectEl ? subjectEl.parentElement : null)
    };
  }

  // Extract email data from Outlook DOM
  function extractOutlookData() {
    const readingPane = document.querySelector('[aria-label="Reading Pane"]') || document.querySelector('[role="main"]');
    if (!readingPane) return null;

    const subjectEl = readingPane.querySelector('[role="heading"]') || readingPane.querySelector('h2');
    const senderEl = readingPane.querySelector('[data-hover-target-id]') || readingPane.querySelector('button[aria-label*="@"]');
    const bodyEl = readingPane.querySelector('[aria-label="Message body"]') || readingPane.querySelector('[role="document"]');

    if (!subjectEl && !senderEl && !bodyEl) {
      return null;
    }

    const subject = subjectEl ? subjectEl.innerText.trim() : 'No Subject';
    let fromName = '';
    let fromAddress = '';

    if (senderEl) {
      const fullText = senderEl.innerText || senderEl.getAttribute('aria-label') || '';
      const emailMatch = fullText.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
      if (emailMatch) {
        fromAddress = emailMatch[1];
        fromName = fullText.replace(emailMatch[0], '').replace(/[<>()]/g, '').trim();
      } else {
        fromName = fullText.trim();
      }
    }

    const body = bodyEl ? bodyEl.innerText.trim() : '';

    const links = [];
    if (bodyEl) {
      const anchorEls = bodyEl.querySelectorAll('a[href]');
      anchorEls.forEach(a => {
        const href = a.getAttribute('href') || '';
        const text = a.innerText.trim();
        if (href && !href.startsWith('mailto:') && !href.startsWith('javascript:')) {
          links.push({ href, text });
        }
      });
    }

    const attachments = [];
    const attEls = readingPane.querySelectorAll('[aria-label*="Attachment"], [data-testid*="attachment"]');
    attEls.forEach(el => {
      const name = el.getAttribute('aria-label') || el.innerText || 'attachment';
      attachments.push({ name: name.trim() });
    });

    const messageId = `${fromAddress}_${subject}_${body.slice(0, 50)}`;

    return {
      provider: 'OUTLOOK',
      id: messageId,
      subject,
      fromName,
      fromAddress,
      body,
      links,
      attachments,
      mountTarget: bodyEl ? bodyEl.parentElement : (subjectEl ? subjectEl.parentElement : null)
    };
  }

  // Inject or update the banner
  function renderBanner(mountTarget, analysis, source = 'LOCAL_HEURISTICS') {
    clearBanners();
    if (!mountTarget) return;

    const banner = document.createElement('div');
    banner.className = 'cs-banner-container cs-banner-dark';

    let tagClass = 'cs-tag-safe';
    let tagText = 'No Indicators Detected';
    let iconBg = '#10B981';

    if (analysis.verdict === 'HIGH_RISK') {
      tagClass = 'cs-tag-danger';
      tagText = 'High Risk Phishing / Malware';
      iconBg = '#EF4444';
    } else if (analysis.verdict === 'SUSPICIOUS') {
      tagClass = 'cs-tag-suspicious';
      tagText = 'Suspicious Characteristics';
      iconBg = '#F59E0B';
    } else if (analysis.verdict === 'ANALYSIS_INCOMPLETE') {
      tagClass = 'cs-tag-incomplete';
      tagText = 'Analysis Incomplete';
      iconBg = '#94A3B8';
    }

    const isSafe = analysis.verdict === 'NO_INDICATORS';
    const evidenceList = Array.isArray(analysis.evidence) ? analysis.evidence : [];

    banner.innerHTML = `
      <div class="cs-badge-row">
        <div class="cs-badge-left">
          <div class="cs-shield-icon" style="background: ${iconBg}; color: white;">CS</div>
          <div>
            <div style="font-weight: 700; color: #FFFFFF; font-size: 13px;">CyberShield Email Inspection</div>
            <div class="cs-source-tag">${source === 'DESKTOP_BRIDGE' ? 'Verified by CyberShield Desktop Core' : 'Standalone Local Heuristic Engine'}</div>
          </div>
          <span class="cs-tag ${tagClass}">${tagText}</span>
        </div>
        <button type="button" class="cs-details-toggle" id="cs-toggle-btn">
          ${isSafe ? 'View Details' : 'View Threat Evidence (' + evidenceList.length + ')'}
        </button>
      </div>
      <div class="cs-evidence-list" id="cs-evidence-box" style="display: ${isSafe ? 'none' : 'block'};">
        ${evidenceList.map(ev => `
          <div class="cs-evidence-item">
            <span class="cs-evidence-bullet">&bull;</span>
            <span>${ev}</span>
          </div>
        `).join('')}
        <div class="cs-disclaimer">${analysis.disclaimer || 'Inspection completed.'}</div>
      </div>
    `;

    mountTarget.insertBefore(banner, mountTarget.firstChild);

    const toggleBtn = banner.querySelector('#cs-toggle-btn');
    const evidenceBox = banner.querySelector('#cs-evidence-box');
    if (toggleBtn && evidenceBox) {
      toggleBtn.addEventListener('click', () => {
        const isHidden = evidenceBox.style.display === 'none';
        evidenceBox.style.display = isHidden ? 'block' : 'none';
        toggleBtn.innerText = isHidden ? 'Hide Details' : 'View Details';
      });
    }
  }

  // Scan current view
  function scanCurrentView() {
    let emailData = null;
    if (isGmail) emailData = extractGmailData();
    else if (isOutlook) emailData = extractOutlookData();

    if (!emailData || !emailData.mountTarget) {
      return;
    }

    if (emailData.id === currentInspectedId) {
      return; // Already analyzed this view
    }

    currentInspectedId = emailData.id;

    // Send to background service worker for processing (desktop bridge or fallback heuristics)
    try {
      chrome.runtime.sendMessage({
        action: 'ANALYZE_EMAIL',
        payload: {
          subject: emailData.subject,
          fromName: emailData.fromName,
          fromAddress: emailData.fromAddress,
          body: emailData.body,
          links: emailData.links,
          attachments: emailData.attachments,
          provider: emailData.provider
        }
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.warn('[CyberShield] Background communication error, falling back locally:', chrome.runtime.lastError.message);
          // Fallback to in-page heuristics
          if (typeof CyberShieldHeuristics !== 'undefined') {
            const localResult = CyberShieldHeuristics.analyze(emailData);
            renderBanner(emailData.mountTarget, localResult, 'LOCAL_HEURISTICS');
          }
          return;
        }

        if (response && response.success && response.analysis) {
          renderBanner(emailData.mountTarget, response.analysis, response.source);
        } else if (typeof CyberShieldHeuristics !== 'undefined') {
          const localResult = CyberShieldHeuristics.analyze(emailData);
          renderBanner(emailData.mountTarget, localResult, 'LOCAL_HEURISTICS');
        }
      });
    } catch (err) {
      console.warn('[CyberShield] Exception during analysis request:', err);
      if (typeof CyberShieldHeuristics !== 'undefined') {
        const localResult = CyberShieldHeuristics.analyze(emailData);
        renderBanner(emailData.mountTarget, localResult, 'LOCAL_HEURISTICS');
      }
    }
  }

  // Watch for SPA changes
  function scheduleScan() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      scanCurrentView();
    }, 450);
  }

  // SPA navigation events
  window.addEventListener('hashchange', () => {
    currentInspectedId = null;
    clearBanners();
    scheduleScan();
  });

  window.addEventListener('popstate', () => {
    currentInspectedId = null;
    clearBanners();
    scheduleScan();
  });

  // DOM mutation observer for SPA renders
  const observer = new MutationObserver(() => {
    scheduleScan();
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // Initial trigger
  scheduleScan();
})();
