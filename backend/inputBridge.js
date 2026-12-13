const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

const UI_PAUSE_MESSAGE =
  'Control paused: Windows security prompt is active. Ask the person at the PC to respond.';

const DEFAULT_HEARTBEAT_INTERVAL_MS = 500;
const DEFAULT_WATCHDOG_MS = 1500;
const DEFAULT_COALESCE_INTERVAL_MS = 16; // ~60 Hz
const DEFAULT_MAX_EVENTS_PER_SEC = 240;
const DEFAULT_MAX_RESTARTS_IN_WINDOW = 3;
const RESTART_WINDOW_MS = 30000;

function resolveInputHelperPaths({
  appIsPackaged = false,
  resourcesPath = process.resourcesPath || '',
  appPath = path.resolve(__dirname, '..'),
  helperPath = null,
  hashManifestPath = null,
} = {}) {
  const defaultExe = appIsPackaged
    ? path.join(resourcesPath, 'input-helper', 'cs-input-helper.exe')
    : path.join(appPath, 'native', 'input-helper', 'bin', 'cs-input-helper.exe');
  const defaultManifest = path.join(appPath, 'out', 'cs-input-helper.hash.json');
  return {
    helperPath: helperPath || defaultExe,
    hashManifestPath: hashManifestPath || defaultManifest,
  };
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) {
    return false;
  }
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyInputHelperIntegrity({ helperPath, hashManifestPath } = {}) {
  if (!hashManifestPath || !fs.existsSync(hashManifestPath)) {
    return {
      ok: false,
      code: 'HELPER_MANIFEST_MISSING',
      error: `Input helper SHA-256 manifest missing at ${hashManifestPath || '(unset)'}`,
    };
  }

  let manifest;
  try {
    const raw = fs.readFileSync(hashManifestPath, 'utf8');
    manifest = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      code: 'HELPER_MANIFEST_INVALID',
      error: `Invalid input helper SHA-256 manifest JSON: ${err.message}`,
    };
  }

  const expectedSha = typeof manifest?.sha256 === 'string' ? manifest.sha256.trim().toLowerCase() : '';
  const expectedSize = Number(manifest?.sizeBytes);
  if (!/^[0-9a-f]{64}$/.test(expectedSha) || !Number.isInteger(expectedSize) || expectedSize <= 0) {
    return {
      ok: false,
      code: 'HELPER_MANIFEST_INVALID',
      error: 'Input helper manifest does not contain a valid sha256 and sizeBytes',
    };
  }

  if (!helperPath || !fs.existsSync(helperPath)) {
    return {
      ok: false,
      code: 'HELPER_BINARY_MISSING',
      error: `Input helper binary missing at ${helperPath || '(unset)'}`,
    };
  }

  const stat = fs.statSync(helperPath);
  if (!stat.isFile()) {
    return {
      ok: false,
      code: 'HELPER_BINARY_MISSING',
      error: 'Input helper path is not a regular file',
    };
  }

  const buf = fs.readFileSync(helperPath);
  const actualSha = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
  if (buf.length !== expectedSize || !timingSafeHexEqual(actualSha, expectedSha)) {
    return {
      ok: false,
      code: 'HELPER_HASH_MISMATCH',
      error: 'cs-input-helper.exe failed SHA-256 verification and was blocked from spawning',
      expectedSha256: expectedSha,
      actualSha256: actualSha,
      expectedSizeBytes: expectedSize,
      actualSizeBytes: buf.length,
    };
  }

  return {
    ok: true,
    helperPath,
    hashManifestPath,
    sha256: actualSha,
    sizeBytes: buf.length,
  };
}

