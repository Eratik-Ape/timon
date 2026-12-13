/**
 * TODO #52 — which account a mission runs on, checked at every launch.
 */
import { createTestAccount } from '../../tests/helpers/accounts.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TIMON_HOME = mkdtempSync(join(tmpdir(), 'timon-account-launch-'));
await import('../../tests/helpers/paid-license.js');

const { dbApi } = await import('../db.js');
const accounts = await import('./accounts.js');
const {
  BackendAccountError, accountInstanceRefusal, launchBackendName, launchForMission, missionAccountId, ownConnections, resolveLaunchBackend,
} = await import('./account-launch.js');
const { config, setConfig } = await import('../config/load.js');
const { forgetPluginSpawnApprover, forgetPluginSpawnApproversNotIn, pluginSpawnApprover, recordPluginSpawnApprover } =
  await import('../plugins/spawn-approver.js');
const listInstance = (backend: string) => accounts.listBackendAccounts(backend).find((row) => row.owner_user_id === null);

const user = (email: string, isSuperadmin = false) =>
  createTestAccount(dbApi, { email, name: email.split('@')[0]!, passwordHash: 'x', isSuperadmin });
const admin = user('admin@example.com', true);
const ada = user('ada@example.com');
const bob = user('bob@example.com');

const refusal = (fn: () => unknown, code: string) => {
  assert.throws(fn, (err: unknown) => err instanceof BackendAccountError && err.code === code);
};

test('a backend without accounts runs on the host sign-in for everyone', () => {
  for (const owner of [admin.id, ada.id, null, 'plugin:acme']) {
    assert.deepEqual(resolveLaunchBackend('codex', owner), { backend: 'codex', account: null, foreign: false });
  }
});

const adaClaude = accounts.createBackendAccount({ backend: 'claude', name: 'Ada', ownerUserId: ada.id });
const bobClaude = accounts.createBackendAccount({ backend: 'claude', name: 'Bob', ownerUserId: bob.id });

test('a user runs on their own account and never on someone else\'s', () => {
  const own = resolveLaunchBackend(`claude@${adaClaude.id}`, ada.id);
  assert.equal(own.backend, `claude@${adaClaude.id}`);
  assert.equal(own.foreign, false);
  refusal(() => resolveLaunchBackend(`claude@${bobClaude.id}`, ada.id), 'forbidden');
});

test('a bare backend resolves to the user\'s own account', () => {
  assert.equal(resolveLaunchBackend('claude', ada.id).backend, `claude@${adaClaude.id}`);
  assert.equal(resolveLaunchBackend('claude', bob.id).backend, `claude@${bobClaude.id}`);
});

test('without an assigned account the mission fails, not on the superadmin\'s sign-in', () => {
  const eve = user('eve@example.com');
  refusal(() => resolveLaunchBackend('claude', eve.id), 'unassigned');
  assert.match(String((() => { try { resolveLaunchBackend('claude', eve.id); } catch (e) { return (e as Error).message; } })()),
    /No claude account is assigned/);
});

test('a granted account is usable, and its use is audited once per mission', () => {
  const carl = user('carl@example.com');
  accounts.grantBackendAccount(bobClaude.id, carl.id, admin.id);
  const launch = resolveLaunchBackend('claude', carl.id);
  assert.equal(launch.backend, `claude@${bobClaude.id}`);
  assert.equal(launch.foreign, true);
  const before = dbApi.listAuditLog().filter((row) => row.action === 'backend_account.use').length;
  assert.equal(launchForMission('mission-carl', 'claude', carl.id).backend, launch.backend);
  assert.equal(launchForMission('mission-carl', 'claude', carl.id).backend, launch.backend);
  const rows = dbApi.listAuditLog().filter((row) => row.action === 'backend_account.use');
  assert.equal(rows.length, before + 1);
  assert.equal(rows[0]!.user_id, carl.id);
  assert.equal(rows[0]!.target, `claude@${bobClaude.id} mission:mission-carl`);
  assert.equal(missionAccountId('mission-carl'), bobClaude.id);

  accounts.revokeBackendAccountGrant(bobClaude.id, carl.id);
  refusal(() => resolveLaunchBackend(`claude@${bobClaude.id}`, carl.id), 'forbidden');
});

test('the superadmin may use every account, audited when it is not theirs', () => {
  const launch = resolveLaunchBackend(`claude@${adaClaude.id}`, admin.id);
  assert.equal(launch.foreign, true);
  assert.deepEqual(resolveLaunchBackend('claude', admin.id), { backend: 'claude', account: null, foreign: false });
});

