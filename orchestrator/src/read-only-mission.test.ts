/**
 * A read-only mission (`ctx.missions.spawn({ readOnly: true })`, plugin API 31) is LAUNCHED in the
 * mode that writes nothing, whatever its agent, its mission row or a later relaunch say: real
 * registry, the official providers mounted the way the loader mounts them, a real `spawnAgent`
 * with a recording host. No MCP server, no connector, no pre-allowed tool reach it, and a backend
 * that cannot guarantee it never starts a process.
 */
import { createTestAccount } from '../tests/helpers/accounts.js';
import './test-home.js';
import '../tests/helpers/paid-license.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

process.env.TIMON_RESOURCE_GUARD_ENABLED = '0';
const AUTH = mkdtempSync(join(tmpdir(), 'timon-read-only-auth-'));
writeFileSync(join(AUTH, 'auth.json'), JSON.stringify({ tokens: { access_token: 'test-only' } }));
process.env.CODEX_AUTH_DIR = AUTH;
// The profiles exist only when their CLI is found: stand-in files, nothing here executes them.
const BIN = mkdtempSync(join(tmpdir(), 'timon-read-only-bin-'));
for (const name of ['claude', 'codex']) writeFileSync(join(BIN, process.platform === 'win32' ? `${name}.cmd` : name), '', { mode: 0o755 });
process.env.PATH = `${BIN}${delimiter}${process.env.PATH ?? ''}`;
const PROJECT = mkdtempSync(join(tmpdir(), 'timon-read-only-project-'));
process.on('exit', () => {
  for (const dir of [BIN, AUTH, PROJECT]) rmSync(dir, { recursive: true, force: true });
});

const { mountOfficialProviders } = await import('../tests/helpers/official-providers.js');
const { getHost } = await import('./host/index.js');
const { spawnAgent, upsertAgent } = await import('./agent.js');
const { dbApi } = await import('./db.js');
const { refreshToolsCacheFromInit } = await import('./mcp.js');
const {
  isReadOnlySource, readOnlySourceMeta, readOnlyBackendRefusal, READ_ONLY_META_KEY,
} = await import('./read-only-mission.js');

refreshToolsCacheFromInit({ tools: [], mcp_servers: [{ name: 'claude.ai Notes', status: 'connected' }] });
createTestAccount(dbApi, { email: 'read-only@example.test', name: 'Owner', passwordHash: 'unused' });
await mountOfficialProviders();

// The settings a read-only mission must override: a mode that asks nothing, grants that write.
for (const backend of ['claude', 'codex']) {
  upsertAgent({
    name: `${backend}.reader`,
    system_prompt: 'reader — does nothing.',
    config: { backend, cwd: PROJECT, skills: [], memory_scope: 'NONE', permission_mode: 'bypassPermissions', allowed_tools: ['Bash', 'Write', 'Edit'] },
  });
}

type FakeChild = ChildProcessWithoutNullStreams & { killed: boolean };

function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.pid = 4931;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = ((signal?: NodeJS.Signals | number) => {
    child.killed = true;
    child.emit('exit', 0, signal ?? null);
    child.emit('close', 0, signal ?? null);
    return true;
  }) as ChildProcessWithoutNullStreams['kill'];
  return child;
}

const READ_ONLY = { channel: 'plugin:acme-support', meta: readOnlySourceMeta({ job: 'j1' }) };

async function launch(agent: string, source?: { channel: string; meta?: unknown }, opts: Parameters<typeof spawnAgent>[3] = {}): Promise<{ spawned: boolean; args: string[]; missionId: string; error?: Error }> {
  const host = getHost();
  const original = host.spawn;
  const child = fakeChild();
  const seen = { spawned: false, args: [] as string[], missionId: randomUUID() };
  host.spawn = ((_cmd: string, args: string[]) => {
    seen.spawned = true; seen.args = args;
    return child;
  }) as typeof host.spawn;
  try {
    await spawnAgent(agent, 'ping', source, { missionId: seen.missionId, ...opts });
    return seen;
  } catch (error) {
    return { ...seen, error: error as Error };
  } finally {
    host.spawn = original;
    if (!child.killed) child.kill();
  }
}

