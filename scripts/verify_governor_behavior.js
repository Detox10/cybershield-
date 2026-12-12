const assert = require('assert');
const { resourceGovernor } = require('../backend/resourceGovernor');

(async () => {
  console.log('=== VERIFYING RESOURCE GOVERNOR BEHAVIOR ===\n');

  // 1. Initial State
  resourceGovernor.setMode('NORMAL');
  resourceGovernor.setCpuThreshold(70);
  resourceGovernor.setProcessCpuBudget(15);
  resourceGovernor.setMaxConcurrentScans(3);

  let status = resourceGovernor.getStatus();
  console.log('1. Normal Mode initialized:');
  console.log(`   Mode: ${status.mode}, Base CPU interval: ${resourceGovernor.getInterval('cpuRam')}ms, Max scans: ${resourceGovernor.maxConcurrentScans}`);
  assert.strictEqual(status.mode, 'NORMAL');
  assert.strictEqual(resourceGovernor.getInterval('cpuRam'), 2000);
  assert.strictEqual(resourceGovernor.maxConcurrentScans, 3);

  // 2. Scan Concurrency Limits
  console.log('\n2. Testing scan concurrency permits:');
  const p1 = await resourceGovernor.acquireScanPermit(500);
  const p2 = await resourceGovernor.acquireScanPermit(500);
  const p3 = await resourceGovernor.acquireScanPermit(500);
  const p4 = await resourceGovernor.acquireScanPermit(500); // Should timeout/fail after 500ms
  console.log(`   Permit 1 acquired: ${p1.acquired}`);
  console.log(`   Permit 2 acquired: ${p2.acquired}`);
  console.log(`   Permit 3 acquired: ${p3.acquired}`);
  console.log(`   Permit 4 acquired: ${p4.acquired} (Error: ${p4.error})`);
  assert.strictEqual(p1.acquired, true);
  assert.strictEqual(p2.acquired, true);
  assert.strictEqual(p3.acquired, true);
  assert.strictEqual(p4.acquired, false); // Blocked at concurrency limit 3

  p1.release();
  p2.release();
  p3.release();
  assert.strictEqual(resourceGovernor.activeScans, 0);

  // 3. Throttling on Sustained System CPU Overload
  console.log('\n3. Testing overload throttling:');
  resourceGovernor.systemCpuPercent = 85; // Exceeds 70% threshold
  resourceGovernor.evaluateState();
  console.log(`   Sample 1 (85% CPU): isThrottled=${resourceGovernor.isThrottled}, Warning=${resourceGovernor.systemLoadWarning}`);

  resourceGovernor.evaluateState();
  console.log(`   Sample 2 (85% CPU): isThrottled=${resourceGovernor.isThrottled}, Interval=${resourceGovernor.getInterval('cpuRam')}ms`);
  assert.strictEqual(resourceGovernor.isThrottled, true);
  assert.strictEqual(resourceGovernor.systemLoadWarning, true);
  assert.strictEqual(resourceGovernor.getInterval('cpuRam'), 4000); // Throttled interval doubled

  // 4. Hysteresis Recovery
  console.log('\n4. Testing recovery with hysteresis:');
  // Recovery target is Math.max(20, cpuThreshold - 5) = 65%
  resourceGovernor.systemCpuPercent = 50; // Below recovery target
  resourceGovernor.evaluateState();
  console.log(`   Safe sample 1: isThrottled=${resourceGovernor.isThrottled} (Awaiting 3 consecutive samples)`);
  assert.strictEqual(resourceGovernor.isThrottled, true);

  resourceGovernor.evaluateState();
  console.log(`   Safe sample 2: isThrottled=${resourceGovernor.isThrottled} (Awaiting 3 consecutive samples)`);
  assert.strictEqual(resourceGovernor.isThrottled, true);

  resourceGovernor.evaluateState();
  console.log(`   Safe sample 3: isThrottled=${resourceGovernor.isThrottled}, Interval=${resourceGovernor.getInterval('cpuRam')}ms`);
  assert.strictEqual(resourceGovernor.isThrottled, false);
  assert.strictEqual(resourceGovernor.systemLoadWarning, false);
  assert.strictEqual(resourceGovernor.getInterval('cpuRam'), 2000);

  // 5. Operating Modes
  console.log('\n5. Testing Operating Modes:');
  resourceGovernor.setMode('BALANCED');
  console.log(`   BALANCED mode: Base interval=${resourceGovernor.getInterval('cpuRam')}ms, Max scans=${resourceGovernor.maxConcurrentScans}`);
  assert.strictEqual(resourceGovernor.getInterval('cpuRam'), 3000);
  assert.strictEqual(resourceGovernor.maxConcurrentScans, 2);

  resourceGovernor.setMode('LOW_RESOURCE');
  console.log(`   LOW_RESOURCE mode: Base interval=${resourceGovernor.getInterval('cpuRam')}ms, Max scans=${resourceGovernor.maxConcurrentScans}`);
  assert.strictEqual(resourceGovernor.getInterval('cpuRam'), 5000);
  assert.strictEqual(resourceGovernor.maxConcurrentScans, 1);

  // Restore Normal mode
  resourceGovernor.setMode('NORMAL');
  console.log('\nResource Governor behavior verified successfully with PASS!');
  process.exit(0);
})().catch(err => {
  console.error('Governor test error:', err);
  process.exit(1);
});
