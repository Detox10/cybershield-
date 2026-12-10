const os = require('os');
const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);
const { resourceGovernor } = require('../backend/resourceGovernor');

function getCpuTickTotals() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const times = cpu.times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function sampleSameInterval(sampleSeconds = 2) {
  // 1. Kick off PowerShell Get-Counter
  const psCmd = `powershell -NoProfile -Command "(Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval ${sampleSeconds} -MaxSamples 1).CounterSamples.CookedValue"`;
  
  // Warm up governor
  resourceGovernor.sampleMetrics();
  const startTicks = getCpuTickTotals();
  const startTime = Date.now();

  const { stdout } = await execAsync(psCmd, { timeout: (sampleSeconds + 15) * 1000 });
  const windowsCounterCpu = Math.round(parseFloat(stdout.trim()));

  const endTime = Date.now();
  const endTicks = getCpuTickTotals();
  const actualDurationMs = endTime - startTime;

  const metrics = resourceGovernor.sampleMetrics();
  const dTotal = endTicks.total - startTicks.total;
  const dIdle = endTicks.idle - startTicks.idle;
  const csCalculated = dTotal > 0 ? Math.round(((dTotal - dIdle) / dTotal) * 100) : 0;

  const discrepancy = Math.abs(csCalculated - windowsCounterCpu);

  return {
    actualDurationMs,
    cyberShieldCalculated: csCalculated,
    windowsCounterCpu,
    discrepancy,
    cyberShieldProcessCpu: metrics.processCpuPercent,
    cyberShieldProcessMemMb: metrics.processMemMb,
    systemMemPercent: metrics.systemMemPercent
  };
}

(async () => {
  console.log('=== CPU ACCURACY: CYBERSHIELD VS WINDOWS GET-COUNTER OVER SAME SAMPLING INTERVAL ===\n');

  for (let i = 1; i <= 3; i++) {
    console.log(`[Sample ${i}] Sampling over 2-second interval...`);
    const res = await sampleSameInterval(2);
    console.log(`  CyberShield Host CPU:     ${res.cyberShieldCalculated}%`);
    console.log(`  Windows Get-Counter CPU:  ${res.windowsCounterCpu}%`);
    console.log(`  Discrepancy:              ${res.discrepancy}%`);
    console.log(`  CyberShield Process Tree: CPU: ${res.cyberShieldProcessCpu}%, Memory: ${res.cyberShieldProcessMemMb} MB`);
    console.log(`  Sampling Duration:        ${res.actualDurationMs} ms\n`);
    await sleep(1000);
  }

  console.log('CPU Accuracy test completed successfully.');
  process.exit(0);
})().catch(err => {
  console.error('Error during CPU accuracy test:', err);
  process.exit(1);
});
