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

  // Format the path correctly for Prisma SQLite on Windows
  const dbUrl = 'file:' + dbPath.replace(/\\/g, '/');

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
  
  return prisma;
}

function getPrisma() {
  if (!prisma) {
    return initDb();
  }
  return prisma;
}

module.exports = { initDb, getPrisma };
