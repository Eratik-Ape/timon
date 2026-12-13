import '../../test-home.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import express from 'express';
import { createTestAccount, grantTestPermissions } from '../../../tests/helpers/accounts.js';
import { paidTestLicense } from '../../../tests/helpers/paid-license.js';
import { CONFIG_FILE } from '../../config/load.js';
import { dbApi } from '../../db.js';
import { setLicenseState } from '../../license/runtime.js';
import { deleteMcp, getMcp, listMcp, upsertMcp } from '../../mcp.js';
import { setMcpHostLookupForTest } from '../../mcp-url-guard.js';
import { AGENTS_DIR, agentConfig } from '../../paths.js';
import { createPluginContext, daemonHost, PluginPermissionError } from '../../plugins/context.js';
import { PluginLoader } from '../../plugins/loader.js';
import {
  closePluginMcpAttachRequests, mcpAttachCardsSettled, withdrawPluginMcpConsents,
} from '../../plugins/mcp-attach.js';
import { resetPluginPermissionRequests } from '../../plugins/permission-requests.js';
import { assertSpawnApproved, mountedPluginStanding, PluginPolicyError } from '../../plugins/policy.js';
import { attachPluginLoader } from '../../plugins/runtime.js';
import { hashSessionToken, issueSessionToken, SESSION_COOKIE } from '../../users/session.js';
import { createDaemonAuthMiddleware } from '../http/auth.js';
import { registerRoutes } from './routes.js';

const PLUGIN = 'mcp-attach-fixture';
const AGENT = 'acme.writer';
const OTHER_AGENT = 'acme.reader';
const SEARCH_URL = 'https://mcp.example.test/mcp';
const TOKEN = 'daemon-mcp-attach-test-token';
const MISSION_TOKEN = 'mission-mcp-attach-test-token';
const REQUESTS = '/api/plugins/-/permission-requests';
const RIGHTS = `/api/plugins/-/rights/${PLUGIN}`;

const pluginsDir = join(dirname(CONFIG_FILE), 'plugins');
const packageDir = join(pluginsDir, 'node_modules', PLUGIN);
mkdirSync(packageDir, { recursive: true });
writeFileSync(join(pluginsDir, 'package.json'), JSON.stringify({ private: true, dependencies: { [PLUGIN]: '1.0.0' } }));
const packageFile = join(packageDir, 'package.json');
const pluginPackage = {
  name: PLUGIN, version: '1.0.0', main: 'index.mjs',
  timon: {
    id: PLUGIN, apiVersion: 26, kind: ['behavior'], label: 'MCP attach fixture',
    permissions: ['missions:spawn', 'mcp:attach'],
    mcpServers: [
      { id: 'search', name: 'Acme search', url: SEARCH_URL },
      { id: 'local', url: 'https://local.example.test/mcp' },
    ],
  },
};
writeFileSync(packageFile, JSON.stringify(pluginPackage));
writeFileSync(join(packageDir, 'index.mjs'), 'export function apply() {}\n');

for (const name of [AGENT, OTHER_AGENT]) {
  mkdirSync(join(AGENTS_DIR, name), { recursive: true });
}

// `mcp.example.test` is public, `local.example.test` points at this host.
function mockLookup() {
  setMcpHostLookupForTest(async (host) => [{ address: host === 'local.example.test' ? '127.0.0.1' : '93.184.216.34', family: 4 }], []);
}
mockLookup();

setLicenseState(paidTestLicense());
const root = new Context();
let enabled = true;
const loader = new PluginLoader(root, { dir: pluginsDir, host: daemonHost(root), plugins: () => ({ [PLUGIN]: enabled }), allowUnsigned: () => true });
assert.equal((await loader.update()).find(({ id }) => id === PLUGIN)?.state, 'active');
const manifest = loader.list().find(({ id }) => id === PLUGIN)?.manifest;
assert.ok(manifest);
let { permissions } = createPluginContext(root, { manifest, version: '1.0.0' }, daemonHost(root));

const app = express();
app.use(createDaemonAuthMiddleware({ token: TOKEN, required: true }));
app.use(express.json());
attachPluginLoader(app, loader);
registerRoutes(app);
app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[test] route failed:', error);
  res.status(500).json({ error: 'internal' });
});
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
test.after(async () => {
  setMcpHostLookupForTest(null);
  server.closeAllConnections();
  server.close();
  await loader.dispose();
  await root.fiber.dispose();
});

