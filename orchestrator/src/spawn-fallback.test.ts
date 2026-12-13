/**
 * #434: a fresh mission launched through the spawn route while its backend is
 * cooling down goes to the configured fallback; explicit overrides and a
 * missing fallback keep the old behaviour.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

process.env.TIMON_HOME = mkdtempSync(join(tmpdir(), 'timon-spawn-fallback-test-'));
process.env.TIMON_FALLBACK_ENABLED = '1';
process.env.TIMON_FALLBACK_BACKEND = 'codex';
process.env.TIMON_FALLBACK_MODEL = '';
process.env.TIMON_FALLBACK_COOLDOWN_MS = '3600000';

const { mountOfficialProviders, stubCliBinaries } = await import('../tests/helpers/official-providers.js');
await stubCliBinaries('grok');
await mountOfficialProviders();
const { noteBackendRateLimit, clearBackendCooldown } = await import('./backend-fallback.js');
const { setBackendBinaryAvailabilityForTest } = await import('./backends/binary-check.js');
setBackendBinaryAvailabilityForTest(() => true);
const { dbApi } = await import('./db.js');
const { spawnFallbackTarget } = await import('./http-helpers.js');

const dry = () => noteBackendRateLimit('claude', {
  kind: 'rate_limit', window: 'five_hour', resetsAt: Date.now() + 3600_000, source: 'event', pending: false,
});

test('a spawn on a cooling-down backend is redirected to the fallback', async () => {
  clearBackendCooldown('claude'); clearBackendCooldown('codex');
  dry();
  const target = await spawnFallbackTarget({}, { backend: 'claude' }, null);
  assert.equal(target?.backend, 'codex');
});

test('an explicit backend or model from the caller is never redirected', async () => {
  clearBackendCooldown('claude'); clearBackendCooldown('codex');
  dry();
  assert.equal(await spawnFallbackTarget({ backend_override: 'claude' }, { backend: 'claude' }, null), null);
  assert.equal(await spawnFallbackTarget({ model_override: 'opus' }, { backend: 'claude' }, null), null);
});

test('with a healthy backend, nothing changes', async () => {
  clearBackendCooldown('claude'); clearBackendCooldown('codex');
  assert.equal(await spawnFallbackTarget({}, { backend: 'claude' }, null), null);
});

test('a series rule set to none (no fallback): the spawn is left as it is', async () => {
  clearBackendCooldown('claude'); clearBackendCooldown('codex');
  dry();
  const pilot = randomUUID();
  dbApi.createMission(pilot, 'a.main', 'pilot');
  dbApi.createTask(randomUUID(), 'work', 'a.coder', { creatorMissionId: pilot, type: 'code' });
  const seriesId = dbApi.seriesIdForMission(pilot)!;
  dbApi.setSeriesFallback(seriesId, 'orchestrator', null, null);
  const body = { source_meta: { parent_mission_id: pilot } };
  assert.equal(await spawnFallbackTarget(body, { backend: 'claude' }, null), null);
});