function mapNormalizedToPhysicalPoint({ displayId = null, x, y, displays = [], dipToScreenPoint = null } = {}) {
  const numX = Number(x);
  const numY = Number(y);
  if (!Number.isFinite(numX) || !Number.isFinite(numY) || numX < -0.001 || numX > 1.001 || numY < -0.001 || numY > 1.001) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      error: 'Normalized pointer coordinates must be finite values in [0, 1]',
    };
  }
  const cx = Math.max(0, Math.min(1, numX));
  const cy = Math.max(0, Math.min(1, numY));

  if (!Array.isArray(displays) || displays.length === 0) {
    return {
      ok: false,
      code: 'NO_DISPLAYS',
      error: 'No active displays available for coordinate mapping',
    };
  }

  let display = null;
  if (displayId !== null && displayId !== undefined && String(displayId).trim() !== '') {
    const cleanId = String(displayId).trim();
    display = displays.find((d) => d && String(d.id) === cleanId) || null;
    if (!display) {
      return {
        ok: false,
        code: 'DISPLAY_NOT_FOUND',
        error: `Target display "${cleanId}" is no longer connected.`,
      };
    }
  } else {
    display = displays.find((d) => d && d.primary) || displays[0];
  }

  if (!display || !display.bounds || !Number.isFinite(display.bounds.width) || !Number.isFinite(display.bounds.height)) {
    return {
      ok: false,
      code: 'INVALID_DISPLAY_BOUNDS',
      error: 'Selected display lacks valid bounds metadata',
    };
  }

  const bx = Number(display.bounds.x || 0);
  const by = Number(display.bounds.y || 0);
  const bw = Math.max(1, Number(display.bounds.width));
  const bh = Math.max(1, Number(display.bounds.height));
  const scale = Number(display.scaleFactor) > 0 ? Number(display.scaleFactor) : 1;

  const localDipX = cx * Math.max(0, bw - 1);
  const localDipY = cy * Math.max(0, bh - 1);
  const dipPoint = {
    x: Math.round(bx + localDipX),
    y: Math.round(by + localDipY),
  };

  let px;
  let py;
  if (typeof dipToScreenPoint === 'function') {
    const converted = dipToScreenPoint(dipPoint);
    px = Math.round(Number(converted?.x ?? dipPoint.x));
    py = Math.round(Number(converted?.y ?? dipPoint.y));
  } else if (display.physicalBounds && Number.isFinite(display.physicalBounds.width) && Number.isFinite(display.physicalBounds.height)) {
    const pbx = Number(display.physicalBounds.x || 0);
    const pby = Number(display.physicalBounds.y || 0);
    const pbw = Math.max(1, Number(display.physicalBounds.width));
    const pbh = Math.max(1, Number(display.physicalBounds.height));
    px = Math.round(pbx + cx * Math.max(0, pbw - 1));
    py = Math.round(pby + cy * Math.max(0, pbh - 1));
  } else {
    px = Math.round(bx * scale + localDipX * scale);
    py = Math.round(by * scale + localDipY * scale);
  }

  return {
    ok: true,
    displayId: String(display.id),
    scaleFactor: scale,
    dipPoint,
    px,
    py,
  };
}

function normalizePhysicalToVirtualDesktop({ px, py, virtualBounds } = {}) {
  const vb = virtualBounds || { x: 0, y: 0, width: 1920, height: 1080 };
  const vx = Number(vb.x || 0);
  const vy = Number(vb.y || 0);
  const vw = Math.max(1, Number(vb.width || 1));
  const vh = Math.max(1, Number(vb.height || 1));

  const rx = ((Number(px) - vx) * 65535) / Math.max(1, vw - 1);
  const ry = ((Number(py) - vy) * 65535) / Math.max(1, vh - 1);

  return {
    normX: Math.round(Math.max(0, Math.min(65535, rx))),
    normY: Math.round(Math.max(0, Math.min(65535, ry))),
  };
}

class InputBridge extends EventEmitter {
  constructor(options = {}) {
    super();
    this.pathOptions = {
      appIsPackaged: Boolean(options.appIsPackaged),
      resourcesPath: options.resourcesPath,
      appPath: options.appPath,
      helperPath: options.helperPath || null,
      hashManifestPath: options.hashManifestPath || null,
    };
    this.excludePids = Array.isArray(options.excludePids)
      ? options.excludePids.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
      : [process.pid];
    this.dryRun = Boolean(options.dryRun);
    this.heartbeatIntervalMs =
      Number(options.heartbeatIntervalMs) > 20 ? Number(options.heartbeatIntervalMs) : DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.watchdogMs = Number(options.watchdogMs) >= 200 ? Number(options.watchdogMs) : DEFAULT_WATCHDOG_MS;
    this.coalesceIntervalMs =
      Number(options.coalesceIntervalMs) >= 1 ? Number(options.coalesceIntervalMs) : DEFAULT_COALESCE_INTERVAL_MS;
    this.maxEventsPerSecond =
      Number(options.maxEventsPerSecond) >= 1 ? Number(options.maxEventsPerSecond) : DEFAULT_MAX_EVENTS_PER_SEC;
    this.maxRestartsInWindow =
      Number(options.maxRestartsInWindow) >= 0 ? Number(options.maxRestartsInWindow) : DEFAULT_MAX_RESTARTS_IN_WINDOW;

    this.getDisplays = typeof options.getDisplays === 'function' ? options.getDisplays : () => [];
    this.dipToScreenPoint = typeof options.dipToScreenPoint === 'function' ? options.dipToScreenPoint : null;
    this.spawnFn = typeof options.spawnFn === 'function' ? options.spawnFn : spawn;

    this.onRateCapExceeded = typeof options.onRateCapExceeded === 'function' ? options.onRateCapExceeded : null;
    this.onSecurityDrop = typeof options.onSecurityDrop === 'function' ? options.onSecurityDrop : null;
    this.onPauseStateChanged = typeof options.onPauseStateChanged === 'function' ? options.onPauseStateChanged : null;

    this._child = null;
    this._rl = null;
    this._ready = false;
    this._stopping = false;
    this._helperPid = null;
    this._verifiedSha256 = null;
    this._currentEpoch = 0;

    this._controlPaused = false;
    this._pauseReason = null;
    this._pauseMessage = null;

    this._heartbeatTimer = null;
    this._moveTimer = null;
    this._pendingMove = null;
    this._lastMoveSentAt = 0;
    this._rateTimestamps = [];
    this._restartTimestamps = [];
    this._restartCount = 0;
    this._respawnPromise = null;
  }

