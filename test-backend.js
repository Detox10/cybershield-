const { getStats, getProcesses, getNetworkConnections } = require('./backend/telemetry');
const { runDiagnostics } = require('./backend/diagnostics');
const crypto = require('crypto');
const fs = require('fs');

async function verify() {
  console.log("=== VERIFYING TELEMETRY ===");
  const stats = await getStats();
  console.log("CPU Model:", stats.cpu.model);
  console.log("Memory Usage %:", stats.memory.usagePercent);
  
  console.log("\n=== VERIFYING PROCESSES ===");
  const procs = await getProcesses();
  console.log(`Found ${procs.length} processes`);
  if (procs.length > 0) {
    console.log("Sample process:", procs[0].name, "CPU:", procs[0].cpu, "Mem MB:", procs[0].memoryMb);
  }

  console.log("\n=== VERIFYING NETWORK ===");
  const net = await getNetworkConnections();
  console.log(`Found ${net.length} ESTABLISHED connections`);
  if (net.length > 0) {
    console.log("Sample connection:", net[0]);
  }

  console.log("\n=== VERIFYING DIAGNOSTICS ===");
  const diag = await runDiagnostics();
  console.log("Security Score:", diag.score);
  console.log("Defender RealTime:", diag.defender.realTime);
  console.log("Secure Boot:", diag.secureBoot);

  console.log("\n=== VERIFYING FILE HASHING ===");
  fs.writeFileSync('test-hash-file.txt', 'cybershield testing payload');
  const hash = crypto.createHash('sha256');
  const fileBuffer = fs.readFileSync('test-hash-file.txt');
  hash.update(fileBuffer);
  console.log("SHA-256 for 'test-hash-file.txt':", hash.digest('hex'));
}

verify().catch(console.error);
