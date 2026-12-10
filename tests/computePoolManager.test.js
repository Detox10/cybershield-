const assert = require('assert');
const crypto = require('crypto');
const { ComputePoolManager, ALLOWED_COMPUTE_WORKLOADS } = require('../backend/computePoolManager');

async function runTests() {
  console.log('--- CyberShield Opt-In Bounded Compute Pool Test Suite ---');

  const mockGovernor = {
    mode: 'NORMAL',
    isThrottled: false,
    throttleReason: ''
  };

  const manager = new ComputePoolManager({
    governor: mockGovernor,
    minTimeoutMs: 5
  });

  // 1. Default policy is OFF (enabled: false) & honest GPU status & disabled submit rejected
  const initialState = manager.getState();
  assert.strictEqual(initialState.policy.enabled, false);
  assert.strictEqual(initialState.poolStatus, 'DISABLED');
  assert.strictEqual(initialState.capabilities.gpu.available, false);
  assert.strictEqual(initialState.capabilities.gpu.label, 'GPU COMPUTE UNAVAILABLE');
  assert.ok(initialState.capabilities.logicalCores >= 1);

  const disabledSubmit = manager.submitJob({
    workloadType: 'SHA256_BATCH_VERIFY',
    items: [{ id: '1', data: 'hello' }]
  });
  assert.strictEqual(disabledSubmit.ok, false);
  assert.strictEqual(disabledSubmit.status, 403);
  console.log('✓ Test 1 Passed: Default policy OFF (disabled submit -> 403) and honest GPU status verified');

  // 2. Non-allowlisted workload types rejected
  assert.strictEqual(ALLOWED_COMPUTE_WORKLOADS.has('ARBITRARY_SCRIPT'), false);
  manager.setPolicy({ enabled: true, paused: false, maxCpuPercent: 60, maxConcurrentJobs: 2 });

  for (const badType of ['ARBITRARY_SCRIPT', 'CRYPTO_MINE', 'EVAL_JS']) {
    const res = manager.submitJob({
      workloadType: badType,
      items: [{ id: 'x', data: 'test' }]
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.status, 400);
  }
  console.log('✓ Test 2 Passed: Non-allowlisted workload types (ARBITRARY_SCRIPT, CRYPTO_MINE) rejected (400)');

  // 3. Execute SHA256_BATCH_VERIFY and ENTROPY_INDICATOR_SCAN in worker_threads
  const knownText = 'cybershield-verified-input';
  const expectedDigest = crypto.createHash('sha256').update(knownText, 'utf8').digest('hex');

  const shaSubmit = manager.submitJob({
    workloadType: 'SHA256_BATCH_VERIFY',
    items: [
      { id: 'match-1', data: knownText, expectedHash: expectedDigest },
      { id: 'mismatch-2', data: 'different-text', expectedHash: expectedDigest }
    ]
  });
  assert.strictEqual(shaSubmit.ok, true);
  const shaDone = await manager.waitForJob(shaSubmit.jobId);
  assert.strictEqual(shaDone.status, 'COMPLETED', shaDone.error || 'Expected COMPLETED');
  assert.strictEqual(shaDone.digestVerified, true);
  assert.ok(/^[a-f0-9]{64}$/.test(shaDone.batchDigest));
  assert.strictEqual(shaDone.result.matchedCount, 1);
  assert.strictEqual(shaDone.result.mismatchedCount, 1);
  assert.strictEqual(shaDone.result.items[0].sha256, expectedDigest);

  // Entropy scan: predictable low-entropy text vs 512 bytes random hex
  const randomHex = crypto.randomBytes(512).toString('hex');
  const entropySubmit = manager.submitJob({
    workloadType: 'ENTROPY_INDICATOR_SCAN',
    items: [
      { id: 'low-ent', data: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', encoding: 'utf8' },
      { id: 'high-ent', data: randomHex, encoding: 'hex' }
    ]
  });
  assert.strictEqual(entropySubmit.ok, true);
  const entropyDone = await manager.waitForJob(entropySubmit.jobId);
  assert.strictEqual(entropyDone.status, 'COMPLETED', entropyDone.error || 'Expected COMPLETED');
  assert.strictEqual(entropyDone.result.flaggedCount, 1);
  assert.strictEqual(entropyDone.result.items[0].highEntropy, false);
  assert.strictEqual(entropyDone.result.items[1].highEntropy, true);
  assert.ok(entropyDone.result.items[1].entropy >= 7.2);
  console.log('✓ Test 3 Passed: worker_threads executed SHA256_BATCH_VERIFY and ENTROPY_INDICATOR_SCAN with verified digests');

  // 4. Hard timeout enforcement & Emergency Stop worker termination
  const timeoutItems = Array.from({ length: 40 }, (_, i) => ({
    id: `t-${i}`,
    data: `payload-${i}-${'x'.repeat(256)}`
  }));
  const timeoutSubmit = manager.submitJob({
    workloadType: 'SHA256_BATCH_VERIFY',
    items: timeoutItems,
    timeoutMs: 5
  });
  assert.strictEqual(timeoutSubmit.ok, true);
  const timeoutDone = await manager.waitForJob(timeoutSubmit.jobId);
  assert.strictEqual(timeoutDone.status, 'TIMED_OUT');
  assert.strictEqual(manager.getState().stats.activeWorkers, 0);

  const stopSubmit = manager.submitJob({
    workloadType: 'SHA256_BATCH_VERIFY',
    items: timeoutItems,
    timeoutMs: 10000
  });
  assert.strictEqual(stopSubmit.ok, true);
  const stopRes = manager.emergencyStop();
  assert.strictEqual(stopRes.ok, true);
  assert.ok(stopRes.terminatedCount >= 1);
  assert.strictEqual(stopRes.state.policy.paused, true);
  assert.strictEqual(stopRes.state.stats.activeWorkers, 0);
  const stoppedJob = await manager.waitForJob(stopSubmit.jobId);
  assert.strictEqual(stoppedJob.status, 'CANCELLED');
  console.log('✓ Test 4 Passed: Worker timeout (TIMED_OUT) and emergencyStop() (CANCELLED) terminated threads cleanly');

  // 5. Resource Governor throttle blocks new compute jobs
  manager.setPolicy({ enabled: true, paused: false });
  mockGovernor.isThrottled = true;
  mockGovernor.throttleReason = 'Host CPU usage 91% exceeded 70% threshold';

  const throttledSubmit = manager.submitJob({
    workloadType: 'SHA256_BATCH_VERIFY',
    items: [{ id: 'g1', data: 'blocked' }]
  });
  assert.strictEqual(throttledSubmit.ok, false);
  assert.strictEqual(throttledSubmit.status, 429);
  assert.strictEqual(manager.getState().poolStatus, 'THROTTLED');
  console.log('✓ Test 5 Passed: Resource Governor throttle blocked compute job submission (429)');

  console.log('\nALL 5 BOUNDED COMPUTE POOL TESTS PASSED');
}

runTests().catch((err) => {
  console.error('❌ Compute Pool test failed:', err);
  process.exit(1);
});