  setExcludePids(pids = []) {
    const clean = Array.isArray(pids)
      ? pids.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    this.excludePids = clean.length > 0 ? clean : [process.pid];
  }

  getState() {
    return {
      running: Boolean(this._child && this._child.exitCode === null),
      ready: this._ready,
      helperPid: this._helperPid,
      verifiedSha256: this._verifiedSha256,
      currentEpoch: this._currentEpoch,
      controlPaused: this._controlPaused,
      pauseReason: this._pauseReason,
      pauseMessage: this._pauseMessage,
      restartCount: this._restartCount,
    };
  }

  _writeLine(obj) {
    if (!this._child || !this._child.stdin || this._child.stdin.destroyed || !this._child.stdin.writable) {
      return false;
    }
    try {
      this._child.stdin.write(JSON.stringify(obj) + '\n');
      return true;
    } catch (_) {
      return false;
    }
  }

  _clearPendingMove() {
    let hadPending = false;
    if (this._moveTimer) {
      clearTimeout(this._moveTimer);
      this._moveTimer = null;
    }
    if (this._pendingMove) {
      hadPending = true;
      this._pendingMove = null;
    }
    return hadPending ? 1 : 0;
  }

  _flushPendingMoveForEpoch(epoch) {
    if (!this._pendingMove) return false;
    const mv = this._pendingMove;
    this._pendingMove = null;
    if (this._moveTimer) {
      clearTimeout(this._moveTimer);
      this._moveTimer = null;
    }
    if (!this._ready || mv.e !== epoch || epoch !== this._currentEpoch) {
      return false;
    }
    this._lastMoveSentAt = Date.now();
    return this._writeLine(mv);
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this._heartbeatTimer = setInterval(() => {
      if (this._ready && !this._stopping) {
        this._writeLine({ op: 'hb' });
      }
    }, this.heartbeatIntervalMs);
    if (typeof this._heartbeatTimer.unref === 'function') {
      this._heartbeatTimer.unref();
    }
  }

