/**
 * `timon plugin add --approve-spawn` names who pays for the plugin's missions:
 * the operator's shell stands for a superadmin, the only one or the one
 * `--approver` names. With several superadmins and none named nothing is
 * approved, and the named one's rights are the only ones the plugin's
 * missions get: never the other superadmin's subscription.
 *
 * The CLI runs in its own process on this file's home; the test reads the same
 * database. `tests/helpers/dist-from-src.mjs` points the CLI's `dist/` at `src/`.
 */
import { createTestAccount } from '../../tests/helpers/accounts.js';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildZip } from '../providers/acp-registry/archive-fixtures.js';

const home = mkdtempSync(join(tmpdir(), 'timon-cli-spawn-approver-'));
process.env.TIMON_HOME = home;
await import('../../tests/helpers/paid-license.js');

const { db, dbApi } = await import('../db.js');
const accounts = await import('../backends/accounts.js');
const { ownConnections, resolveLaunchBackend } = await import('../backends/account-launch.js');
const { CONFIG_FILE, loadConfig, setConfig } = await import('../config/load.js');
const { pluginSpawnApprover, sweepPluginSpawnApprovers } = await import('./spawn-approver.js');

const ORCH = fileURLToPath(new URL('../../', import.meta.url));
const TIMON = join(ORCH, 'bin', 'timon');
const IMPORTS = [
  'tsx',
  pathToFileURL(join(ORCH, 'tests', 'helpers', 'dist-from-src.mjs')).href,
  pathToFileURL(join(ORCH, 'tests', 'helpers', 'paid-license.ts')).href,
];
const work = mkdtempSync(join(tmpdir(), 'timon-cli-spawn-approver-src-'));
after(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

function runTimon(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // A closed port: `add` asks the daemon for its Node, and a test never reaches the live one.
    const env: NodeJS.ProcessEnv = { ...process.env, TIMON_HOME: home, TIMON_RESOURCE_GUARD_ENABLED: '0', TIMON_API: 'http://127.0.0.1:9', TIMON_API_TOKEN: '' };
    delete env.TIMON_MISSION_ID;
    const child = spawn(process.execPath, [...IMPORTS.flatMap((m) => ['--import', m]), TIMON, ...args], {
      cwd: ORCH,
      env,
      // No terminal: the CLI cannot ask which superadmin pays.
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => { stdout += String(c); });
    child.stderr.on('data', (c: Buffer) => { stderr += String(c); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function spawnerZip(n: number): string {
  const file = join(work, `spawner-${n}.zip`);
  writeFileSync(file, buildZip([
    { path: 'my-plugin/' },
    {
      path: 'my-plugin/package.json',
      data: JSON.stringify({
        name: `@acme/spawner-${n}`, version: '1.0.0', main: 'index.js',
        timon: { id: `acme-spawner-${n}`, apiVersion: 1, kind: 'behavior', permissions: ['missions:spawn'] },
      }),
    },
    { path: 'my-plugin/index.js', data: 'throw new Error("the CLI must never run a plugin");\n' },
  ]));
  return file;
}

const approvedInFile = (): string[] => {
  try {
    return (JSON.parse(readFileSync(join(home, 'timon.config.json'), 'utf8')) as { pluginPolicy?: { spawn?: { approved?: string[] } } })
      .pluginPolicy?.spawn?.approved ?? [];
  } catch { return []; }
};
const recorded = (id: string): string | undefined =>
  (db.prepare('SELECT user_id FROM plugin_spawn_approvers WHERE plugin_id = ?').get(id) as { user_id: string } | undefined)?.user_id;

const user = (email: string, isSuperadmin: boolean) =>
  createTestAccount(dbApi, { email, name: email.split('@')[0]!, passwordHash: 'x', isSuperadmin });
const root = user('root@example.com', true);
const ops = user('ops@example.com', true);
user('bob@example.com', false);
const rootClaude = accounts.createBackendAccount({ backend: 'claude', name: 'Root', ownerUserId: root.id });
const opsClaude = accounts.createBackendAccount({ backend: 'claude', name: 'Ops', ownerUserId: ops.id });
mkdirSync(join(home, 'plugins'), { recursive: true });

test('with several superadmins, --approve-spawn alone approves nothing and says how to name the approver', async () => {
  const r = await runTimon(['plugin', 'add', spawnerZip(1), '--yes', '--approve-spawn']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /missions: NOT allowed — this instance has several superadmins \(root@example\.com, ops@example\.com\)/);
  assert.match(r.stdout, /--approver <email>/);
  assert.ok(!approvedInFile().includes('acme-spawner-1'), 'no approval nobody stands for');
  assert.equal(recorded('acme-spawner-1'), undefined);
});

test('--approver never names a plain user', async () => {
  const r = await runTimon(['plugin', 'add', '--approver', 'bob@example.com', spawnerZip(2), '--yes', '--approve-spawn']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /missions: NOT allowed — bob@example\.com is not an active superadmin of this instance/);
  assert.ok(!approvedInFile().includes('acme-spawner-2'));
  assert.equal(recorded('acme-spawner-2'), undefined);
});

test('--approver records the named superadmin, whose rights alone the plugin\'s missions get', async () => {
  const r = await runTimon(['plugin', 'add', spawnerZip(3), '--yes', '--approve-spawn', '--approver', 'OPS@example.com']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /missions: allowed \(pluginPolicy\.spawn\.approved\), at most 5 per 60 min, on the subscription of ops@example\.com/);
  assert.ok(approvedInFile().includes('acme-spawner-3'));
  assert.equal(recorded('acme-spawner-3'), ops.id);

  // A running daemon only reads the approval at its restart: the record must wait for it.
  sweepPluginSpawnApprovers();
  assert.equal(recorded('acme-spawner-3'), ops.id, 'the sweep follows the file, not the live copy');

  setConfig(loadConfig(CONFIG_FILE, { readonly: true }));
  assert.equal(pluginSpawnApprover('acme-spawner-3'), ops.id);
  const launch = resolveLaunchBackend(`claude@${opsClaude.id}`, 'plugin:acme-spawner-3');
  assert.equal(launch.backend, `claude@${opsClaude.id}`);
  const own = ownConnections('claude', 'plugin:acme-spawner-3');
  assert.ok(own.includes(`claude@${opsClaude.id}`));
  assert.ok(!own.includes(`claude@${rootClaude.id}`), 'never the other superadmin\'s subscription');
});

test('with a single active superadmin, --approve-spawn records that one', async () => {
  dbApi.setUserStatus(root.id, 'disabled');
  try {
    const r = await runTimon(['plugin', 'add', spawnerZip(4), '--yes', '--approve-spawn']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /on the subscription of ops@example\.com/);
    assert.equal(recorded('acme-spawner-4'), ops.id);
  } finally {
    dbApi.setUserStatus(root.id, 'active');
  }
});
