const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getStats, getProcesses, getNetworkConnections } = require('../backend/telemetry');
const { resourceGovernor } = require('../backend/resourceGovernor');

function getHostCpuSample() {
  const cpus = os.cpus();
  let total = 0;
  let idle = 0;
  for (const cpu of cpus) {
    for (const type in cpu.times) {
      total += cpu.times[type];
    }
    idle += cpu.times.idle;
  }
  return { total, idle };
}

async function measureWindow(durationMs, workloadFn = null) {
  const startProcUsage = process.cpuUsage();
  const startHostCpu = getHostCpuSample();
  const startTime = Date.now();
  
  let loopRunning = true;
  let workloadPromise = null;
  
  if (workloadFn) {
    workloadPromise = (async () => {
      while (loopRunning) {
        await workloadFn();
      }
    })();
  }

  await new Promise(r => setTimeout(r, durationMs));
  loopRunning = false;
  if (workloadPromise) await workloadPromise;

  const elapsedMs = Date.now() - startTime;
  const endProcUsage = process.cpuUsage(startProcUsage);
  const endHostCpu = getHostCpuSample();

  const coreCount = os.cpus().length || 1;
  const procCpuPercent = ((endProcUsage.user + endProcUsage.system) / (elapsedMs * 1000 * coreCount)) * 100;

  const totalDelta = endHostCpu.total - startHostCpu.total;
  const idleDelta = endHostCpu.idle - startHostCpu.idle;
  const hostCpuPercent = totalDelta > 0 ? ((totalDelta - idleDelta) / totalDelta) * 100 : 0;

  const memMb = process.memoryUsage().rss / (1024 * 1024);

  return {
    elapsedMs,
    hostCpuPercent: parseFloat(hostCpuPercent.toFixed(2)),
    procCpuPercent: parseFloat(procCpuPercent.toFixed(2)),
    procMemMb: parseFloat(memMb.toFixed(1))
  };
}

