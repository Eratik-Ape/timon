/**
 * Allowing an installed plugin to start missions from its sheet, through the
 * one route that writes the operator's plugin grants (`/api/plugins/-/policy/:id`)
 * and its withdrawal (`/api/plugins/-/rights/:id/withdraw`): only a superadmin
 * signed in to the app reads or writes it — never anonymous, a non-superadmin, the
 * daemon token, a mission token or a plugin's own token, so a plugin cannot
 * approve itself; the write lands in `timon.config.json` AND in the live policy,
 * so the next spawn goes through without a restart; `spawn.denied` wins.
 */
import { createTestAccount } from '../../../tests/helpers/accounts.js';
import '../../test-home.js';
import '../../../tests/helpers/paid-license.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { dirname } from 'node:path';
import express from 'express';
import type { RequestAuth } from '../../users/identity.js';
import type { PluginLoader, PluginStatus } from '../../plugins/loader.js';

const { db, dbApi } = await import('../../db.js');
const { createDaemonAuthMiddleware } = await import('../http/auth.js');
const { createBodyParser } = await import('../../kernel/body-parser.js');
const { registerRoutes } = await import('./routes.js');
const { attachPluginLoader } = await import('../../plugins/runtime.js');
const { CONFIG_FILE, config, loadConfig, setConfig } = await import('../../config/load.js');
const { assertSpawnApproved, resetPluginPolicyState, setPluginSpawnStanding, PluginPolicyError } = await import('../../plugins/policy.js');

const { pluginSpawnApprover } = await import('../../plugins/spawn-approver.js');
const recordedApprover = (id: string): string | null =>
  (db.prepare('SELECT user_id FROM plugin_spawn_approvers WHERE plugin_id = ?').get(id) as { user_id: string } | undefined)?.user_id ?? null;

const DAEMON = 'daemon-spawn-token';
const SPAWN = { kind: 'missions:spawn' };
function user(name: string, superadmin: boolean) {
  const id = randomUUID();
  return createTestAccount(dbApi, { id, email: `${name}-${id}@example.test`, name, passwordHash: 'x', isSuperadmin: superadmin });
}
const admin = user('admin', true);
const bob = user('bob', false);
const IDENTITIES: Record<string, RequestAuth> = {
  admin: { kind: 'session', user: admin, isSuperadmin: true },
  bob: { kind: 'session', user: bob, isSuperadmin: false, permissions: ['plugins:manage'] },
  mission: { kind: 'api-token', user: admin, isSuperadmin: true, missionId: 'm-1' },
  // A plugin job's own token: what a plugin holds when it calls the daemon.
  plugin: { kind: 'api-token', user: null, isSuperadmin: true, actorId: 'plugin:acme-bot', permissions: ['missions:spawn', 'plugins:manage'] },
};

function status(id: string, permissions: string[], signed = false): PluginStatus {
  return {
    id, pkg: `@acme/${id}`, dir: '/nowhere', version: '1.0.0', state: 'active', reason: null, error: null, client: false,
    signed, signature: null,
    manifest: { id, permissions } as unknown as PluginStatus['manifest'],
  };
}
const PLUGINS: PluginStatus[] = [
  status('acme-bot', ['missions:spawn']),
  status('acme-reader', ['storage']),
  status('acme-signed', ['missions:spawn'], true),
  status('acme-refused', ['missions:spawn']),
];

const app = express();
attachPluginLoader(app, { list: () => PLUGINS } as unknown as PluginLoader);
app.use((req, res, next) => {
  const as = req.header('x-test-as');
  if (as && IDENTITIES[as]) { req.auth = IDENTITIES[as]; next(); return; }
  createDaemonAuthMiddleware({ token: DAEMON, required: true })(req, res, next);
});
app.use(createBodyParser());
registerRoutes(app);
const server: Server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// The operator refused one id by hand, in the file only.
mkdirSync(dirname(CONFIG_FILE), { recursive: true });
writeFileSync(CONFIG_FILE, JSON.stringify({ pluginPolicy: { spawn: { denied: ['acme-refused'] } } }));
const saved = config();
setConfig(loadConfig(CONFIG_FILE, { readonly: true }));
setConfig({ ...config(), pluginPolicy: { ...config().pluginPolicy, spawn: { ...config().pluginPolicy.spawn, denied: [] } } });
test.after(() => { server.closeAllConnections(); server.close(); setConfig(saved); resetPluginPolicyState(); });

