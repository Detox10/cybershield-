(function () {
  const statusDot = document.getElementById('statusDot');
  const pillTitle = document.getElementById('pillTitle');
  const pillSubtitle = document.getElementById('pillSubtitle');
  const btnPause = document.getElementById('btnPause');
  const btnStop = document.getElementById('btnStop');
  const btnFocus = document.getElementById('btnFocus');

  function renderState(state) {
    if (!state || typeof state !== 'object') return;
    const helper = typeof state.helperName === 'string' && state.helperName.trim()
      ? state.helperName.trim()
      : 'Remote Helper';

    const controlOn = Boolean(state.remoteControlEnabled);
    const paused = Boolean(state.controlPaused);
    const reconnecting = Boolean(state.reconnecting);
    const pathLabel = typeof state.connectionPathLabel === 'string' && state.connectionPathLabel.trim()
      ? state.connectionPathLabel.trim()
      : '';

    pillTitle.textContent = 'Sharing with ' + helper;

    let badgeText = 'View-Only';
    if (reconnecting) {
      badgeText = 'Reconnecting…';
    } else if (paused) {
      badgeText = 'Paused (Windows prompt)';
    } else if (controlOn) {
      badgeText = 'Control Active';
    }
    pillSubtitle.textContent = pathLabel ? badgeText + ' · ' + pathLabel : badgeText;

    statusDot.classList.toggle('control-active', controlOn && !paused && !reconnecting);
    statusDot.classList.toggle('paused', paused || reconnecting);
    btnPause.classList.toggle('hidden', !controlOn);
  }

  const api = window.cybershieldPill;
  if (api && typeof api.onStateUpdate === 'function') {
    api.onStateUpdate(renderState);
  }

  if (btnPause) {
    btnPause.addEventListener('click', () => {
      if (api && typeof api.pauseControl === 'function') {
        api.pauseControl().catch(() => {});
      }
    });
  }

  if (btnStop) {
    btnStop.addEventListener('click', () => {
      if (api && typeof api.stopSharing === 'function') {
        api.stopSharing().catch(() => {});
      }
    });
  }

  if (btnFocus) {
    btnFocus.addEventListener('click', () => {
      if (api && typeof api.focusMainWindow === 'function') {
        api.focusMainWindow().catch(() => {});
      }
    });
  }
})();
