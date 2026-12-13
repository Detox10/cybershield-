const LABS_COMPUTE_POOL_KEY = 'labs_compute_pool_enabled';

function isLabsComputeEnabled(val) {
  return val === '1' || val === 1 || val === true;
}

function evaluateComputePolicyLabsGate({ labsEnabled, payload }) {
  if (!labsEnabled && payload && payload.enabled === true) {
    return {
      allowed: false,
      response: {
        ok: false,
        status: 403,
        error: 'Compute Pool is hidden under Settings -> Labs. Enable it in Labs first.',
      },
    };
  }
  return { allowed: true };
}

function evaluateComputeJobLabsGate({ labsEnabled }) {
  if (!labsEnabled) {
    return {
      allowed: false,
      response: {
        ok: false,
        status: 403,
        error: 'Compute Pool is disabled in Settings -> Labs.',
      },
    };
  }
  return { allowed: true };
}

async function applyLabsComputeToggle({
  persistenceStore,
  computePoolManager,
  enabled,
  onChanged,
} = {}) {
  const nextEnabled = Boolean(enabled);

  if (persistenceStore && typeof persistenceStore.isReady === 'function' && persistenceStore.isReady()) {
    await persistenceStore.setSetting(LABS_COMPUTE_POOL_KEY, nextEnabled ? '1' : '0');
    await persistenceStore
      .appendPolicyAudit({
        itemId: 'labs-compute-pool',
        status: 'ACKNOWLEDGED',
        actionLabel: 'LABS_COMPUTE_POOL_TOGGLED',
        details: { computePoolEnabled: nextEnabled },
      })
      .catch(() => {});
  }

  if (!nextEnabled && computePoolManager && typeof computePoolManager.setPolicy === 'function') {
    computePoolManager.setPolicy({ enabled: false });
  }

  if (typeof onChanged === 'function') {
    try {
      onChanged({ computePoolEnabled: nextEnabled });
    } catch (_) {}
  }

  return {
    ok: true,
    computePoolEnabled: nextEnabled,
  };
}

module.exports = {
  LABS_COMPUTE_POOL_KEY,
  isLabsComputeEnabled,
  evaluateComputePolicyLabsGate,
  evaluateComputeJobLabsGate,
  applyLabsComputeToggle,
};
