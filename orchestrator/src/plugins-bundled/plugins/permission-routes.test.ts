import '../../test-home.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import express from 'express';
import { createTestAccount } from '../../../tests/helpers/accounts.js';
import { paidTestLicense } from '../../../tests/helpers/paid-license.js';
import { CONFIG_FILE, config, loadConfig, setConfig } from '../../config/load.js';
import { dbApi } from '../../db.js';
import { setLicenseState } from '../../license/runtime.js';
import { createPluginContext, daemonHost, PluginPermissionError } from '../../plugins/context.js';
import { PluginLoader } from '../../plugins/loader.js';
import {
  assertFetchAllowed, assertSpawnAllowed, assertSpawnApproved, closePluginSpawnCards, PluginPolicyError, spawnCardsSettled,
  mountedPluginStanding, setPluginSpawnStanding,
} from '../../plugins/policy.js';
import { attachPluginLoader } from '../../plugins/runtime.js';
import { hashSessionToken, issueSessionToken, SESSION_COOKIE } from '../../users/session.js';
import { createDaemonAuthMiddleware } from '../http/auth.js';
import { registerRoutes } from './routes.js';

const PLUGIN = 'permission-fixture';
const HOST = 'api.example.test';
const WILDCARD = '*.cdn.example.test';
const SPAWN = { kind: 'missions:spawn' };
// The quota every plugin shares, listed with the spawn right (the defaults).
const QUOTA = { max: 5, windowMs: 3_600_000 };
const HTTP = { kind: 'http:outbound', host: HOST };
const TOKEN = 'daemon-permission-test-token';
const MISSION_TOKEN = 'mission-permission-test-token';
const REQUESTS = '/api/plugins/-/permission-requests';
const POLICY = `/api/plugins/-/policy/${PLUGIN}`;
const RIGHTS = `/api/plugins/-/rights/${PLUGIN}`;

const pluginsDir = join(dirname(CONFIG_FILE), 'plugins');
const packageDir = join(pluginsDir, 'node_modules', PLUGIN);
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(pluginsDir, 'package.json'), JSON.stringify({ private: true, dependencies: { [PLUGIN]: '1.0.0' } }));
writeFileSync(join(packageDir, 'package.json'), JSON.stringify({
  name: PLUGIN, version: '1.0.0', main: 'index.mjs',
  timon: {
    id: PLUGIN, apiVersion: 1, kind: ['behavior'], label: 'Permission fixture',
    permissions: ['missions:spawn', 'http:outbound'], http: { hosts: [{ host: HOST }, { host: WILDCARD }] },
  },
}));
writeFileSync(join(packageDir, 'index.mjs'), 'export function apply() {}\n');

setLicenseState(paidTestLicense());
const root = new Context();
const loader = new PluginLoader(root, { dir: pluginsDir, host: daemonHost(root), plugins: () => ({}), allowUnsigned: () => true });
assert.equal((await loader.update()).find(({ id }) => id === PLUGIN)?.state, 'active');
const manifest = loader.list().find(({ id }) => id === PLUGIN)?.manifest;
assert.ok(manifest);
const { permissions } = createPluginContext(root, { manifest, version: '1.0.0' }, daemonHost(root));

const app = express();
app.use(createDaemonAuthMiddleware({ token: TOKEN, required: true }));
app.use(express.json());
attachPluginLoader(app, loader);
registerRoutes(app);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(async () => {
  server.closeAllConnections();
  server.close();
  await loader.dispose();
  await root.fiber.dispose();
});

function session(name: string, isSuperadmin: boolean) {
  const user = createTestAccount(dbApi, { email: `${name}@example.test`, name, passwordHash: 'hash', isSuperadmin, status: 'active' });
  const secret = issueSessionToken();
  dbApi.createSession({ tokenHash: hashSessionToken(secret), userId: user.id, expiresAt: Date.now() + 600_000 });
  return { cookie: `${SESSION_COOKIE}=${secret}`, 'sec-fetch-site': 'same-origin' };
}

