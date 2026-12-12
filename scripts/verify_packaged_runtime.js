const { spawn } = require('child_process');
const path = require('path');

const exePath = path.resolve(__dirname, '..', 'dist', 'win-unpacked', 'CyberShield.exe');
const resourcesDir = path.resolve(__dirname, '..', 'dist', 'win-unpacked', 'resources');

console.log('Testing packaged application binary at:', exePath);

// Test 1: Verify mailparser and Prisma resolution inside packaged Electron runtime
const testCode = `
try {
  const mailparser = require('./app.asar/node_modules/mailparser');
  console.log('PASS: mailparser resolved inside app.asar/node_modules/mailparser (' + typeof mailparser.simpleParser + ')');
} catch (e) {
  console.error('FAIL: mailparser missing:', e.message);
  process.exit(1);
}

try {
  const { initDb, getPrisma } = require('./app.asar/backend/db');
  initDb();
  const prisma = getPrisma();
  console.log('PASS: Prisma Client & SQLite initialized inside packaged runtime');
} catch (e) {
  console.error('FAIL: DB init failed:', e.message);
  process.exit(1);
}

try {
  const { resourceGovernor } = require('./app.asar/backend/resourceGovernor');
  const status = resourceGovernor.getStatus();
  console.log('PASS: Resource Governor loaded, mode: ' + status.mode + ', soft budget: ' + status.processCpuBudget + '%');
} catch (e) {
  console.error('FAIL: Governor load failed:', e.message);
  process.exit(1);
}

try {
  const { EmailThreatEngine } = require('./app.asar/backend/emailThreatEngine');
  console.log('PASS: Email Threat Engine loaded inside packaged runtime');
} catch (e) {
  console.error('FAIL: EmailThreatEngine load failed:', e.message);
  process.exit(1);
}

process.exit(0);
`;

const child = spawn(exePath, ['-e', testCode], {
  cwd: resourcesDir,
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1'
  }
});

let stdout = '';
let stderr = '';

child.stdout.on('data', d => stdout += d.toString());
child.stderr.on('data', d => stderr += d.toString());

child.on('close', code => {
  console.log(stdout.trim());
  if (stderr.trim()) console.error(stderr.trim());
  console.log('Packaged runtime test exited with code:', code);
  if (code === 0) {
    console.log('ALL PACKAGED RUNTIME MODULES VERIFIED SUCCESSFULLY!');
  } else {
    process.exit(code);
  }
});
