const path = require('path');
const { pathToFileURL } = require('url');
const { applyWindowContentProtection } = require('./windowSecurity');

const DEFAULT_PILL_WIDTH = 440;
const DEFAULT_PILL_HEIGHT = 56;
const DEFAULT_TOP_MARGIN = 14;

function cleanLabel(raw, fallback, maxLen = 40) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function computePillBounds(
  workArea,
  { width = DEFAULT_PILL_WIDTH, height = DEFAULT_PILL_HEIGHT, topMargin = DEFAULT_TOP_MARGIN } = {}
) {
  const area = workArea && typeof workArea === 'object' ? workArea : {};
  const areaX = Number.isFinite(Number(area.x)) ? Number(area.x) : 0;
  const areaY = Number.isFinite(Number(area.y)) ? Number(area.y) : 0;
  const areaWidth = Number.isFinite(Number(area.width)) && Number(area.width) > 0 ? Number(area.width) : 1280;

  const w = Math.max(240, Math.round(Number(width) || DEFAULT_PILL_WIDTH));
  const h = Math.max(40, Math.round(Number(height) || DEFAULT_PILL_HEIGHT));
  const margin = Math.max(0, Math.round(Number(topMargin) || DEFAULT_TOP_MARGIN));

  return {
    x: Math.round(areaX + Math.max(0, (areaWidth - w) / 2)),
    y: Math.round(areaY + margin),
    width: w,
    height: h,
  };
}

function sanitizePillState(raw = {}) {
  return {
    helperName: cleanLabel(raw?.helperName, 'Remote Helper', 40),
    remoteControlEnabled: Boolean(raw?.remoteControlEnabled),
    controlPaused: Boolean(raw?.controlPaused),
    reconnecting: Boolean(raw?.reconnecting),
    connectionPathLabel: cleanLabel(raw?.connectionPathLabel, '', 40),
  };
}

class RecipientPillManager {
  constructor(options = {}) {
    this.BrowserWindowCtor = options.BrowserWindowCtor || null;
    this.pillHtmlPath = options.pillHtmlPath || path.join(__dirname, 'pill', 'pill.html');
    this.preloadPillPath = options.preloadPillPath || path.join(__dirname, '..', 'preload_pill.js');
    this.applyContentProtection =
      typeof options.applyContentProtection === 'function'
        ? options.applyContentProtection
        : applyWindowContentProtection;

    this._win = null;
    this._ready = false;
    this._state = sanitizePillState();
  }

  _pushState() {
    if (!this._win || this._win.isDestroyed() || !this._ready) return;
    try {
      if (this._win.webContents && !this._win.webContents.isDestroyed?.()) {
        this._win.webContents.send('support-pill:state', this._state);
      }
    } catch (_) {}
  }

  show(state = {}, workArea = null) {
    this._state = sanitizePillState({ ...this._state, ...(state || {}) });
    const bounds = computePillBounds(workArea || { x: 0, y: 0, width: 1280, height: 720 });

    if (this._win && !this._win.isDestroyed()) {
      if (workArea && typeof this._win.setBounds === 'function') {
        try {
          this._win.setBounds(bounds);
        } catch (_) {}
      }
      try {
        if (typeof this._win.setAlwaysOnTop === 'function') {
          this._win.setAlwaysOnTop(true, 'screen-saver');
        }
        if (typeof this._win.showInactive === 'function') {
          this._win.showInactive();
        } else if (typeof this._win.show === 'function') {
          this._win.show();
        }
      } catch (_) {}
      this._pushState();
      return { ok: true, created: false, bounds: this.getBounds() || bounds };
    }

    const BrowserWindowClass = this.BrowserWindowCtor;
    if (!BrowserWindowClass) {
      return { ok: false, error: 'BrowserWindow constructor is unavailable' };
    }

    const win = new BrowserWindowClass({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      frame: false,
      transparent: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: true,
      show: true,
      backgroundColor: '#0f172a',
      title: 'CyberShield Sharing Active',
      webPreferences: {
        preload: this.preloadPillPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });

    this._win = win;
    this._ready = false;

    if (typeof win.setAlwaysOnTop === 'function') {
      try {
        win.setAlwaysOnTop(true, 'screen-saver');
      } catch (_) {}
    }

    this.applyContentProtection(win, 'recipientControlPill');

    const pillFileUrl = pathToFileURL(this.pillHtmlPath).href;
    if (win.webContents) {
      if (typeof win.webContents.setWindowOpenHandler === 'function') {
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      }
      if (typeof win.webContents.on === 'function') {
        win.webContents.on('will-navigate', (event, targetUrl) => {
          if (String(targetUrl || '') !== pillFileUrl) {
            event.preventDefault();
          }
        });
        win.webContents.on('did-finish-load', () => {
          this._ready = true;
          this._pushState();
        });
      }
    }

    if (typeof win.on === 'function') {
      win.on('closed', () => {
        if (this._win === win) {
          this._win = null;
          this._ready = false;
        }
      });
    }

    if (typeof win.loadFile === 'function') {
      Promise.resolve(win.loadFile(this.pillHtmlPath)).catch(() => {});
    }

    return { ok: true, created: true, bounds: this.getBounds() || bounds };
  }

  update(state = {}) {
    this._state = sanitizePillState({ ...this._state, ...(state || {}) });
    if (!this.isOpen()) return { ok: false, open: false };
    this._pushState();
    return { ok: true, open: true, state: { ...this._state } };
  }

  hideAndDestroy() {
    const win = this._win;
    this._win = null;
    this._ready = false;
    this._state = sanitizePillState();
    if (!win) return { ok: true, closed: false };
    try {
      if (!win.isDestroyed()) {
        if (typeof win.destroy === 'function') {
          win.destroy();
        } else if (typeof win.close === 'function') {
          win.close();
        }
      }
      return { ok: true, closed: true };
    } catch (_) {
      return { ok: false, closed: false };
    }
  }

  isOpen() {
    return Boolean(this._win && !this._win.isDestroyed());
  }

  getWebContentsId() {
    if (!this.isOpen() || !this._win.webContents) return null;
    return this._win.webContents.id ?? null;
  }

  getBounds() {
    if (!this.isOpen() || typeof this._win.getBounds !== 'function') return null;
    try {
      return this._win.getBounds();
    } catch (_) {
      return null;
    }
  }
}

module.exports = {
  RecipientPillManager,
  computePillBounds,
  sanitizePillState,
  DEFAULT_PILL_WIDTH,
  DEFAULT_PILL_HEIGHT,
  DEFAULT_TOP_MARGIN,
};
