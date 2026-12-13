const path = require('path');
const fs = require('fs');
let app;
try {
  app = require('electron').app;
} catch (_) {}

let PrismaClient;
try {
  PrismaClient = require('@prisma/client').PrismaClient;
} catch (err) {
  // Try resolving from extraResources in packaged Electron application
  const resourcesPath = process.resourcesPath || (app && typeof app.getAppPath === 'function' ? path.dirname(app.getAppPath()) : path.join(__dirname, '..', '..'));
  const candidatePaths = [
    path.join(resourcesPath, 'app', 'node_modules', '.prisma', 'client'),
    path.join(resourcesPath, 'node_modules', '.prisma', 'client'),
    path.join(resourcesPath, 'app.asar.unpacked', 'node_modules', '.prisma', 'client'),
    path.join(__dirname, '..', '..', 'app', 'node_modules', '.prisma', 'client'),
    path.join(__dirname, '..', '..', 'node_modules', '.prisma', 'client'),
  ];
  for (const cand of candidatePaths) {
    try {
      if (fs.existsSync(cand)) {
        PrismaClient = require(cand).PrismaClient;
        if (PrismaClient) break;
      }
    } catch (_) {}
  }
  if (!PrismaClient) {
    console.error("PrismaClient import error:", err);
    throw err;
  }
}

let prisma;

/**
 * Normalize a filesystem path or `file:` SQLite URL so Prisma uses `connection_limit=1`
 * without duplicating query parameters.
 */
function formatSqliteUrl(dbPathOrUrl) {
  const raw = String(dbPathOrUrl || '').trim();
  if (!raw) {
    throw new Error('formatSqliteUrl requires a non-empty path or SQLite URL');
  }
  const baseUrl = raw.startsWith('file:') ? raw : 'file:' + path.resolve(raw).replace(/\\/g, '/');
  const qIdx = baseUrl.indexOf('?');
  const prefix = qIdx >= 0 ? baseUrl.slice(0, qIdx) : baseUrl;
  const query = qIdx >= 0 ? baseUrl.slice(qIdx + 1) : '';
  const params = new URLSearchParams(query);
  params.set('connection_limit', '1');
  return `${prefix}?${params.toString()}`;
}

function _extractPragmaScalar(rows, preferredKey) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const first = rows[0];
  if (first && typeof first === 'object') {
    if (preferredKey && Object.prototype.hasOwnProperty.call(first, preferredKey)) {
      return first[preferredKey];
    }
    const vals = Object.values(first);
    return vals.length > 0 ? vals[0] : null;
  }
  return first ?? null;
}

async function getSqlitePragmaStatusFromClient(client) {
  if (!client || typeof client.$queryRawUnsafe !== 'function') {
    return { journalMode: null, busyTimeout: null, synchronous: null, connectionLimit: 1 };
  }
  const jmRows = await client.$queryRawUnsafe('PRAGMA journal_mode;');
  const btRows = await client.$queryRawUnsafe('PRAGMA busy_timeout;');
  const syRows = await client.$queryRawUnsafe('PRAGMA synchronous;');
  const jm = _extractPragmaScalar(jmRows, 'journal_mode');
  const bt = _extractPragmaScalar(btRows, 'timeout');
  const sy = _extractPragmaScalar(syRows, 'synchronous');
  return {
    journalMode: jm !== null && jm !== undefined ? String(jm).toLowerCase() : null,
    busyTimeout: bt !== null && bt !== undefined ? Number(bt) : null,
    synchronous: sy !== null && sy !== undefined ? Number(sy) : null,
    connectionLimit: 1,
  };
}

async function applySqlitePragmas(client) {
  if (!client || typeof client.$queryRawUnsafe !== 'function') return null;
  await client.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
  await client.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
  await client.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
  return await getSqlitePragmaStatusFromClient(client);
}

function initDb() {
  let userDataPath;
  try {
    userDataPath = app && typeof app.getPath === 'function' ? app.getPath('userData') : path.join(process.env.APPDATA || process.cwd(), 'cybershield');
  } catch (_) {
    userDataPath = path.join(process.env.APPDATA || process.cwd(), 'cybershield');
  }
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }
  const dbPath = path.join(userDataPath, 'cybershield.db');

  // If the database doesn't exist in userData, copy the template from the app bundle
  if (!fs.existsSync(dbPath)) {
    const templateDb = path.join(__dirname, '..', 'prisma', 'dev.db');
    if (fs.existsSync(templateDb)) {
      fs.copyFileSync(templateDb, dbPath);
    } else {
      console.warn("Template dev.db not found, creating an empty sqlite db... (requires migration)");
    }
  }

  // Format the path correctly for Prisma SQLite on Windows with connection_limit=1
  const dbUrl = formatSqliteUrl(dbPath);

  // Override Prisma's datasource URL to point to the userData database
  process.env.DATABASE_URL = dbUrl;

  try {
    prisma = new PrismaClient({
      datasources: {
        db: {
          url: dbUrl
        }
      }
    });
  } catch (err) {
    console.error("Prisma Client initialization failed:", err);
    throw new Error("Failed to initialize database: " + err.message);
  }

  applySqlitePragmas(prisma).catch((err) => {
    console.warn('[DB] PRAGMA WAL initialization warning:', err?.message || err);
  });

  return prisma;
}

function getPrisma() {
  if (!prisma) {
    return initDb();
  }
  return prisma;
}

module.exports = {
  initDb,
  getPrisma,
  formatSqliteUrl,
  buildSqliteDatasourceUrl: formatSqliteUrl,
  applySqlitePragmas,
  getSqlitePragmaStatusFromClient,
};