function session(name: string, isSuperadmin: boolean, grants: readonly string[] = []) {
  const user = createTestAccount(dbApi, { email: `${name}@example.test`, name, passwordHash: 'hash', isSuperadmin, status: 'active' });
  if (grants.length) grantTestPermissions(dbApi, user.id, grants);
  const secret = issueSessionToken();
  dbApi.createSession({ tokenHash: hashSessionToken(secret), userId: user.id, expiresAt: Date.now() + 600_000 });
  return { cookie: `${SESSION_COOKIE}=${secret}`, 'sec-fetch-site': 'same-origin' };
}

const admin = session('admin', true);
const member = session('member', false);
const manager = session('manager', false, ['agents:manage']);
const configurer = session('configurer', false, ['agents:manage', 'agents:privileged-config']);
dbApi.createApiToken({ tokenHash: hashSessionToken(MISSION_TOKEN), userId: dbApi.getActiveSuperadmin()!.id, scope: 'mission', label: 'test' });

function call(path: string, body?: unknown, auth: Record<string, string> = admin) {
  return fetch(`${base}${path}`, body === undefined ? { headers: auth } : {
    method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

type Listed = { id: string; pluginId: string; scope: { kind: string; server?: string; agent?: string; url?: string }; reason?: string };
async function list(): Promise<Listed[]> {
  const res = await call(REQUESTS);
  assert.equal(res.status, 200);
  return (await res.json()).requests;
}

const ask = (server: string, agent = AGENT, reason = 'Search the team wiki') =>
  permissions.request({ permission: 'mcp:attach', server, agent, reason });
const agentServers = (name = AGENT): string[] => {
  const raw: { mcp_servers?: string[] } = JSON.parse(readFileSync(agentConfig(name), 'utf8'));
  return raw.mcp_servers ?? [];
};
const openCard = (id: string) => dbApi.listActiveNotifications('action_required').some(({ anchor }) => anchor === `plugin-permission:${id}`);
const consented = () => listMcp().filter((server) => server.created_by?.agent === `plugin-consent:${PLUGIN}`);

test.beforeEach(async () => {
  closePluginMcpAttachRequests(PLUGIN);
  await mcpAttachCardsSettled();
  resetPluginPermissionRequests();
  withdrawPluginMcpConsents(PLUGIN);
  mockLookup();
  const liveManifest = loader.list().find(({ id }) => id === PLUGIN)?.manifest;
  assert.ok(liveManifest);
  const mcpServers = mountedPluginStanding(PLUGIN)?.mcpServers;
  assert.ok(mcpServers);
  assert.deepEqual(mcpServers, liveManifest.mcpServers);
  ({ permissions } = createPluginContext(root, { manifest: { ...liveManifest, mcpServers }, version: '1.0.0' }, daemonHost(root)));
  // A backend of its own: this test registers none, and the update event names the agent's.
  for (const name of [AGENT, OTHER_AGENT]) writeFileSync(agentConfig(name), JSON.stringify({ backend: 'claude' }));
});

test('only a superadmin session can decide for an instance-wide agent', async () => {
  const { id } = await ask('search');
  assert.throws(() => assertSpawnApproved(PLUGIN), PluginPolicyError);
  for (const [auth, status] of [
    [{}, 401], [member, 403], [manager, 403], [configurer, 403], [{ authorization: `Bearer ${TOKEN}` }, 403],
    [{ authorization: `Bearer ${MISSION_TOKEN}` }, 403],
  ] as const) {
    assert.equal((await call(REQUESTS, undefined, auth)).status, status);
    assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve' }, auth)).status, status);
    assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'deny' }, auth)).status, status);
  }
  assert.deepEqual(agentServers(), []);
  assert.deepEqual(consented(), []);

  assert.deepEqual((await list()).map(({ scope }) => scope.kind).sort(), ['mcp:attach', 'missions:spawn']);
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve', url: SEARCH_URL })).status, 400);
  assert.equal((await call(`/api/plugins/-/policy/${PLUGIN}`, { kind: 'mcp:attach', agent: AGENT, server: 'search' })).status, 400);
});