test('a deleted account fails clearly instead of falling back', () => {
  const gone = accounts.createBackendAccount({ backend: 'claude', name: 'Gone', ownerUserId: ada.id });
  accounts.deleteBackendAccount(gone.id);
  refusal(() => resolveLaunchBackend(`claude@${gone.id}`, ada.id), 'missing');
  refusal(() => resolveLaunchBackend(`claude@${gone.id}`, admin.id), 'missing');
  assert.equal(launchBackendName(`claude@${gone.id}`, ada.id), `claude@${gone.id}`);
});

test('an account that must sign in again is refused', () => {
  const tired = accounts.createBackendAccount({ backend: 'claude', name: 'Tired', ownerUserId: ada.id });
  accounts.setBackendAccountStatus(tired.id, 'reauth');
  refusal(() => resolveLaunchBackend(`claude@${tired.id}`, ada.id), 'reauth');
  accounts.deleteBackendAccount(tired.id);
});

test('a mission without an owner runs on the instance account, never on a user\'s', () => {
  assert.deepEqual(resolveLaunchBackend('claude', null), { backend: 'claude', account: null, foreign: false });
  refusal(() => resolveLaunchBackend(`claude@${adaClaude.id}`, null), 'forbidden');

  const machine = accounts.createBackendAccount({ backend: 'claude', name: 'Machine', ownerUserId: null });
  for (const owner of [null, 'plugin:acme']) {
    const launch = resolveLaunchBackend('claude', owner);
    assert.equal(launch.backend, `claude@${machine.id}`);
    assert.equal(launch.foreign, false);
  }
  assert.equal(resolveLaunchBackend('claude', admin.id).backend, 'claude', 'the superadmin keeps the host sign-in');
});

test('an account a user adds for themselves does not cut the others off the host sign-in', () => {
  const dan = user('dan@example.com');
  const eve = user('eve2@example.com');
  const own = accounts.createBackendAccount({ backend: 'codex', name: 'Dan', ownerUserId: dan.id, createdBy: dan.id });
  assert.equal(resolveLaunchBackend('codex', dan.id).backend, `codex@${own.id}`);
  assert.deepEqual(resolveLaunchBackend('codex', eve.id), { backend: 'codex', account: null, foreign: false });
  const given = accounts.createBackendAccount({ backend: 'codex', name: 'Given', ownerUserId: dan.id, createdBy: admin.id });
  refusal(() => resolveLaunchBackend('codex', eve.id), 'unassigned');
  accounts.deleteBackendAccount(given.id);
  accounts.deleteBackendAccount(own.id);
});

test('the host sign-in is frozen too: an account set up later does not move a running mission', () => {
  assert.equal(launchForMission('mission-cron', 'codex', null).backend, 'codex');
  const machine = accounts.createBackendAccount({ backend: 'codex', name: 'Machine', ownerUserId: null });
  assert.equal(launchForMission('mission-cron', 'codex', null).backend, 'codex', 'same mission, same sign-in');
  assert.equal(missionAccountId('mission-cron'), null);
  assert.equal(launchForMission('mission-cron-2', 'codex', null).backend, `codex@${machine.id}`, 'a new mission takes the account');
  assert.equal(missionAccountId('mission-cron-2'), machine.id);
  accounts.setBackendAccountStatus(machine.id, 'reauth');
  refusal(() => launchForMission('mission-cron-2', 'codex', null), 'reauth');
  accounts.deleteBackendAccount(machine.id);
  refusal(() => launchForMission('mission-cron-2', 'codex', null), 'missing');
});

/* ── A plugin job runs on the subscription of the person who allowed it ── */

const approve = (pluginId: string, approved: boolean) => {
  const live = config();
  const list = live.pluginPolicy.spawn.approved.filter((id) => id !== pluginId);
  setConfig({ ...live, pluginPolicy: { ...live.pluginPolicy, spawn: { ...live.pluginPolicy.spawn, approved: approved ? [...list, pluginId] : list } } });
};
const message = (fn: () => unknown): string => {
  try { fn(); } catch (err) { return (err as Error).message; }
  return '';
};

test('a plugin job with no recorded approver runs on the single superadmin\'s rights', () => {
  const launch = resolveLaunchBackend(`claude@${adaClaude.id}`, 'plugin:solo');
  assert.equal(launch.backend, `claude@${adaClaude.id}`);
  assert.equal(launch.foreign, true, 'a plugin owns no subscription: audited');
  assert.equal(accountInstanceRefusal(`claude@${adaClaude.id}`, 'plugin:solo'), null);
  assert.equal(resolveLaunchBackend('codex', 'plugin:solo').backend, 'codex', 'the host sign-in, as for the superadmin');
});