const admin = session('admin', true);
const member = session('member', false);
dbApi.createApiToken({ tokenHash: hashSessionToken(MISSION_TOKEN), userId: dbApi.getActiveSuperadmin()!.id, scope: 'mission', label: 'test' });

function call(path: string, body?: unknown, auth: Record<string, string> = admin) {
  return fetch(`${base}${path}`, body === undefined ? { headers: auth } : {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

async function list(): Promise<Array<{ id: string; pluginId: string; scope: { kind: string; host?: string }; reason?: string }>> {
  const res = await call(REQUESTS);
  assert.equal(res.status, 200);
  return (await res.json()).requests;
}

const writeConfig = (value: unknown) => writeFileSync(CONFIG_FILE, JSON.stringify(value));
const openSpawnCard = () => dbApi.listActiveNotifications('action_required').some(({ anchor }) => anchor === `plugin-spawn:${PLUGIN}`);

test.beforeEach(async () => {
  await closePluginSpawnCards(PLUGIN);
  rmSync(CONFIG_FILE, { force: true });
  setConfig(loadConfig());
});

test('all endpoints require a superadmin session', async () => {
  assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
  const [{ id }] = await list();
  for (const [auth, status] of [
    [{}, 401], [member, 403], [{ authorization: `Bearer ${TOKEN}` }, 403],
    [{ authorization: `Bearer ${MISSION_TOKEN}` }, 403],
  ] as const) {
    assert.equal((await call(REQUESTS, undefined, auth)).status, status);
    assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve' }, auth)).status, status);
    assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'deny' }, auth)).status, status);
    assert.equal((await call(POLICY, SPAWN, auth)).status, status);
    assert.equal((await call(RIGHTS, undefined, auth)).status, status);
    assert.equal((await call(`${RIGHTS}/withdraw`, SPAWN, auth)).status, status);
  }
  assert.deepEqual(config().pluginPolicy.spawn.approved, []);
  assert.equal((await list()).length, 1);
});

test('rights show declarations without requests, and distinguish pending, refused and granted', async () => {
  const wildcard = { ...HTTP, host: WILDCARD };
  const getRights = async () => (await (await call(RIGHTS)).json()).rights;
  assert.deepEqual(await getRights(), [
    { scope: SPAWN, state: 'not-granted', withdraw: false, ...QUOTA },
    { scope: HTTP, state: 'not-granted', withdraw: false },
    { scope: wildcard, state: 'not-granted', withdraw: false },
  ]);
  assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
  assert.throws(() => assertFetchAllowed(PLUGIN, 'https://one.cdn.example.test'), PluginPolicyError);
  const [spawn, http] = await list();
  assert.equal((await call(`${REQUESTS}/${http!.id}`, { decision: 'deny' })).status, 200);
  assert.equal((await call(POLICY, HTTP)).status, 200);
  assert.deepEqual(await getRights(), [
    { scope: SPAWN, state: 'pending', requestId: spawn!.id, withdraw: false, ...QUOTA },
    { scope: HTTP, state: 'approved', withdraw: true },
    { scope: wildcard, state: 'refused', withdraw: false },
  ]);
  assert.equal((await call('/api/plugins/-/rights/unknown')).status, 404);
  assert.equal((await call('/api/plugins/-/rights/INVALID')).status, 400);
});

test('spawn withdrawal removes only the explicit approval, while policy denial still wins', async () => {
  const standing = mountedPluginStanding(PLUGIN)!;
  setPluginSpawnStanding(PLUGIN, { ...standing, trust: 'signed' });
  try {
    const getSpawn = async () => (await (await call(RIGHTS)).json()).rights[0];
    assert.equal((await call(POLICY, SPAWN)).status, 200);
    assert.deepEqual(await getSpawn(), { scope: SPAWN, state: 'signed', withdraw: true, ...QUOTA, payer: { email: 'admin@example.test' } });
    writeConfig({ pluginPolicy: { spawn: { approved: [PLUGIN], autoApproveSigned: false } } });
    const res = await call(`${RIGHTS}/withdraw`, SPAWN);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).rights[0], { scope: SPAWN, state: 'not-granted', withdraw: false, ...QUOTA });
    assert.deepEqual(loadConfig().pluginPolicy.spawn.approved, []);
    assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
    writeConfig({ pluginPolicy: { spawn: { approved: [PLUGIN], denied: [PLUGIN] } } });
    setConfig(loadConfig());
    assert.deepEqual(await getSpawn(), { scope: SPAWN, state: 'denied', withdraw: false, ...QUOTA });
    assert.equal((await call(`${RIGHTS}/withdraw`, SPAWN)).status, 200);
    assert.deepEqual(loadConfig().pluginPolicy.spawn.denied, [PLUGIN]);
    assert.throws(() => assertSpawnApproved(PLUGIN), /spawn\.denied/);
  } finally {
    setPluginSpawnStanding(PLUGIN, standing);
  }
});