/** The value of an option (`--permission-mode plan`). */
const valueOf = (args: string[], flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at < 0 ? undefined : args[at + 1];
};
const listArg = (args: string[], flag: string): string[] => (valueOf(args, flag) ?? '').split(',').filter(Boolean);

test('the mark rides in the source meta, the caller\'s fields kept', () => {
  assert.deepEqual(readOnlySourceMeta({ job: 'j1' }), { job: 'j1', [READ_ONLY_META_KEY]: true });
  assert.deepEqual(readOnlySourceMeta(undefined), { [READ_ONLY_META_KEY]: true });
  assert.deepEqual(readOnlySourceMeta('x'), { value: 'x', [READ_ONLY_META_KEY]: true });
  assert.equal(isReadOnlySource(JSON.stringify(readOnlySourceMeta(null))), true);
  assert.equal(isReadOnlySource(JSON.stringify({ [READ_ONLY_META_KEY]: 'yes' })), false, 'only `true` marks it');
  assert.equal(isReadOnlySource('{not json'), false);
  assert.equal(isReadOnlySource(null), false);
});

test('only the product\'s backends that freeze a read-only mode at launch can run it', () => {
  assert.equal(readOnlyBackendRefusal('claude'), null);
  assert.equal(readOnlyBackendRefusal('codex'), null);
  assert.match(readOnlyBackendRefusal('llmtr') ?? '', /llmtr/, 'a CLI that runs every tool unguarded is refused');
  assert.match(readOnlyBackendRefusal('no-such-backend') ?? '', /not available/);
});

test('a claude read-only mission runs in plan mode with no tool pre-allowed and no MCP server, its agent\'s bypass notwithstanding', async () => {
  const run = await launch('claude.reader', READ_ONLY);
  assert.equal(run.error, undefined);
  assert.ok(run.spawned);
  assert.equal(valueOf(run.args, '--permission-mode'), 'plan');
  const servers = Object.keys((JSON.parse(valueOf(run.args, '--mcp-config') ?? '{"mcpServers":{}}') as { mcpServers: object }).mcpServers);
  assert.equal(servers.includes('timon'), false, servers.join(','));
  assert.equal(servers.includes('timon_ask'), false);
  // No grant of the agent survives; what the dialect still names belongs to servers it was not handed.
  for (const tool of listArg(run.args, '--allowedTools')) {
    const server = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec(tool)?.[1];
    assert.ok(server !== undefined && !servers.includes(server), `pre-allowed: ${tool}`);
  }
  assert.equal(run.args.includes('--permission-prompt-tool'), false, 'nobody to approve a way out of plan mode');
  const disallowed = listArg(run.args, '--disallowedTools');
  assert.ok(disallowed.includes('ExitPlanMode'), disallowed.join(','));
  assert.ok(disallowed.includes('mcp__claude_ai_Notes__*'), 'no account connector');
});

test('a mode set on the mission row does not lift it', async () => {
  const run = await launch('claude.reader', READ_ONLY, { permissionModeOverride: 'bypassPermissions' });
  assert.equal(run.error, undefined);
  assert.equal(valueOf(run.args, '--permission-mode'), 'plan');
});

test('a codex read-only mission runs in a read-only sandbox', async () => {
  const run = await launch('codex.reader', READ_ONLY);
  assert.equal(run.error, undefined);
  assert.ok(run.spawned);
  const level = valueOf(run.args, '--sandbox');
  // Under a fence (Landlock, Seatbelt) codex's own sandbox is switched off and the fence keeps the
  // working tree read-only instead; without one, the CLI's sandbox is read-only.
  if (run.args[0] !== '--policy' && run.args[0] !== '-f') assert.equal(level, 'read-only');
});