test('a plugin job runs on its recorded approver\'s accounts and grants, never on anyone else\'s', () => {
  approve('acme', true);
  recordPluginSpawnApprover('acme', ada.id);
  try {
    const own = resolveLaunchBackend(`claude@${adaClaude.id}`, 'plugin:acme');
    assert.equal(own.backend, `claude@${adaClaude.id}`);
    assert.equal(own.foreign, true);
    refusal(() => resolveLaunchBackend(`claude@${bobClaude.id}`, 'plugin:acme'), 'forbidden');
    assert.match(message(() => resolveLaunchBackend(`claude@${bobClaude.id}`, 'plugin:acme')),
      /not assigned to the person who allowed this plugin to start missions/);
    assert.match(String(accountInstanceRefusal(`claude@${bobClaude.id}`, 'plugin:acme')), /person who allowed this plugin/);

    accounts.grantBackendAccount(bobClaude.id, ada.id, admin.id);
    assert.equal(resolveLaunchBackend(`claude@${bobClaude.id}`, 'plugin:acme').backend, `claude@${bobClaude.id}`);
    accounts.revokeBackendAccountGrant(bobClaude.id, ada.id);

    const instance = listInstance('claude');
    assert.ok(instance, 'an instance account was set up by an earlier test');
    assert.equal(resolveLaunchBackend('claude', 'plugin:acme').backend, `claude@${instance.id}`,
      'a bare backend keeps the instance account a plugin job ran on before');
    assert.equal(resolveLaunchBackend('claude', 'plugin:acme').foreign, false);

    const connections = ownConnections('claude', 'plugin:acme');
    assert.ok(connections.includes(`claude@${adaClaude.id}`));
    assert.ok(!connections.includes(`claude@${bobClaude.id}`), 'never another user\'s subscription, even for a quota fallback');
  } finally {
    forgetPluginSpawnApprover('acme');
    approve('acme', false);
  }
});

test('a recorded approver only counts while the approval stands', () => {
  recordPluginSpawnApprover('stale', bob.id);
  approve('stale', false);
  assert.equal(pluginSpawnApprover('stale'), null);
  // Falls to the single superadmin, who may use every account.
  assert.equal(resolveLaunchBackend(`claude@${adaClaude.id}`, 'plugin:stale').backend, `claude@${adaClaude.id}`);
  approve('stale', true);
  forgetPluginSpawnApproversNotIn([]);
  assert.equal(pluginSpawnApprover('stale'), null, 'the sweep drops a record whose approval went');
  approve('stale', false);
});

test('a plugin job keeps its account from one turn to the next, and the use is audited under the plugin', () => {
  approve('acme', true);
  recordPluginSpawnApprover('acme', ada.id);
  try {
    const first = launchForMission('mission-plugin', `claude@${adaClaude.id}`, 'plugin:acme');
    const second = launchForMission('mission-plugin', `claude@${adaClaude.id}`, 'plugin:acme');
    assert.equal(second.backend, first.backend);
    assert.equal(missionAccountId('mission-plugin'), adaClaude.id);
    const rows = dbApi.listAuditLog().filter((row) => row.action === 'backend_account.use' && row.target.endsWith('mission:mission-plugin'));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.actor, 'plugin:acme');
    assert.equal(rows[0]!.user_id, null);
  } finally {
    forgetPluginSpawnApprover('acme');
    approve('acme', false);
  }
});

test('an approver who no longer has an active account is not replaced by someone else', () => {
  const gone = user('gone@example.com', true);
  approve('orphan', true);
  recordPluginSpawnApprover('orphan', gone.id);
  dbApi.setUserStatus(gone.id, 'disabled');
  try {
    refusal(() => resolveLaunchBackend(`claude@${adaClaude.id}`, 'plugin:orphan'), 'forbidden');
    assert.match(message(() => resolveLaunchBackend(`claude@${adaClaude.id}`, 'plugin:orphan')),
      /no longer has an active account: allow the plugin again from its sheet in Plugins/);
  } finally {
    forgetPluginSpawnApprover('orphan');
    approve('orphan', false);
  }
});

// Last: a second superadmin changes the rule for every plugin without an approver.
test('with several superadmins and no recorded approver, a plugin job is refused with what to do', () => {
  user('admin2@example.com', true);
  refusal(() => resolveLaunchBackend(`claude@${adaClaude.id}`, 'plugin:solo'), 'forbidden');
  assert.match(message(() => resolveLaunchBackend(`claude@${adaClaude.id}`, 'plugin:solo')),
    /cannot tell who that is: allow the plugin from its sheet in Plugins/);
  assert.match(String(accountInstanceRefusal(`claude@${adaClaude.id}`, 'plugin:solo')), /allow the plugin from its sheet in Plugins/);

  approve('acme', true);
  recordPluginSpawnApprover('acme', admin.id);
  assert.equal(resolveLaunchBackend(`claude@${adaClaude.id}`, 'plugin:acme').backend, `claude@${adaClaude.id}`,
    'a recorded approver still names whose rights apply');
  forgetPluginSpawnApprover('acme');
  approve('acme', false);
});
