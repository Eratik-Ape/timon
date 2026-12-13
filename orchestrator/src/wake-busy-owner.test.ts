/**
 * A parent whose long turn is busy (e.g. looping `mission_wait` on its helpers)
 * keeps its returns: the wake never forks a second mission of the same agent
 * next to a live owner, however many sweeps go by. Once the turn ends, the
 * deferred return lands IN the parent (issue #428).
 *
 * Deferrals are retried about once a second here, so 21+ of them (MAX_ROUTE_DEFERRALS)
 * take about 23 seconds.
 */
import './test-home.js';
import '../tests/helpers/paid-license.js';
import '../tests/helpers/no-load-gate.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { randomUUID } from 'node:crypto';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

process.env.TIMON_RESOURCE_GUARD_ENABLED = '0';
process.env.TIMON_WAKE_SWEEP_MS = '100';
const { getHost } = await import('./host/index.js');
await import('../tests/helpers/claude-provider.js');

const { spawnAgent, upsertAgent, getTurnState } = await import('./agent.js');
const { dbApi } = await import('./db.js');
const { startWake } = await import('./wake.js');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await sleep(20);
  }
}

test('a return for a live parent in an active turn is never forked into a wake mission', { timeout: 60000 }, async () => {
  for (const name of ['busy.main', 'busy.helper']) upsertAgent({ name, system_prompt: 'Test agent.',
    config: { cwd: process.env.TIMON_HOME, backend: 'claude', skills: [], mcp_servers: [], memory_scope: 'NONE' } });
  const host = getHost();
  const original = host.spawn;
  const children = new Map<string, ChildProcessWithoutNullStreams>();
  host.spawn = ((_cmd, _args, options) => {
    const child = new EventEmitter() as ChildProcessWithoutNullStreams;
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.pid = 4245;
    child.kill = () => { child.emit('exit', 0); child.emit('close', 0); return true; };
    children.set(String(options?.env?.TIMON_MISSION_ID), child);
    return child;
  }) as typeof host.spawn;
  let stop: (() => void) | undefined;
  try {
    const parent = await spawnAgent('busy.main', 'Spawn helpers and wait for them.');
    assert.equal(getTurnState(parent)?.turnActive, true, 'the parent turn is active');
    const helper = randomUUID();
    dbApi.createMission(helper, 'busy.helper', 'help', { channel: 'dispatcher' });
    dbApi.setMissionLineage(helper, { parentMissionId: parent, parentAgent: 'busy.main', taskId: null });
    stop = startWake();
    const ret = dbApi.enqueueMessage({ id: randomUUID(), fromMission: helper, fromAgent: 'busy.helper',
      toAgent: 'busy.main', toMission: parent, kind: 'notification',
      payload: JSON.stringify({ kind: 'mission_complete', mission_id: helper, agent: 'busy.helper', status: 'completed' }) });

    // Past MAX_ROUTE_DEFERRALS sweeps: the old fallback would have forked by now.
    await sleep(23000);
    assert.equal(dbApi.listMissions(50, ['busy.main']).length, 1, 'no second mission of the parent agent');
    assert.equal(dbApi.getMessage(ret.id)?.status, 'pending', 'the return waits for the turn to end');

    // The turn ends: the return is delivered into the parent itself.
    children.get(parent)!.stdout.emit('data', Buffer.from(JSON.stringify({
      type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: 's-busy' }) + '\n'));
    await until(() => dbApi.getMessage(ret.id)?.status === 'picked', 'the return to be delivered');
    assert.equal(dbApi.listMissions(50, ['busy.main']).length, 1, 'delivered in place, not in a new mission');
  } finally {
    stop?.();
    for (const child of children.values()) child.kill();
    host.spawn = original;
  }
});