test('approval creates a consented public-only http server and attaches it to that agent only', async () => {
  const first = await ask('search', 'ACME.Writer');
  assert.equal(first.status, 'pending');
  assert.deepEqual(await ask('search', AGENT, 'Another reason'), first, 'deduplicated on the canonical agent name');
  await mcpAttachCardsSettled();
  assert.ok(openCard(first.id!));
  const [listed] = await list();
  assert.deepEqual(listed?.scope, { kind: 'mcp:attach', server: 'search', agent: AGENT, url: SEARCH_URL });
  assert.equal(listed?.reason, 'Search the team wiki');

  assert.equal((await call(`${REQUESTS}/${first.id}`, { decision: 'approve' })).status, 200);
  await mcpAttachCardsSettled();
  assert.equal(openCard(first.id!), false);
  const [{ id: serverId }] = consented();
  assert.deepEqual(agentServers(), [serverId]);
  assert.deepEqual(agentServers(OTHER_AGENT), []);
  const stored = getMcp(serverId);
  assert.deepEqual(stored?.transport, { type: 'http', url: SEARCH_URL });
  assert.equal(stored?.public_only, true);
  assert.deepEqual(stored?.created_by, { mission_id: `plugin-consent:${PLUGIN}`, agent: `plugin-consent:${PLUGIN}` });
  assert.ok(dbApi.listAuditLog().some(({ action, target }) => action === 'plugins.mcp.attach' && target === `${PLUGIN}:${serverId}:${AGENT}`));
  assert.deepEqual(await ask('search'), { status: 'granted', id: null });
  assert.deepEqual(await list(), []);

  // A second agent reuses the same server.
  const second = await ask('search', OTHER_AGENT);
  assert.equal((await call(`${REQUESTS}/${second.id}`, { decision: 'approve' }, admin)).status, 200);
  assert.deepEqual(agentServers(OTHER_AGENT), [serverId]);
});

test('a URL that resolves to this host is refused at approval and nothing is written', async () => {
  const { id } = await ask('local');
  const res = await call(`${REQUESTS}/${id}`, { decision: 'approve' });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, 'mcp-url-refused');
  assert.deepEqual(consented(), []);
  assert.deepEqual(agentServers(), []);
  assert.equal((await list())[0]?.id, id, 'the request stays pending');
});

test('rights show each agent attachment and withdrawing one leaves the other agent attached', async () => {
  const first = await ask('search');
  const second = await ask('search', OTHER_AGENT);
  assert.equal((await call(`${REQUESTS}/${first.id}`, { decision: 'approve' })).status, 200);
  const [{ id: attachmentId }] = consented();
  const scope = { kind: 'mcp:attach', server: 'search', agent: AGENT };
  const pendingScope = { ...scope, agent: OTHER_AGENT };
  const res = await call(RIGHTS);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).rights.slice(1), [
    { scope, name: 'Acme search', state: 'attached', attachmentId },
    { scope: pendingScope, name: 'Acme search', state: 'pending', requestId: second.id },
    { scope: { kind: 'mcp:attach', server: 'local' }, state: 'not-granted' },
  ]);
  assert.equal((await call(`${REQUESTS}/${second.id}`, { decision: 'approve' })).status, 200);
  assert.equal((await call(`${RIGHTS}/withdraw`, { ...scope, attachmentId }, member)).status, 403);
  assert.equal((await call(`${RIGHTS}/withdraw`, { ...scope, server: 'local', attachmentId })).status, 404);
  const withdrawn = await call(`${RIGHTS}/withdraw`, { ...scope, attachmentId });
  assert.equal(withdrawn.status, 200);
  assert.deepEqual((await withdrawn.json()).rights[1], {
    scope: pendingScope, name: 'Acme search', state: 'attached', attachmentId,
  });
  assert.deepEqual(agentServers(), []);
  assert.deepEqual(agentServers(OTHER_AGENT), [attachmentId]);
  assert.equal((await ask('search')).status, 'pending');
});

test('a similarly named server that another writer declared stays separate', async () => {
  const manual = `${PLUGIN}.search.manual`;
  upsertMcp({ id: manual, transport: { type: 'http', url: 'https://elsewhere.example.test/mcp' } });
  const { id } = await ask('search');
  const res = await call(`${REQUESTS}/${id}`, { decision: 'approve' });
  assert.equal(res.status, 200);
  assert.deepEqual(getMcp(manual)?.transport, { type: 'http', url: 'https://elsewhere.example.test/mcp' });
  assert.deepEqual(agentServers(), consented().map(({ id: serverId }) => serverId));
  deleteMcp(manual);
});

test('denial writes nothing, closes the card and is remembered', async () => {
  const { id } = await ask('search');
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'deny' })).status, 200);
  await mcpAttachCardsSettled();
  assert.equal(openCard(id!), false);
  assert.deepEqual(await ask('search'), { status: 'denied', id: null });
  assert.deepEqual(await list(), []);
  assert.deepEqual(consented(), []);
  assert.deepEqual(agentServers(), []);
});

test('undeclared servers, unknown agents and malformed input never become a request', async () => {
  assert.deepEqual(await ask('undeclared'), { status: 'denied', id: null });
  assert.deepEqual(await ask('search', 'nobody.here'), { status: 'denied', id: null });
  await assert.rejects(ask('Search!'), TypeError);
  await assert.rejects(permissions.request({ permission: 'mcp:attach', server: 'search', agent: AGENT, reason: '\n' }), TypeError);
  await assert.rejects(
    permissions.request({ permission: 'mcp:attach', server: 'search', agent: AGENT, command: 'sh', reason: 'run' } as never),
    TypeError, 'no field of the request can name a command',
  );
  const without = createPluginContext(root, {
    manifest: { ...manifest, permissions: ['missions:spawn'] }, version: '1.0.0',
  }, daemonHost(root)).permissions;
  await assert.rejects(without.request({ permission: 'mcp:attach', server: 'search', agent: AGENT, reason: 'x' }), PluginPermissionError);
  assert.deepEqual(await list(), []);
});