test('withdrawing a host preserves shared access, other grants and unrelated configuration', async () => {
  writeConfig({ pluginPolicy: { http: { allow: ['*.example.test'], byPlugin: {
    [PLUGIN]: [` ${HOST.toUpperCase()} `, WILDCARD], other: [HOST],
  } } } });
  setConfig(loadConfig());
  const res = await call(`${RIGHTS}/withdraw`, HTTP);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).rights[1], { scope: HTTP, state: 'shared', withdraw: false });
  assert.deepEqual(loadConfig().pluginPolicy.http.byPlugin, { [PLUGIN]: [WILDCARD], other: [HOST] });
  assert.deepEqual(config().pluginPolicy.http.byPlugin, { [PLUGIN]: [WILDCARD], other: [HOST] });
  assert.doesNotThrow(() => assertFetchAllowed(PLUGIN, `https://${HOST}`));
  assert.equal((await call(`${RIGHTS}/withdraw`, { ...HTTP, host: '*.example.test' })).status, 400);
  assert.equal((await call(`${RIGHTS}/withdraw`, { ...HTTP, extra: true })).status, 400);
  writeConfig({});
  setConfig(loadConfig());
  assert.equal((await call(POLICY, HTTP)).status, 200);
  assert.doesNotThrow(() => assertFetchAllowed(PLUGIN, `https://${HOST}`));
  assert.equal((await call(`${RIGHTS}/withdraw`, HTTP)).status, 200);
  assert.throws(() => assertFetchAllowed(PLUGIN, `https://${HOST}`, { requestOnRefusal: false }), PluginPolicyError);
});

test('a spawn refusal is deduplicated and approval immediately enables spawning and closes the card', async () => {
  for (let attempt = 0; attempt < 2; attempt++) assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
  await spawnCardsSettled();
  assert.ok(openSpawnCard());
  const requests = await list();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0]?.scope, SPAWN);
  const target = `${REQUESTS}/${requests[0]!.id}`;
  assert.equal((await call(target, { decision: 'approve', host: HOST })).status, 400);
  assert.equal((await call(target, { decision: 'approve' })).status, 200);
  await spawnCardsSettled();
  assert.equal(openSpawnCard(), false);
  assert.deepEqual(loadConfig().pluginPolicy.spawn.approved, [PLUGIN]);
  assert.doesNotThrow(() => assertSpawnAllowed(PLUGIN));
  assert.deepEqual(await list(), []);
  assert.equal((await call(target, { decision: 'approve' })).status, 404);
});

test('the SDK requests spawning without granting it and keeps the declared permissions array', async () => {
  assert.deepEqual(permissions, ['missions:spawn', 'http:outbound']);
  assert.deepEqual(Object.keys(permissions), ['0', '1']);
  assert.equal(JSON.stringify(permissions), '["missions:spawn","http:outbound"]');
  const ask = (reason: string) => permissions.request({ permission: 'missions:spawn', reason });
  const results = await Promise.all([ask('Run the scheduled report'), ask('Change the reason')]);
  const [{ id, reason, scope }] = await list();
  const pending = { status: 'pending', id };
  assert.deepEqual(results, [pending, pending]);
  assert.equal(reason, 'Run the scheduled report');
  assert.deepEqual(scope, SPAWN);
  assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
  await spawnCardsSettled();
  assert.ok(openSpawnCard());
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve' })).status, 200);
  assert.deepEqual(await ask('Run the scheduled report'), { status: 'granted', id: null });
  assert.deepEqual(await list(), []);
  writeConfig({ pluginPolicy: { spawn: { approved: [PLUGIN], denied: [PLUGIN] } } });
  setConfig(loadConfig());
  assert.deepEqual(await ask('Run the scheduled report'), { status: 'denied', id: null });
  assert.deepEqual(await list(), []);
});

