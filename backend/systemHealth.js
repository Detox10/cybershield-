const { getStats } = require('./telemetry');
const { resourceGovernor } = require('./resourceGovernor');
const { getLastDiagnostics } = require('./diagnostics');
const { getPrisma } = require('./db');
const { EmailThreatEngine } = require('./emailThreatEngine');
const { extensionBridge } = require('./extensionBridge');

function sanitizeErrorMessage(err) {
  if (!err) return null;
  const raw = String(err.message || err);
  // Redact local file paths and potential hex/bearer tokens
  return raw
    .replace(/[A-Za-z]:\\[^\s'"]+/g, '[LOCAL_PATH]')
    .replace(/\/[^\s'"]+\.(db|json|js|ts)/gi, '[LOCAL_PATH]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .slice(0, 240);
}

function nowMs() {
  return Number(process.hrtime.bigint()) / 1e6;
}

function edgeStatusFor(sourceNode, targetNode) {
  const bad = new Set(['FAILED', 'DISCONNECTED']);
  const warn = new Set(['WARNING', 'DEGRADED', 'NOT_CONFIGURED']);
  if (bad.has(sourceNode.status) || bad.has(targetNode.status)) return 'FAILED';
  if (warn.has(sourceNode.status) || warn.has(targetNode.status)) return 'DEGRADED';
  return 'HEALTHY';
}

/**
 * Collect lightweight, measured runtime health of CyberShield subsystems.
 * Never spawns PowerShell or heavy subprocesses.
 */
async function getSystemHealthMap(overrides = {}) {
  const timestamp = new Date().toISOString();

  const deps = {
    getStats: overrides.getStats || getStats,
    resourceGovernor: overrides.resourceGovernor || resourceGovernor,
    getLastDiagnostics: overrides.getLastDiagnostics || getLastDiagnostics,
    getPrisma: overrides.getPrisma || getPrisma,
    EmailThreatEngine: overrides.EmailThreatEngine || EmailThreatEngine,
    extensionBridge: overrides.extensionBridge || extensionBridge,
    isRendererActive: typeof overrides.isRendererActive === 'boolean' ? overrides.isRendererActive : true,
    isIpcReady: typeof overrides.isIpcReady === 'boolean' ? overrides.isIpcReady : true,
    checkMailparser: overrides.checkMailparser || (() => {
      require.resolve('mailparser');
      return true;
    })
  };

  // 1. Telemetry Engine
  let telemetryNode;
  {
    const t0 = nowMs();
    try {
      const stats = await deps.getStats();
      const latencyMs = Math.max(0, Math.round((nowMs() - t0) * 10) / 10);
      const isLive = stats && stats.telemetryStatus === 'LIVE';
      telemetryNode = {
        id: 'telemetry-engine',
        name: 'Host Telemetry Collector',
        category: 'Telemetry',
        status: isLive ? 'HEALTHY' : 'DEGRADED',
        latencyMs,
        lastSuccessAt: isLive ? timestamp : null,
        lastError: isLive ? null : 'Telemetry status is not LIVE',
        dependencies: ['resource-governor'],
        metrics: {
          telemetryStatus: stats?.telemetryStatus || 'UNKNOWN',
          cpuLoadPercent: stats?.cpu?.loadPercent ?? null,
          memUsagePercent: stats?.memory?.usagePercent ?? null,
          cores: stats?.cpu?.cores ?? null
        }
      };
    } catch (err) {
      telemetryNode = {
        id: 'telemetry-engine',
        name: 'Host Telemetry Collector',
        category: 'Telemetry',
        status: 'FAILED',
        latencyMs: Math.max(0, Math.round((nowMs() - t0) * 10) / 10),
        lastSuccessAt: null,
        lastError: sanitizeErrorMessage(err),
        dependencies: ['resource-governor'],
        metrics: {}
      };
    }
  }

  // 2. Resource Governor
  let governorNode;
  {
    const t0 = nowMs();
    try {
      const gov = deps.resourceGovernor.getStatus();
      const latencyMs = Math.max(0, Math.round((nowMs() - t0) * 10) / 10);
      let status = 'HEALTHY';
      if (gov.isProcessThrottled) status = 'DEGRADED';
      else if (gov.isThrottled || gov.systemLoadWarning) status = 'WARNING';
      governorNode = {
        id: 'resource-governor',
        name: 'Resource Governor',
        category: 'Performance',
        status,
        latencyMs,
        lastSuccessAt: timestamp,
        lastError: gov.throttleReason || null,
        dependencies: [],
        metrics: {
          mode: gov.mode,
          isThrottled: Boolean(gov.isThrottled),
          cpuThreshold: gov.cpuThreshold,
          systemCpuPercent: gov.systemCpuPercent,
          processCpuPercent: gov.processCpuPercent,
          activeScans: gov.activeScans,
          maxConcurrentScans: gov.maxConcurrentScans
        }
      };
    } catch (err) {
      governorNode = {
        id: 'resource-governor',
        name: 'Resource Governor',
        category: 'Performance',
        status: 'FAILED',
        latencyMs: Math.max(0, Math.round((nowMs() - t0) * 10) / 10),
        lastSuccessAt: null,
        lastError: sanitizeErrorMessage(err),
        dependencies: [],
        metrics: {}
      };
    }
  }

  // 3. Windows Security Diagnostics (cached only, zero PowerShell spawns)
  let diagnosticsNode;
  {
    const t0 = nowMs();
    const cached = deps.getLastDiagnostics();
    const latencyMs = Math.max(0, Math.round((nowMs() - t0) * 10) / 10);
    if (!cached) {
      diagnosticsNode = {
        id: 'diagnostics-engine',
        name: 'Windows Security Diagnostics',
        category: 'Posture',
        status: 'NOT_CONFIGURED',
        latencyMs,
        lastSuccessAt: null,
        lastError: 'Initial diagnostics scan has not run yet in this session',
        dependencies: [],
        metrics: { cached: false }
      };
    } else {
      const defOk = cached.defender?.realTime === true;
      const fwOk = cached.firewall?.status === 'ENABLED';
      let status = 'HEALTHY';
      if (cached.defender?.status === 'ACCESS_DENIED' || cached.defender?.realTime === false) {
        status = 'DEGRADED';
      } else if (!defOk || !fwOk || cached.score < 75) {
        status = 'WARNING';
      }
      diagnosticsNode = {
        id: 'diagnostics-engine',
        name: 'Windows Security Diagnostics',
        category: 'Posture',
        status,
        latencyMs,
        lastSuccessAt: cached.timestamp || timestamp,
        lastError: status === 'HEALTHY' ? null : (cached.defender?.error || 'One or more security controls require attention'),
        dependencies: [],
        metrics: {
          cached: true,
          score: cached.score,
          defenderStatus: cached.defender?.status || 'UNKNOWN',
          firewallStatus: cached.firewall?.status || 'UNKNOWN',
          secureBootStatus: cached.secureBoot?.status || 'UNKNOWN',
          findingsCount: Array.isArray(cached.findings) ? cached.findings.length : 0
        }
      };
    }
  }

  // 4. Local SQLite / Prisma
  let sqliteNode;
  {
    const t0 = nowMs();
    try {
      const prisma = deps.getPrisma();
      if (!prisma) {
        throw new Error('Prisma client unavailable');
      }
      await prisma.$queryRawUnsafe('SELECT 1');
      const [scansCount, incidentsCount, emailCount] = await Promise.all([
        prisma.scannedFileRecord.count(),
        prisma.incident.count(),
        prisma.emailAnalysis.count()
      ]);
      const latencyMs = Math.max(0, Math.round((nowMs() - t0) * 10) / 10);
      sqliteNode = {
        id: 'sqlite-db',
        name: 'Local SQLite (Prisma)',
        category: 'Storage',
        status: 'HEALTHY',
        latencyMs,
        lastSuccessAt: timestamp,
        lastError: null,
        dependencies: [],
        metrics: {
          engine: 'SQLite',
          scannedFiles: scansCount,
          incidents: incidentsCount,
          emailAnalyses: emailCount
        }
      };
    } catch (err) {
      sqliteNode = {
        id: 'sqlite-db',
        name: 'Local SQLite (Prisma)',
        category: 'Storage',
        status: 'FAILED',
        latencyMs: Math.max(0, Math.round((nowMs() - t0) * 10) / 10),
        lastSuccessAt: null,
        lastError: sanitizeErrorMessage(err),
        dependencies: [],
        metrics: { engine: 'SQLite' }
      };
    }
  }

  // 5. Email Threat Engine
  let emailNode;
  {
    const t0 = nowMs();
    try {
      const hasEngine = typeof deps.EmailThreatEngine?.analyzeEmail === 'function'
        && typeof deps.EmailThreatEngine?.analyzeStructuredEmail === 'function';
      const parserReady = deps.checkMailparser();
      const latencyMs = Math.max(0, Math.round((nowMs() - t0) * 10) / 10);
      if (!hasEngine || !parserReady) {
        throw new Error('EmailThreatEngine or mailparser unavailable');
      }
      const dbOk = sqliteNode.status === 'HEALTHY';
      emailNode = {
        id: 'email-engine',
        name: 'Email Threat Engine',
        category: 'Detection',
        status: dbOk ? 'HEALTHY' : 'DEGRADED',
        latencyMs,
        lastSuccessAt: timestamp,
        lastError: dbOk ? null : 'SQLite persistence unavailable for email findings',
        dependencies: ['sqlite-db'],
        metrics: {
          rfc5322Parser: true,
          structuredWebmailAdapter: true,
          persistenceReady: dbOk
        }
      };
    } catch (err) {
      emailNode = {
        id: 'email-engine',
        name: 'Email Threat Engine',
        category: 'Detection',
        status: 'FAILED',
        latencyMs: Math.max(0, Math.round((nowMs() - t0) * 10) / 10),
        lastSuccessAt: null,
        lastError: sanitizeErrorMessage(err),
        dependencies: ['sqlite-db'],
        metrics: {}
      };
    }
  }

  // 6. Extension Loopback Bridge
  let bridgeNode;
  {
    const t0 = nowMs();
    const bridge = deps.extensionBridge;
    const isListening = Boolean(bridge && bridge.server && bridge.server.listening);
    const hasToken = Boolean(bridge && typeof bridge.authToken === 'string' && bridge.authToken.length >= 24);
    const latencyMs = Math.max(0, Math.round((nowMs() - t0) * 10) / 10);

    let status = 'HEALTHY';
    let lastError = null;
    if (!isListening) {
      status = 'DISCONNECTED';
      lastError = 'Loopback HTTP bridge is not listening';
    } else if (!hasToken) {
      status = 'DEGRADED';
      lastError = 'Extension auth token missing or weak';
    } else if (emailNode.status === 'FAILED') {
      status = 'DEGRADED';
      lastError = 'Downstream Email Threat Engine failed';
    }

    bridgeNode = {
      id: 'extension-bridge',
      name: 'Extension Loopback Bridge',
      category: 'Integration',
      status,
      latencyMs,
      lastSuccessAt: isListening ? timestamp : null,
      lastError,
      dependencies: ['email-engine'],
      metrics: {
        bindHost: '127.0.0.1',
        port: bridge?.port || 18492,
        listening: isListening,
        tokenPaired: hasToken
      }
    };
  }

  // 7. Electron Main & IPC Bridge
  let ipcNode;
  {
    const downstream = [telemetryNode, governorNode, sqliteNode, emailNode];
    const hasFailed = downstream.some((n) => n.status === 'FAILED');
    const hasDegraded = downstream.some((n) => n.status === 'DEGRADED' || n.status === 'WARNING');
    const ipcStatus = !deps.isIpcReady
      ? 'DISCONNECTED'
      : hasFailed || hasDegraded
      ? 'DEGRADED'
      : 'HEALTHY';

    ipcNode = {
      id: 'electron-ipc',
      name: 'Electron Main & IPC Bridge',
      category: 'Desktop Core',
      status: ipcStatus,
      latencyMs: 0.2,
      lastSuccessAt: deps.isIpcReady ? timestamp : null,
      lastError: !deps.isIpcReady
        ? 'Electron IPC bridge inactive'
        : hasFailed
        ? 'One or more backend dependencies failed'
        : null,
      dependencies: ['telemetry-engine', 'resource-governor', 'diagnostics-engine', 'sqlite-db', 'email-engine'],
      metrics: {
        contextIsolation: true,
        nodeIntegration: false,
        senderValidation: 'app://'
      }
    };
  }

  // 8. Frontend UI
  const rendererNode = {
    id: 'renderer-ui',
    name: 'Frontend UI (Next.js)',
    category: 'Presentation',
    status: !deps.isRendererActive
      ? 'DISCONNECTED'
      : ipcNode.status === 'DISCONNECTED'
      ? 'DEGRADED'
      : 'HEALTHY',
    latencyMs: 0.1,
    lastSuccessAt: deps.isRendererActive ? timestamp : null,
    lastError: deps.isRendererActive ? null : 'No active BrowserWindow renderer',
    dependencies: ['electron-ipc'],
    metrics: {
      transport: 'IpcProvider -> window.cybershield',
      staticExport: true
    }
  };

  const nodes = [
    rendererNode,
    ipcNode,
    telemetryNode,
    governorNode,
    diagnosticsNode,
    sqliteNode,
    emailNode,
    bridgeNode
  ];

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edgeDefs = [
    { id: 'e-ui-ipc', source: 'renderer-ui', target: 'electron-ipc', label: 'IPC Channel' },
    { id: 'e-ipc-tel', source: 'electron-ipc', target: 'telemetry-engine', label: 'Stats & Host' },
    { id: 'e-ipc-gov', source: 'electron-ipc', target: 'resource-governor', label: 'Permits & Load' },
    { id: 'e-ipc-diag', source: 'electron-ipc', target: 'diagnostics-engine', label: 'Posture Cache' },
    { id: 'e-ipc-db', source: 'electron-ipc', target: 'sqlite-db', label: 'Prisma CRUD' },
    { id: 'e-ipc-email', source: 'electron-ipc', target: 'email-engine', label: 'EML Scan' },
    { id: 'e-ext-email', source: 'extension-bridge', target: 'email-engine', label: 'Webmail JSON' },
    { id: 'e-email-db', source: 'email-engine', target: 'sqlite-db', label: 'Persist Findings' }
  ];

  const edges = edgeDefs.map((e) => ({
    ...e,
    status: edgeStatusFor(nodeMap.get(e.source), nodeMap.get(e.target))
  }));

  const summary = {
    total: nodes.length,
    healthy: nodes.filter((n) => n.status === 'HEALTHY').length,
    warning: nodes.filter((n) => n.status === 'WARNING').length,
    degraded: nodes.filter((n) => n.status === 'DEGRADED').length,
    failed: nodes.filter((n) => n.status === 'FAILED').length,
    disconnected: nodes.filter((n) => n.status === 'DISCONNECTED').length,
    notConfigured: nodes.filter((n) => n.status === 'NOT_CONFIGURED').length
  };

  return { timestamp, summary, nodes, edges };
}

module.exports = { getSystemHealthMap, sanitizeErrorMessage };