test('an unchanged reload keeps consent and disabling the plugin detaches it from every agent', async () => {
  for (const agent of [AGENT, OTHER_AGENT]) {
    const { id } = await ask('search', agent);
    assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve' })).status, 200);
  }
  const [{ id: serverId }] = consented();
  writeFileSync(agentConfig(AGENT), JSON.stringify({ backend: 'claude', mcp_servers: ['kept-by-hand', serverId] }));

  await loader.update();
  assert.deepEqual(agentServers(), ['kept-by-hand', serverId]);
  upsertMcp({ id: 'human-server', transport: { type: 'http', url: 'https://human.example.test/mcp' } });
  try {
    enabled = false;
    await loader.update();
    assert.equal(getMcp(serverId), null);
    assert.deepEqual(agentServers(), ['kept-by-hand']);
    assert.deepEqual(agentServers(OTHER_AGENT), []);
    assert.ok(getMcp('human-server'));
  } finally {
    deleteMcp('human-server');
    enabled = true;
    await loader.update();
  }
});

test('denial during DNS prevents a stale approval from writing', async () => {
  let releaseLookup!: () => void;
  const waiting = new Promise<void>((resolve) => { releaseLookup = resolve; });
  let lookupStarted!: () => void;
  const started = new Promise<void>((resolve) => { lookupStarted = resolve; });
  setMcpHostLookupForTest(async () => {
    lookupStarted();
    await waiting;
    return [{ address: '93.184.216.34', family: 4 }];
  }, []);
  const { id } = await ask('search');
  assert.ok(id);
  const approve = call(`${REQUESTS}/${id}`, { decision: 'approve' });
  try {
    await Promise.race([started, approve.then((response) => assert.fail(`approval returned ${response.status} before DNS`))]);
    assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'deny' })).status, 200);
  } finally {
    releaseLookup();
  }
  assert.equal((await approve).status, 404);
  assert.deepEqual(consented(), []);
});

test('a change to the declared endpoint withdraws both consent and pending requests', async () => {
  const first = await ask('search');
  assert.equal((await call(`${REQUESTS}/${first.id}`, { decision: 'approve' })).status, 200);
  const [serverId] = agentServers();
  assert.ok(serverId);
  const pending = await ask('search', OTHER_AGENT);
  const newUrl = 'https://mcp.example.test/other';
  writeFileSync(packageFile, JSON.stringify({
    ...pluginPackage,
    version: '1.1.0',
    timon: { ...pluginPackage.timon, mcpServers: [{ id: 'search', url: newUrl }] },
  }));
  try {
    const updated = (await loader.update()).find(({ id }) => id === PLUGIN)?.manifest;
    assert.ok(updated);
    assert.equal(getMcp(serverId), null);
    assert.deepEqual(agentServers(), []);
    assert.equal((await call(`${REQUESTS}/${pending.id}`, { decision: 'approve' })).status, 404);
    const fresh = createPluginContext(root, { manifest: updated, version: '1.1.0' }, daemonHost(root));
    const next = await fresh.permissions.request({ permission: 'mcp:attach', server: 'search', agent: OTHER_AGENT, reason: 'Use the new endpoint' });
    assert.equal(next.status, 'pending');
    assert.equal((await call(`${REQUESTS}/${next.id}`, { decision: 'approve' })).status, 200);
    assert.notEqual(agentServers(OTHER_AGENT)[0], serverId);
    assert.deepEqual(getMcp(agentServers(OTHER_AGENT)[0]!)?.transport, { type: 'http', url: newUrl });
  } finally {
    writeFileSync(packageFile, JSON.stringify(pluginPackage));
    await loader.update();
  }
});

test('a fresh agent with the same name does not inherit a pending request', async () => {
  const { id } = await ask('search');
  renameSync(join(AGENTS_DIR, AGENT), join(AGENTS_DIR, 'original-agent'));
  mkdirSync(join(AGENTS_DIR, AGENT));
  writeFileSync(agentConfig(AGENT), '{}');
  assert.deepEqual(await list(), []);
  assert.equal((await call(`${REQUESTS}/${id}`, { decision: 'approve' })).status, 404);
  assert.deepEqual(consented(), []);
});