test('the SDK adds the first reason to an automatic HTTP request and remembers refusal', async () => {
  const host = 'one.cdn.example.test';
  assert.throws(() => assertFetchAllowed(PLUGIN, `https://${host}/report`), PluginPolicyError);
  const [{ id }] = await list();
  const ask = (hostname: string, reason: string) => permissions.request({ permission: 'http:outbound', host: hostname, reason });
  const pending = { status: 'pending', id };
  assert.deepEqual(await ask(host.toUpperCase(), 'Read the report\nfrom the CDN'), pending);
  assert.deepEqual(await ask('two.cdn.example.test', 'Another reason'), pending);
  assert.deepEqual((await list()).map(({ scope, reason }) => ({ scope, reason })), [
    { scope: { ...HTTP, host: WILDCARD }, reason: 'Read the report from the CDN' },
  ]);
  assert.deepEqual(await ask('*.example.test', 'Ask for a broader wildcard'), { status: 'denied', id: null });
  assert.deepEqual(await ask('outside.example.test', 'Ask for an undeclared host'), { status: 'denied', id: null });
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'deny' })).status, 200);
  assert.deepEqual(await ask(host, 'Read the report'), { status: 'denied', id: null });
  assert.deepEqual(await list(), []);
  assert.throws(() => readFileSync(CONFIG_FILE), { code: 'ENOENT' });
  assert.equal((await call(POLICY, { ...HTTP, host: WILDCARD })).status, 200);
  assert.deepEqual(await ask(host, 'Read the report'), { status: 'granted', id: null });
});

test('the SDK rejects malformed requests and permissions absent from the manifest', async () => {
  const withoutHttp = createPluginContext(root, {
    manifest: { ...manifest, permissions: ['missions:spawn'] }, version: '1.0.0',
  }, daemonHost(root)).permissions;
  await assert.rejects(withoutHttp.request({ permission: 'http:outbound', host: HOST, reason: 'Read the report' }), PluginPermissionError);
  await assert.rejects(permissions.request({ permission: 'http:outbound', host: `https://${HOST}/report`, reason: 'Read the report' }), TypeError);
  await assert.rejects(permissions.request({ permission: 'missions:spawn', reason: '\n\t' }), TypeError);
  await assert.rejects(permissions.request({ permission: 'missions:spawn', reason: 'x'.repeat(301) }), TypeError);
  assert.deepEqual(await list(), []);
});

test('denying a request dismisses it and suppresses retries without changing the configured policy', async () => {
  assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
  const [{ id }] = await list();
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'deny' })).status, 200);
  assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
  await spawnCardsSettled();
  assert.equal(openSpawnCard(), false);
  assert.deepEqual(await list(), []);
  assert.throws(() => readFileSync(CONFIG_FILE), { code: 'ENOENT' });
  assert.equal((await call(POLICY, SPAWN)).status, 200, 'a direct grant remains possible');
});

test('an explicit spawn denial on disk or in memory cannot be overridden by a click', async () => {
  assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
  const [{ id }] = await list();
  writeConfig({ pluginPolicy: { spawn: { denied: [PLUGIN] } } });
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve' })).status, 409);
  assert.equal((await call(POLICY, SPAWN)).status, 409);
  assert.deepEqual(loadConfig().pluginPolicy.spawn.approved, []);
  setConfig(loadConfig());
  writeConfig({});
  assert.equal((await call(POLICY, SPAWN)).status, 409);
  assert.throws(() => assertSpawnApproved(PLUGIN), /spawn\.denied/);
});

