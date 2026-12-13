/**
 * What `/api/backends/manage` costs on a busy home. Every gesture on a provider
 * page (a model shown or hidden, a provider switched on or off) writes through
 * this route and reads its list again, so its cost is the wait the person sees.
 * Each backend's usages (agents, routines, pending tasks) are read once per
 * request, not once per backend: the list must not grow slower with every
 * provider installed. Isolated TIMON_HOME, routes on 127.0.0.1:0.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

const HOME = mkdtempSync(join(tmpdir(), 'timon-manage-cost-'));
process.env.TIMON_HOME = HOME;
await import('../../../tests/helpers/paid-license.js');
process.env.TIMON_RESOURCE_GUARD_ENABLED = '0';

const { createDaemonAuthMiddleware } = await import('../http/auth.js');
const { registerRoutes: registerUserRoutes } = await import('../users/routes.js');
const { registerCustomBackendRoutes } = await import('./custom-routes.js');
const { registerProfile } = await import('../../backends/registry.js');
const { dbApi } = await import('../../db.js');
const { SESSION_COOKIE } = await import('../../users/session.js');
{
  const { mountOfficialProviders } = await import('../../../tests/helpers/official-providers.js');
  await mountOfficialProviders();
}

const app = express();
app.use(createDaemonAuthMiddleware({ token: 'witness-daemon-token', required: true }));
app.use(express.json());
registerUserRoutes(app, { setupPolicy: 'free' });
registerCustomBackendRoutes(app);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(() => { server.close(); });

const setup = await fetch(`${base}/api/auth/setup`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'admin@example.com', name: 'Admin', password: 'admin-secret' }),
});
assert.equal(setup.status, 201);
const cookie = setup.headers.getSetCookie().find((line) => line.startsWith(`${SESSION_COOKIE}=`))!.split(';')[0]!;

const AGENTS = 30;
const ROUTINES = 20;
const TASKS = 150;
for (let i = 0; i < AGENTS; i += 1) {
  const directory = join(HOME, 'agents', `agent-${i}`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'config.json'), JSON.stringify({ backend: i % 2 ? 'claude' : 'codex' }));
}
for (let i = 0; i < ROUTINES; i += 1) {
  dbApi.createRoutine({ id: `routine-${i}`, name: `Routine ${i}`, agent_name: `agent-${i % AGENTS}`, prompt: 'test', task_type: 'code', cron_expr: '0 0 * * *', enabled: 1, project: null, next_run_at: null });
}
for (let i = 0; i < TASKS; i += 1) dbApi.createTask(`task-${i}`, `Task ${i}`, `agent-${i % AGENTS}`);
// A task that runs on codex and falls back on claude counts for both.
dbApi.createTask('task-fallback', 'Fallback witness', 'agent-0', { fallbackBackendOverride: 'claude' });

type Row = { id: string; usages: { agents: { id: string }[]; routines: { id: string }[]; tasks: { id: string }[] } };

async function call(method: string, path: string, body?: unknown): Promise<{ ms: number; json: Record<string, unknown> }> {
  const started = performance.now();
  const res = await fetch(`${base}${path}`, {
    method, headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await res.json() as Record<string, unknown>;
  assert.equal(res.status, 200, JSON.stringify(json));
  return { ms: performance.now() - started, json };
}

/** The fastest of a few reads: one slow tick of the machine says nothing about the route. */
async function fastestList(): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) best = Math.min(best, (await call('GET', '/api/backends/manage')).ms);
  return best;
}

test('each backend lists what uses it, read once for the whole list', async () => {
  const backends = (await call('GET', '/api/backends/manage')).json.backends as Row[];
  const usages = (id: string) => backends.find((row) => row.id === id)!.usages;
  assert.equal(usages('claude').agents.length, AGENTS / 2);
  assert.equal(usages('claude').routines.length, ROUTINES / 2);
  assert.equal(usages('claude').tasks.length, TASKS / 2 + 1);
  assert.ok(usages('claude').tasks.some((row) => row.id === 'task-fallback'), 'a fallback counts as a use');
  assert.ok(usages('codex').tasks.some((row) => row.id === 'task-fallback'));
  assert.equal(usages('codex').tasks.length, TASKS / 2 + 1);
});

test('the list costs the same with three times as many backends', async () => {
  await call('GET', '/api/backends/manage');
  const before = await fastestList();
  const count = ((await call('GET', '/api/backends/manage')).json.backends as Row[]).length;
  const disposers = Array.from({ length: count * 2 }, (_, i) => registerProfile(`cost-witness-${i}`, {
    id: `cost-witness-${i}`, dialect: 'claude', label: `Witness ${i}`, models: [], defaultModel: null,
  }));
  try {
    assert.equal(((await call('GET', '/api/backends/manage')).json.backends as Row[]).length, count * 3);
    const after = await fastestList();
    const patch = (await call('PATCH', '/api/backends/manage/claude', { disabled: false })).ms;
    console.log(`[manage] ${count} backends: ${before.toFixed(0)} ms; ${count * 3}: ${after.toFixed(0)} ms; a save ${patch.toFixed(0)} ms`);
    // Read once per backend, the usages made a list of three times the backends three times as slow.
    assert.ok(after < before * 2 + 50, `${count * 3} backends took ${after.toFixed(0)} ms against ${before.toFixed(0)} ms for ${count}`);
  } finally {
    for (const dispose of disposers) dispose();
  }
});
