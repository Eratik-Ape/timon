/**
 * Project usage (issue #87): the aggregation of `result.usage` per backend and
 * account, Codex's session-cumulative counters turned into per-turn deltas, the
 * period filter, and the route (anonymous callers refused). Isolated TIMON_HOME,
 * real auth middleware, witness on :0.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

process.env.TIMON_HOME = mkdtempSync(join(tmpdir(), 'timon-project-usage-'));
await import('../../../tests/helpers/paid-license.js');
process.env.TIMON_RESOURCE_GUARD_ENABLED = '0';
const TOKEN = 'witness-daemon-token';
writeFileSync(join(process.env.TIMON_HOME, 'daemon-token'), TOKEN, { encoding: 'utf8', mode: 0o600 });

const { createDaemonAuthMiddleware } = await import('../http/auth.js');
const { registerProjectUsageRoutes } = await import('./usage-routes.js');
const { createProject } = await import('../../projects.js');
const { db, dbApi } = await import('../../db.js');
const { foldMissionUsage, projectUsage } = await import('../../project-usage.js');
type Tokens = ReturnType<typeof projectUsage>['total'];

const app = express();
app.use(createDaemonAuthMiddleware({ token: TOKEN, required: true }));
app.use(express.json());
registerProjectUsageRoutes(app);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(() => { server.close(); });

const DAY = 86_400_000;
const NOW = Date.now();

const c = (input: number, output: number, cacheRead = 0, cacheCreation = 0) =>
  ({ input, output, cacheRead, cacheCreation });
const res = (at: number, usage: ReturnType<typeof c> | null) => ({ kind: 'result' as const, at, usage });
/** A result marked `usage_scope: 'session'`, as the Codex provider writes it. */
const cum = (at: number, usage: ReturnType<typeof c>) => ({ kind: 'result' as const, at, usage, cumulative: true });

test('per-turn backends are summed, the cache is kept apart', () => {
  const into = new Map<string, Tokens>();
  foldMissionUsage('claude', [res(NOW - 3, c(100, 10, 5000, 300)), res(NOW - 2, c(50, 20, 6000, 0))], 0, NOW, into);
  assert.deepEqual(into.get('claude'), {
    input_tokens: 150, output_tokens: 30, cache_read_tokens: 11000, cache_creation_tokens: 300, turns: 2,
  });
});

test('a Codex session reports cumulative counters: the turns are their differences', () => {
  const into = new Map<string, Tokens>();
  // 1000, 2500, 2600 cumulative = 1000 + 1500 + 100 of their own.
  foldMissionUsage('codex', [
    cum(NOW - 3, c(1000, 100, 400)), cum(NOW - 2, c(2500, 250, 1200)), cum(NOW - 1, c(2600, 260, 1300)),
  ], 0, NOW, into);
  assert.deepEqual(into.get('codex'), {
    input_tokens: 2600, output_tokens: 260, cache_read_tokens: 1300, cache_creation_tokens: 0, turns: 3,
  });
});

test('a Codex counter that goes down is a new session: its value is the turn', () => {
  const into = new Map<string, Tokens>();
  foldMissionUsage('codex', [cum(NOW - 3, c(5000, 500)), cum(NOW - 2, c(800, 80))], 0, NOW, into);
  assert.equal(into.get('codex')?.input_tokens, 5800);
});

test('the result before the period is the baseline of the first one inside it', () => {
  const into = new Map<string, Tokens>();
  foldMissionUsage('codex', [cum(NOW - 10 * DAY, c(9000, 900)), cum(NOW - DAY, c(9500, 950))], NOW - 7 * DAY, NOW, into);
  assert.equal(into.get('codex')?.input_tokens, 500);
  assert.equal(into.get('codex')?.turns, 1);
});

test('a backend switch moves the next turns to the new instance and restarts the session', () => {
  const into = new Map<string, Tokens>();
  foldMissionUsage('claude@acc1', [
    res(NOW - 4, c(100, 10)),
    { kind: 'switch', backend: 'codex' },
    cum(NOW - 3, c(7000, 70)),
    cum(NOW - 2, c(7500, 90)),
  ], 0, NOW, into);
  assert.equal(into.get('claude@acc1')?.input_tokens, 100);
  assert.equal(into.get('codex')?.input_tokens, 7500);
});