type Caller = 'admin' | 'bob' | 'mission' | 'plugin' | 'second' | 'daemon' | null;
async function call(path: string, body?: unknown, as: Caller = 'admin') {
  const headers: Record<string, string> = {};
  if (as === 'daemon') headers.authorization = `Bearer ${DAEMON}`;
  else if (as) headers['x-test-as'] = as;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json() as Record<string, unknown> };
}
const allow = (id: string, body: unknown = SPAWN, as: Caller = 'admin') => call(`/api/plugins/-/policy/${id}`, body, as);
const withdraw = (id: string, as: Caller = 'admin') => call(`/api/plugins/-/rights/${id}/withdraw`, SPAWN, as);
async function spawnRight(id: string): Promise<Record<string, unknown> | undefined> {
  const res = await call(`/api/plugins/-/rights/${id}`);
  assert.equal(res.status, 200);
  return (res.json.rights as Array<Record<string, unknown>>).find((right) => (right.scope as { kind: string }).kind === 'missions:spawn');
}
const approvedOnDisk = (): string[] => (!existsSync(CONFIG_FILE) ? []
  : (JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) as { pluginPolicy?: { spawn?: { approved?: string[] } } }).pluginPolicy?.spawn?.approved ?? []);

test('anonymous is refused on reading, allowing and withdrawing (401)', async () => {
  assert.equal((await call('/api/plugins/-/rights/acme-bot', undefined, null)).status, 401);
  assert.equal((await allow('acme-bot', SPAWN, null)).status, 401);
  assert.equal((await withdraw('acme-bot', null)).status, 401);
  assert.deepEqual(approvedOnDisk(), []);
  assert.equal(recordedApprover('acme-bot'), null);
});

test('a non-superadmin session is refused (403), even with plugins:manage', async () => {
  assert.equal((await call('/api/plugins/-/rights/acme-bot', undefined, 'bob')).status, 403);
  assert.equal((await allow('acme-bot', SPAWN, 'bob')).status, 403);
  assert.equal((await withdraw('acme-bot', 'bob')).status, 403);
  assert.deepEqual(approvedOnDisk(), []);
});

test('neither the daemon token, a superadmin mission token nor the plugin itself may approve it (403)', async () => {
  for (const as of ['daemon', 'mission', 'plugin'] as const) {
    assert.equal((await call('/api/plugins/-/rights/acme-bot', undefined, as)).status, 403, as);
    assert.equal((await allow('acme-bot', SPAWN, as)).status, 403, as);
    assert.equal((await withdraw('acme-bot', as)).status, 403, as);
  }
  assert.deepEqual(approvedOnDisk(), [], 'a plugin cannot approve itself');
  assert.equal(config().pluginPolicy.spawn.approved.includes('acme-bot'), false);
  assert.equal(recordedApprover('acme-bot'), null, 'nor name whose subscription it runs on');
});