test('HTTP approval is limited to declared manifest entries and to the requesting plugin', async () => {
  assert.throws(() => assertFetchAllowed(PLUGIN, `https://${HOST}`, { requestOnRefusal: false }), PluginPolicyError);
  assert.deepEqual(await list(), [], 'a policy probe does not request another grant');
  for (const host of [HOST, HOST, 'one.cdn.example.test', 'two.cdn.example.test', 'outside.example.test']) {
    assert.throws(() => assertFetchAllowed(PLUGIN, `https://${host}/path?key=private`), PluginPolicyError);
  }
  const requests = await list();
  assert.deepEqual(requests.map(({ scope }) => scope), [HTTP, { ...HTTP, host: WILDCARD }]);
  assert.ok(!JSON.stringify(requests).includes('private'));
  assert.equal((await call(POLICY, { ...HTTP, host: '*.example.test' })).status, 400);
  assert.equal((await call(POLICY, { ...HTTP, host: 'https://api.example.test' })).status, 400);
  assert.equal((await call(`${REQUESTS}/bad-id`, { decision: 'approve' })).status, 400);
  assert.equal((await call(`${REQUESTS}/${requests[0]!.id}`, { decision: 'approve' })).status, 200);
  assert.doesNotThrow(() => assertFetchAllowed(PLUGIN, `https://${HOST}`));
  assert.throws(() => assertFetchAllowed('other', `https://${HOST}`), PluginPolicyError);
  assert.throws(() => assertFetchAllowed(PLUGIN, 'https://two.cdn.example.test'), PluginPolicyError);
  assert.equal((await call(POLICY, { ...HTTP, host: WILDCARD })).status, 200);
  assert.doesNotThrow(() => assertFetchAllowed(PLUGIN, 'https://two.cdn.example.test'));
  assert.deepEqual(loadConfig().pluginPolicy.http.byPlugin, { [PLUGIN]: [HOST, WILDCARD] });
  assert.deepEqual(await list(), []);
});

test('concurrent grants for distinct hosts preserve both choices', async () => {
  const responses = await Promise.all([call(POLICY, HTTP), call(POLICY, { ...HTTP, host: WILDCARD })]);
  assert.deepEqual(responses.map(({ status }) => status), [200, 200]);
  assert.deepEqual(new Set(config().pluginPolicy.http.byPlugin[PLUGIN]), new Set([HOST, WILDCARD]));
  assert.deepEqual(new Set(loadConfig().pluginPolicy.http.byPlugin[PLUGIN]), new Set([HOST, WILDCARD]));
});

test('hot approval keeps unrelated disk edits on disk, preserving the existing live settings', async () => {
  writeConfig({ pluginPolicy: { spawn: { approved: ['other'] }, http: { allow: ['global.example.test'], byPlugin: { [PLUGIN]: [WILDCARD] } } } });
  assert.equal((await call(POLICY, HTTP)).status, 200);
  assert.deepEqual(config().pluginPolicy.http.byPlugin[PLUGIN], [HOST]);
  assert.deepEqual(config().pluginPolicy.http.allow, []);
  assert.deepEqual(config().pluginPolicy.spawn.approved, []);
  const saved = loadConfig();
  assert.deepEqual(saved.pluginPolicy.http.byPlugin[PLUGIN], [WILDCARD, HOST]);
  assert.deepEqual(saved.pluginPolicy.http.allow, ['global.example.test']);
  assert.deepEqual(saved.pluginPolicy.spawn.approved, ['other']);
});

test('an invalid configuration keeps both the request and disk intact', async () => {
  assert.throws(() => assertFetchAllowed(PLUGIN, `https://${HOST}`), PluginPolicyError);
  const [{ id }] = await list();
  const broken = '{"pluginPolicy":{"http":{"allow":"not an array"}}}';
  writeFileSync(CONFIG_FILE, broken);
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve' })).status, 409);
  assert.equal(readFileSync(CONFIG_FILE, 'utf8'), broken);
  assert.equal((await list())[0]?.id, id);
  assert.deepEqual(config().pluginPolicy.http.byPlugin, {});
  await closePluginSpawnCards(PLUGIN);
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve' })).status, 404);
  assert.equal((await call(`${REQUESTS}/${randomUUID()}`, { decision: 'deny' })).status, 404);
});