test('an unmarked result is a turn of its own, whatever the backend', () => {
  const into = new Map<string, Tokens>();
  foldMissionUsage('codex', [res(NOW - 3, c(1000, 100)), res(NOW - 2, c(2500, 250))], 0, NOW, into);
  assert.equal(into.get('codex')?.input_tokens, 3500);
});

test('a result with no usage counts nothing', () => {
  const into = new Map<string, Tokens>();
  foldMissionUsage('claude', [res(NOW - 1, null)], 0, NOW, into);
  assert.equal(into.size, 0);
});

createProject('lib', { name: 'Library' });
createProject('other', { name: 'Other' });

function mission(id: string, project: string, backend: string, usages: { at: number; backend?: string; scope?: string; tokens: Record<string, number> }[]): void {
  dbApi.createTask(`task-${id}`, `t ${id}`, 'worker', { project });
  dbApi.createMission(id, 'worker', 'work');
  db.prepare(`UPDATE missions SET task_id = ?, backend_override = ? WHERE id = ?`).run(`task-${id}`, backend, id);
  for (const u of usages) {
    const row = dbApi.insertEvent(id, 'result', { type: 'result', usage: u.tokens, ...(u.scope ? { usage_scope: u.scope } : {}) });
    db.prepare(`UPDATE events SET timestamp = ? WHERE id = ?`).run(u.at, row.id);
  }
}

mission('m-claude', 'lib', 'claude', [
  { at: NOW - 10 * DAY, tokens: { input_tokens: 999, output_tokens: 999 } },
  { at: NOW - DAY, tokens: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 4000 } },
]);
mission('m-codex', 'lib', 'codex', [
  { at: NOW - 2 * DAY, scope: 'session', tokens: { input_tokens: 1000, output_tokens: 100 } },
  { at: NOW - DAY, scope: 'session', tokens: { input_tokens: 1800, output_tokens: 150 } },
]);
mission('m-other', 'other', 'claude', [{ at: NOW - DAY, tokens: { input_tokens: 5, output_tokens: 5 } }]);

test('projectUsage aggregates per backend over the period and only for the project', () => {
  const usage = projectUsage('lib', NOW - 7 * DAY, NOW);
  assert.deepEqual(usage.rows.map((r) => [r.backend, r.input_tokens, r.output_tokens, r.cache_read_tokens]), [
    ['codex', 1800, 150, 0],
    ['claude', 100, 10, 4000],
  ]);
  assert.equal(usage.total.input_tokens, 1900);
  assert.equal(usage.total.turns, 3);
});

test('a longer period reaches the older turn', () => {
  const usage = projectUsage('lib', NOW - 30 * DAY, NOW);
  assert.equal(usage.rows.find((r) => r.backend === 'claude')?.input_tokens, 1099);
});

async function call(path: string, bearer?: string) {
  const r = await fetch(`${base}${path}`, { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} });
  return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, any> };
}

test('the route refuses an anonymous caller and a wrong token', async () => {
  assert.equal((await call('/api/projects/lib/usage')).status, 401);
  assert.equal((await call('/api/projects/lib/usage', 'wrong')).status, 401);
});

test('the route serves the figure, 7 days by default, and honours since', async () => {
  const week = await call('/api/projects/lib/usage', TOKEN);
  assert.equal(week.status, 200);
  assert.equal(week.json.total.input_tokens, 1900);
  const long = await call('/api/projects/lib/usage?since=30d', TOKEN);
  assert.equal(long.json.total.input_tokens, 2899);
  const short = await call('/api/projects/lib/usage?since=12h', TOKEN);
  assert.equal(short.json.rows.length, 0);
});

test('an unknown project is 404, an unreadable period is 400', async () => {
  assert.equal((await call('/api/projects/nope/usage', TOKEN)).status, 404);
  assert.equal((await call('/api/projects/lib/usage?since=lately', TOKEN)).status, 400);
});