test('the body is a declared scope and nothing else, the id must be installed', async () => {
  for (const body of [{}, { kind: 'missions:spawn', approved: true }, { approved: true }, { kind: 'host:exec' }]) {
    assert.equal((await allow('acme-bot', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await allow('INVALID')).status, 400);
  assert.equal((await call('/api/plugins/-/rights/nobody-here')).status, 404);
  assert.equal((await allow('nobody-here')).status, 404);
  assert.deepEqual(approvedOnDisk(), []);
});

test('a superadmin allows it: file and live policy at once, the next spawn goes through; withdrawing closes it again', async () => {
  setPluginSpawnStanding('acme-bot', { trust: 'unsigned', declaresSpawn: true });
  assert.throws(() => assertSpawnApproved('acme-bot'), PluginPolicyError);
  const before = await spawnRight('acme-bot');
  assert.equal(before?.withdraw, false);
  assert.equal(before?.max, 5);
  assert.equal(before?.windowMs, 3_600_000);

  const on = await allow('acme-bot');
  assert.equal(on.status, 200);
  assert.deepEqual(approvedOnDisk(), ['acme-bot']);
  assert.doesNotThrow(() => assertSpawnApproved('acme-bot'), 'no restart needed');
  assert.equal(pluginSpawnApprover('acme-bot'), admin.id, 'its missions run on the subscription of the person who allowed it');
  assert.deepEqual(await spawnRight('acme-bot'), {
    scope: SPAWN, state: 'approved', withdraw: true, max: 5, windowMs: 3_600_000, payer: { email: admin.email },
  });
  assert.deepEqual(
    (JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) as { pluginPolicy: { spawn: { denied: string[] } } }).pluginPolicy.spawn.denied,
    ['acme-refused'],
    'the rest of the file is kept as written',
  );
  // Twice is still once.
  assert.equal((await allow('acme-bot')).status, 200);
  assert.deepEqual(approvedOnDisk(), ['acme-bot']);

  const off = await withdraw('acme-bot');
  assert.equal(off.status, 200);
  assert.deepEqual(approvedOnDisk(), []);
  assert.throws(() => assertSpawnApproved('acme-bot'), PluginPolicyError);
  // Withdrawn: a later approval written by hand never inherits this person.
  setConfig({ ...config(), pluginPolicy: { ...config().pluginPolicy, spawn: { ...config().pluginPolicy.spawn, approved: ['acme-bot'] } } });
  assert.equal(pluginSpawnApprover('acme-bot'), null);
  setConfig({ ...config(), pluginPolicy: { ...config().pluginPolicy, spawn: { ...config().pluginPolicy.spawn, approved: [] } } });
});

test('a plugin that does not declare `missions:spawn` cannot be approved (400)', async () => {
  assert.equal(await spawnRight('acme-reader'), undefined);
  const res = await allow('acme-reader');
  assert.equal(res.status, 400);
  assert.equal(res.json.error, 'not-declared');
  assert.deepEqual(approvedOnDisk(), []);
});

test('a signed plugin reads as allowed by its signature', async () => {
  setPluginSpawnStanding('acme-signed', { trust: 'signed', declaresSpawn: true });
  assert.equal((await spawnRight('acme-signed'))?.state, 'signed');
});

test('`spawn.denied` wins, even when it is only in the file (409)', async () => {
  const res = await allow('acme-refused');
  assert.equal(res.status, 409);
  assert.equal(res.json.error, 'spawn-denied');
  assert.deepEqual(approvedOnDisk(), []);
  assert.equal(config().pluginPolicy.spawn.approved.includes('acme-refused'), false);
});

// Last: a second superadmin changes the rule for every approval without an approver.
test('an approval nobody can be named for says so, and a superadmin takes it over from the sheet', async () => {
  const second = user('second', true);
  IDENTITIES.second = { kind: 'session', user: second, isSuperadmin: true };
  // Written by hand: approved, no approver, two superadmins.
  setConfig({ ...config(), pluginPolicy: { ...config().pluginPolicy, spawn: { ...config().pluginPolicy.spawn, approved: ['acme-bot'] } } });
  assert.equal(recordedApprover('acme-bot'), null);
  const nameless = await spawnRight('acme-bot');
  assert.equal(nameless?.state, 'approved');
  assert.equal(nameless?.payer, null, 'nobody named: the sheet must say so');

  // Allowing it again is how a superadmin takes it over: no withdrawal first.
  assert.equal((await call('/api/plugins/-/policy/acme-bot', SPAWN, 'second')).status, 200);
  assert.equal(recordedApprover('acme-bot'), second.id);
  assert.deepEqual((await spawnRight('acme-bot'))?.payer, { email: second.email });
  assert.equal((await withdraw('acme-bot')).status, 200);
});