async function runProfilingSuite() {
  console.log('===============================================================');
  console.log('  CYBERSHIELD CPU PROFILING & RESOURCE GOVERNOR VERIFICATION');
  console.log('===============================================================\n');

  // 1. Idle baseline
  console.log('>>> [1] MEASURING IDLE BASELINE (3-second window)...');
  const idleMetrics = await measureWindow(3000);
  console.log(`  - Host Total CPU:        ${idleMetrics.hostCpuPercent}%`);
  console.log(`  - CyberShield Process:   ${idleMetrics.procCpuPercent}%`);
  console.log(`  - CyberShield RSS RAM:   ${idleMetrics.procMemMb} MB`);

  // 2. Normal telemetry polling simulation
  console.log('\n>>> [2] MEASURING NORMAL DASHBOARD TELEMETRY LOAD (4-second window)...');
  let pollCount = 0;
  const normalMetrics = await measureWindow(4000, async () => {
    // Simulate 3 concurrent frontend views polling getStats
    await Promise.all([
      getStats(),
      getStats(),
      getStats()
    ]);
    pollCount += 3;
    await new Promise(r => setTimeout(r, 500));
  });
  console.log(`  - Telemetry Requests:    ${pollCount} calls served`);
  console.log(`  - Host Total CPU:        ${normalMetrics.hostCpuPercent}%`);
  console.log(`  - CyberShield Process:   ${normalMetrics.procCpuPercent}%`);
  console.log(`  - CyberShield RSS RAM:   ${normalMetrics.procMemMb} MB`);

  // 3. Controlled File Scanning Operation
  console.log('\n>>> [3] MEASURING CONTROLLED FILE SCAN WORKLOAD (4-second window)...');
  // Create temporary test files for scanning
  const testDir = path.join(__dirname, 'temp_bench_files');
  if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(path.join(testDir, `sample_${i}.dat`), crypto.randomBytes(512 * 1024));
  }

  let scansCompleted = 0;
  const scanMetrics = await measureWindow(4000, async () => {
    const permit = await resourceGovernor.acquireScanPermit();
    if (permit.acquired) {
      try {
        const fileIdx = scansCompleted % 5;
        const filePath = path.join(testDir, `sample_${fileIdx}.dat`);
        const buf = fs.readFileSync(filePath);
        crypto.createHash('sha256').update(buf).digest('hex');
        scansCompleted++;
      } finally {
        permit.release();
      }
    }
    await new Promise(r => setTimeout(r, 100));
  });
  console.log(`  - Scans Completed:       ${scansCompleted} files hashed`);
  console.log(`  - Host Total CPU:        ${scanMetrics.hostCpuPercent}%`);
  console.log(`  - CyberShield Process:   ${scanMetrics.procCpuPercent}%`);
  console.log(`  - CyberShield RSS RAM:   ${scanMetrics.procMemMb} MB`);

  // Cleanup test files
  try {
    for (let i = 0; i < 5; i++) {
      fs.unlinkSync(path.join(testDir, `sample_${i}.dat`));
    }
    fs.rmdirSync(testDir);
  } catch (_) {}

  // 4. Resource Governor Activation & Recovery Under Controlled Workload
  console.log('\n>>> [4] TESTING RESOURCE GOVERNOR ACTIVATION & RECOVERY...');
  const initialThreshold = resourceGovernor.getCpuThreshold();
  console.log(`  - Initial CPU threshold: ${initialThreshold}%`);
  
  // Set threshold low (e.g. 10%) so current system CPU triggers sustained overload
  resourceGovernor.setCpuThreshold(10);
  console.log('  - Configured threshold temporarily set to 10%');
  
  // Sample 2 cycles to simulate sustained load
  resourceGovernor.sampleMetrics();
  await new Promise(r => setTimeout(r, 600));
  resourceGovernor.sampleMetrics();
  
  const throttledStatus = resourceGovernor.getStatus();
  console.log(`  - Governor Active:       ${throttledStatus.isThrottled}`);
  console.log(`  - System Load Warning:   ${throttledStatus.systemLoadWarning}`);
  console.log(`  - Reason Recorded:       "${throttledStatus.throttleReason}"`);
  console.log(`  - Max Concurrent Scans:  ${throttledStatus.maxConcurrentScans}`);

  if (!throttledStatus.isThrottled || !throttledStatus.systemLoadWarning) {
    throw new Error('Resource Governor failed to activate under controlled threshold condition!');
  }

  // Restore threshold back to 70% and sample to trigger recovery
  resourceGovernor.setCpuThreshold(70);
  console.log('\n  - Restoring threshold to 70% (normal)...');
  resourceGovernor.sampleMetrics();
  await new Promise(r => setTimeout(r, 600));
  resourceGovernor.sampleMetrics();

  const recoveredStatus = resourceGovernor.getStatus();
  console.log(`  - Governor Active:       ${recoveredStatus.isThrottled}`);
  console.log(`  - System Load Warning:   ${recoveredStatus.systemLoadWarning}`);
  console.log(`  - Max Concurrent Scans:  ${recoveredStatus.maxConcurrentScans}`);

  if (recoveredStatus.isThrottled) {
    throw new Error('Resource Governor failed to recover after threshold restoration!');
  }

  console.log('\n===============================================================');
  console.log('  SUMMARY OF PROFILED CPU MEASUREMENTS');
  console.log('===============================================================');
  console.log(`Idle Baseline:          Host CPU = ${idleMetrics.hostCpuPercent}%, CyberShield Process = ${idleMetrics.procCpuPercent}%`);
  console.log(`Normal Dashboard Poll:  Host CPU = ${normalMetrics.hostCpuPercent}%, CyberShield Process = ${normalMetrics.procCpuPercent}%`);
  console.log(`Controlled File Scan:   Host CPU = ${scanMetrics.hostCpuPercent}%, CyberShield Process = ${scanMetrics.procCpuPercent}%`);
  console.log(`Resource Governor Test: PASS (Activation + Recovery verified)`);
  console.log('===============================================================');
}

runProfilingSuite().catch(err => {
  console.error('Profiling suite failed:', err);
  process.exit(1);
});