test('a backend that cannot keep it read-only never starts a process, a fallback included', async () => {
  const run = await launch('claude.reader', READ_ONLY, { backendOverride: 'llmtr' });
  assert.equal(run.spawned, false);
  assert.ok(run.error);
  assert.equal(dbApi.getMission(run.missionId)?.status ?? 'failed', 'failed');
});

test('an ordinary mission of the same agent keeps its mode, its grants and Timon\'s tools', async () => {
  const run = await launch('claude.reader');
  assert.equal(run.error, undefined);
  assert.equal(valueOf(run.args, '--permission-mode'), 'bypassPermissions');
  assert.ok(listArg(run.args, '--allowedTools').includes('Write'));
  const servers = Object.keys((JSON.parse(valueOf(run.args, '--mcp-config') ?? '{"mcpServers":{}}') as { mcpServers: object }).mcpServers);
  assert.ok(servers.includes('timon'));
});

test('the plugin facade checks `readOnly` before the spawn and hands it to the host', async () => {
  const { Context } = await import('@deepseek-ai/cordis');
  const { readManifest, PLUGIN_API_VERSION } = await import('./plugins/manifest.js');
  const { createPluginContext, daemonHost } = await import('./plugins/context.js');
  const { PluginMissionError } = await import('./plugins/missions-facade.js');
  const { TimonConfigSchema } = await import('./config/schema.js');
  const { setConfig, resetConfig } = await import('./config/load.js');
  const { resetPluginPolicyState } = await import('./plugins/policy.js');
  setConfig(TimonConfigSchema.parse({ pluginPolicy: { spawn: { approved: ['ro-plugin'], max: 50 } } }));
  resetPluginPolicyState();
  upsertAgent({ name: 'llmtr.reader', system_prompt: 'reader.', config: { backend: 'llmtr', cwd: PROJECT, skills: [], memory_scope: 'NONE' } });
  const root = new Context();
  let inner!: InstanceType<typeof Context>;
  await root.plugin({ name: 'plugin-holder', apply(ctx: InstanceType<typeof Context>) { inner = ctx; } });
  const res = readManifest({ timon: { id: 'ro-plugin', apiVersion: PLUGIN_API_VERSION, permissions: ['missions:spawn'] } });
  if (!res.ok) throw new Error('manifest refused');
  const seen: Array<Record<string, unknown>> = [];
  const base = daemonHost(root);
  const plugin = createPluginContext(inner, { manifest: res.manifest, version: '1.0.0' }, {
    ...base, missions: { ...base.missions, spawn: async (input) => { seen.push(input as unknown as Record<string, unknown>); return 'm-ro'; } },
  });
  const codeOf = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (err) { return err instanceof PluginMissionError ? err.code : String(err); }
    return undefined;
  };
  try {
    assert.equal(await plugin.missions.spawn({ agent: 'claude.reader', mission: 'read', readOnly: true }), 'm-ro');
    assert.equal(seen[0]?.readOnly, true);
    assert.equal(await codeOf(() => plugin.missions.spawn({ agent: 'claude.reader', mission: 'read', readOnly: 'yes' as never })), 'invalid');
    assert.equal(await codeOf(() => plugin.missions.spawn({ agent: 'claude.reader', mission: 'read', readOnly: true, allow: ['Read'] })), 'invalid');
    assert.equal(await codeOf(() => plugin.missions.spawn({ agent: 'claude.reader', mission: 'read', readOnly: true, extraMcp: ['x'] })), 'invalid');
    assert.equal(await codeOf(() => plugin.missions.spawn({ agent: 'llmtr.reader', mission: 'read', readOnly: true })), 'override_denied');
    assert.equal(seen.length, 1, 'a refused read-only spawn never reaches the host');
  } finally {
    await root.fiber.dispose();
    resetConfig();
    resetPluginPolicyState();
  }
});