  _stopHeartbeat() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
  }

  _handleStdoutLine(rawLine) {
    let msg;
    try {
      msg = JSON.parse(rawLine);
    } catch (_) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'status') {
      const paused = msg.state === 'paused';
      const reason = paused ? String(msg.reason || 'UIPI_ELEVATED_WINDOW') : null;
      const pauseMessage = paused ? UI_PAUSE_MESSAGE : null;
      if (this._controlPaused !== paused || this._pauseReason !== reason) {
        this._controlPaused = paused;
        this._pauseReason = reason;
        this._pauseMessage = pauseMessage;
        const payload = { controlPaused: paused, pauseReason: reason, pauseMessage };
        this.emit('control-pause-changed', payload);
        if (this.onPauseStateChanged) {
          try {
            this.onPauseStateChanged(payload);
          } catch (_) {}
        }
      }
      return;
    }

    if (msg.type === 'dropped') {
      this.emit('input-dropped', msg);
      if (this.onSecurityDrop) {
        try {
          this.onSecurityDrop(msg);
        } catch (_) {}
      }
      return;
    }

    if (msg.type === 'watchdog') {
      this.emit('watchdog-triggered', msg);
      return;
    }

    if (msg.type === 'epoch_ack' || msg.type === 'relall_ack' || msg.type === 'ack') {
      this.emit(msg.type, msg);
    }
  }

  async _spawnAndAwaitReady() {
    const resolved = resolveInputHelperPaths(this.pathOptions);
    const verified = verifyInputHelperIntegrity(resolved);
    if (!verified.ok) {
      const err = Object.assign(new Error(verified.error), {
        code: verified.code,
        details: verified,
      });
      throw err;
    }

    const args = [];
    if (this.dryRun) args.push('--dry-run');
    if (this.excludePids.length > 0) {
      args.push('--exclude-pid', this.excludePids.join(','));
    }
    args.push('--watchdog-ms', String(this.watchdogMs));

    const child = this.spawnFn(verified.helperPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this._child = child;
    this._verifiedSha256 = verified.sha256;
    this._ready = false;

    const rl = readline.createInterface({ input: child.stdout });
    this._rl = rl;

    const readyPayload = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(Object.assign(new Error('Timed out waiting for cs-input-helper ready handshake'), {
            code: 'HELPER_READY_TIMEOUT',
          }));
        }
      }, 5000);

      const onLine = (line) => {
        let msg;
        try {
          msg = JSON.parse(line);
        } catch (_) {
          return;
        }
        if (msg && msg.type === 'ready' && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve(msg);
          return;
        }
        this._handleStdoutLine(line);
      };

      rl.on('line', (line) => {
        if (!settled) onLine(line);
        else this._handleStdoutLine(line);
      });

      child.once('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });

      child.once('exit', (code, signal) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(Object.assign(new Error(`Input helper exited before ready (code=${code}, signal=${signal})`), {
            code: 'HELPER_EXITED_EARLY',
          }));
        } else {
          this._handleChildExit(child, code, signal);
        }
      });
    });

    this._ready = true;
    this._helperPid = Number(readyPayload.pid || child.pid || 0) || null;
    this._startHeartbeat();

    return {
      ok: true,
      helperPid: this._helperPid,
      sha256: verified.sha256,
      readyPayload,
    };
  }

  _handleChildExit(exitedChild, code, signal) {
    if (this._child !== exitedChild) return;
    this._ready = false;
    this._stopHeartbeat();
    this._clearPendingMove();
    try {
      this._rl?.close();
    } catch (_) {}
    this._rl = null;
    this._child = null;
    this._helperPid = null;

    if (this._stopping) return;

    const now = Date.now();
    this._restartTimestamps = this._restartTimestamps.filter((ts) => now - ts <= RESTART_WINDOW_MS);
    this._restartTimestamps.push(now);
    this._restartCount += 1;

    this.emit('helper-crashed', {
      code,
      signal,
      restartCount: this._restartCount,
      withinBudget: this._restartTimestamps.length <= this.maxRestartsInWindow,
    });

    if (this._restartTimestamps.length <= this.maxRestartsInWindow) {
      this._respawnPromise = this._respawnAfterCrash().catch((err) => {
        this.emit('error', err);
      });
    }
  }

  async _respawnAfterCrash() {
    if (this._stopping) return;
    await this._spawnAndAwaitReady();
    if (this._stopping) return;
    this._writeLine({ op: 'relall' });
    if (this._currentEpoch > 0) {
      this._writeLine({ op: 'epoch', e: this._currentEpoch });
    }
    this.emit('helper-recovered', {
      helperPid: this._helperPid,
      currentEpoch: this._currentEpoch,
      restartCount: this._restartCount,
    });
  }

  async start() {
    if (this._ready && this._child) {
      return {
        ok: true,
        helperPid: this._helperPid,
        sha256: this._verifiedSha256,
      };
    }
    this._stopping = false;
    try {
      return await this._spawnAndAwaitReady();
    } catch (err) {
      if (this._child) {
        try {
          this._child.kill();
        } catch (_) {}
        this._child = null;
      }
      return {
        ok: false,
        code: err?.code || 'HELPER_START_FAILED',
        error: err?.message || 'Failed to start input helper',
      };
    }
  }

  setEpoch(nextEpoch) {
    const clean = Number(nextEpoch);
    if (!Number.isInteger(clean) || clean < 0 || clean < this._currentEpoch) {
      return {
        ok: false,
        code: 'STALE_EPOCH',
        error: `Invalid or decreasing epoch (${nextEpoch} < ${this._currentEpoch})`,
      };
    }
    const droppedCoalesced = this._clearPendingMove();
    const changed = clean !== this._currentEpoch;
    this._currentEpoch = clean;
    if (this._ready) {
      if (changed) {
        this._writeLine({ op: 'relall' });
      }
      this._writeLine({ op: 'epoch', e: clean });
    }
    return {
      ok: true,
      currentEpoch: this._currentEpoch,
      droppedCoalesced,
    };
  }

  releaseAll(reason = 'MANUAL') {
    const droppedCoalesced = this._clearPendingMove();
    if (this._ready && this._child) {
      this._writeLine({ op: 'relall' });
    }
    return {
      ok: true,
      reason: String(reason || 'MANUAL'),
      controlEpoch: this._currentEpoch,
      droppedCoalesced,
    };
  }

  revokeSync(nextEpoch = null) {
    const droppedCoalesced = this._clearPendingMove();
    const target =
      Number.isInteger(Number(nextEpoch)) && Number(nextEpoch) > this._currentEpoch
        ? Number(nextEpoch)
        : this._currentEpoch + 1;

    this._currentEpoch = target;
    this._rateTimestamps = [];

    if (this._ready && this._child) {
      this._writeLine({ op: 'epoch', e: target });
      this._writeLine({ op: 'relall' });
    }

    return {
      ok: true,
      controlEpoch: this._currentEpoch,
      droppedCoalesced,
    };
  }

  dispatchInput(inputEvent) {
    if (!inputEvent || typeof inputEvent !== 'object') {
      return { ok: false, dropped: true, reason: 'INVALID_EVENT' };
    }
    if (!this._ready || !this._child) {
      return { ok: false, dropped: true, reason: 'HELPER_NOT_READY' };
    }

    const evtEpoch = Number(inputEvent.e ?? inputEvent.controlEpoch);
    if (!Number.isInteger(evtEpoch) || evtEpoch <= 0 || evtEpoch !== this._currentEpoch) {
      return {
        ok: false,
        dropped: true,
        reason: 'STALE_EPOCH',
        currentEpoch: this._currentEpoch,
      };
    }

    const now = Date.now();
    this._rateTimestamps = this._rateTimestamps.filter((ts) => now - ts < 1000);
    this._rateTimestamps.push(now);
    if (this._rateTimestamps.length > this.maxEventsPerSecond) {
      const count = this._rateTimestamps.length;
      const rev = this.revokeSync(this._currentEpoch + 1);
      const alert = {
        count,
        limit: this.maxEventsPerSecond,
        controlEpoch: rev.controlEpoch,
      };
      this.emit('rate-cap-revoked', alert);
      if (this.onRateCapExceeded) {
        try {
          this.onRateCapExceeded(alert);
        } catch (_) {}
      }
      return {
        ok: false,
        dropped: true,
        autoRevoked: true,
        reason: 'RATE_CAP_EXCEEDED',
        controlEpoch: rev.controlEpoch,
      };
    }

    const op = String(inputEvent.op || '');
    const seqPart = Number.isInteger(inputEvent.s) ? { s: inputEvent.s } : {};

    const resolveCoordsIfPresent = () => {
      if (Number.isFinite(Number(inputEvent.px)) && Number.isFinite(Number(inputEvent.py))) {
        return {
          ok: true,
          px: Math.round(Number(inputEvent.px)),
          py: Math.round(Number(inputEvent.py)),
        };
      }
      if (inputEvent.x !== undefined && inputEvent.y !== undefined) {
        return mapNormalizedToPhysicalPoint({
          displayId: inputEvent.d !== undefined ? inputEvent.d : inputEvent.displayId,
          x: inputEvent.x,
          y: inputEvent.y,
          displays: this.getDisplays(),
          dipToScreenPoint: this.dipToScreenPoint,
        });
      }
      return null;
    };

    if (op === 'mv') {
      const mapped = resolveCoordsIfPresent();
      if (!mapped || !mapped.ok) {
        return {
          ok: false,
          dropped: true,
          reason: mapped ? mapped.code : 'INVALID_COORDINATES',
          error: mapped ? mapped.error : 'Pointer coordinates missing',
        };
      }
      const frame = { op: 'mv', px: mapped.px, py: mapped.py, e: evtEpoch, ...seqPart };
      const elapsed = now - this._lastMoveSentAt;
      if (!this._moveTimer && elapsed >= this.coalesceIntervalMs) {
        this._lastMoveSentAt = now;
        this._writeLine(frame);
        return { ok: true, coalesced: false, px: mapped.px, py: mapped.py };
      }

      this._pendingMove = frame;
      if (!this._moveTimer) {
        const waitMs = Math.max(1, this.coalesceIntervalMs - elapsed);
        this._moveTimer = setTimeout(() => {
          this._moveTimer = null;
          this._flushPendingMoveForEpoch(evtEpoch);
        }, waitMs);
        if (typeof this._moveTimer.unref === 'function') {
          this._moveTimer.unref();
        }
      }
      return { ok: true, coalesced: true, px: mapped.px, py: mapped.py };
    }

    if (op === 'btn') {
      const b = String(inputEvent.b || '');
      if (b !== 'l' && b !== 'r' && b !== 'm' && b !== 'x1' && b !== 'x2') {
        return { ok: false, dropped: true, reason: 'INVALID_BUTTON' };
      }
      if (typeof inputEvent.dn !== 'boolean') {
        return { ok: false, dropped: true, reason: 'INVALID_BUTTON_STATE' };
      }
      const mapped = resolveCoordsIfPresent();
      if (mapped && !mapped.ok) {
        return { ok: false, dropped: true, reason: mapped.code, error: mapped.error };
      }
      if (mapped && mapped.ok) {
        this._pendingMove = { op: 'mv', px: mapped.px, py: mapped.py, e: evtEpoch };
      }
      // Flush pending cursor position right BEFORE button press/release so clicks land accurately
      this._flushPendingMoveForEpoch(evtEpoch);

      this._writeLine({
        op: 'btn',
        b,
        dn: inputEvent.dn,
        ...(mapped && mapped.ok ? { px: mapped.px, py: mapped.py } : {}),
        e: evtEpoch,
        ...seqPart,
      });
      return { ok: true };
    }

    if (op === 'wh') {
      const dx = Math.round(Number(inputEvent.dx || 0));
      const dy = Math.round(Number(inputEvent.dy || 0));
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
        return { ok: false, dropped: true, reason: 'INVALID_WHEEL' };
      }
      const mapped = resolveCoordsIfPresent();
      if (mapped && !mapped.ok) {
        return { ok: false, dropped: true, reason: mapped.code, error: mapped.error };
      }
      if (mapped && mapped.ok) {
        this._pendingMove = { op: 'mv', px: mapped.px, py: mapped.py, e: evtEpoch };
      }
      this._flushPendingMoveForEpoch(evtEpoch);

      this._writeLine({
        op: 'wh',
        dx,
        dy,
        ...(mapped && mapped.ok ? { px: mapped.px, py: mapped.py } : {}),
        e: evtEpoch,
        ...seqPart,
      });
      return { ok: true };
    }

    if (op === 'key') {
      const code = typeof inputEvent.code === 'string' ? inputEvent.code.trim() : '';
      if (!code || typeof inputEvent.dn !== 'boolean') {
        return { ok: false, dropped: true, reason: 'INVALID_KEY_EVENT' };
      }
      this._writeLine({
        op: 'key',
        code,
        dn: inputEvent.dn,
        e: evtEpoch,
        ...seqPart,
      });
      return { ok: true };
    }

    if (op === 'txt') {
      const str = typeof inputEvent.s === 'string' ? inputEvent.s : '';
      if (!str || str.length > 64) {
        return { ok: false, dropped: true, reason: 'INVALID_TEXT_PAYLOAD' };
      }
      this._writeLine({
        op: 'txt',
        s: str,
        e: evtEpoch,
        ...(Number.isInteger(inputEvent.seq) ? { seq: inputEvent.seq } : {}),
      });
      return { ok: true };
    }

    return { ok: false, dropped: true, reason: 'UNSUPPORTED_OP' };
  }

  async shutdown() {
    this._stopping = true;
    this._ready = false;
    this._stopHeartbeat();
    this._clearPendingMove();

    const child = this._child;
    if (child && child.exitCode === null) {
      this._writeLine({ op: 'relall' });
      try {
        if (child.stdin && !child.stdin.destroyed) {
          child.stdin.end();
        }
      } catch (_) {}

      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try {
            child.kill();
          } catch (_) {}
          resolve();
        }, 1000);
        child.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }

    try {
      this._rl?.close();
    } catch (_) {}
    this._rl = null;
    this._child = null;
    this._helperPid = null;
    this._controlPaused = false;
    this._pauseReason = null;
    this._pauseMessage = null;
  }
}

module.exports = {
  InputBridge,
  UI_PAUSE_MESSAGE,
  resolveInputHelperPaths,
  verifyInputHelperIntegrity,
  mapNormalizedToPhysicalPoint,
  normalizePhysicalToVirtualDesktop,
};
