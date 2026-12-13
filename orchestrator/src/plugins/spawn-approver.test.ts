/**
 * An approval given from the app before approvers were recorded gets its
 * approver back from the audit log, never someone else.
 */
import { createTestAccount } from '../../tests/helpers/accounts.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TIMON_HOME = mkdtempSync(join(tmpdir(), 'timon-spawn-approver-'));
await import('../../tests/helpers/paid-license.js');

const { dbApi } = await import('../db.js');
const { config, setConfig } = await import('../config/load.js');
const { backfillPluginSpawnApprovers, forgetPluginSpawnApprover, pluginSpawnApprover, recordPluginSpawnApprover } =
  await import('./spawn-approver.js');

const user = (email: string) =>
  createTestAccount(dbApi, { email, name: email.split('@')[0]!, passwordHash: 'x', isSuperadmin: true });
const rom = user('rom@example.com');
const ada = user('ada@example.com');

const approveLive = (ids: string[]) => {
  const live = config();
  setConfig({ ...live, pluginPolicy: { ...live.pluginPolicy, spawn: { ...live.pluginPolicy.spawn, approved: ids } } });
};
const audit = (userId: string | null, action: string, target: string, at: number) =>
  dbApi.insertAuditLog({ userId, action, target, at });

test('an approval from the sheet or the bell, before approvers existed, names its author', () => {
  audit(rom.id, 'plugins.policy.grant', 'sheet-plugin:missions:spawn', 1_000);
  audit(ada.id, 'plugins.spawn.approve', 'install-plugin', 2_000);
  approveLive(['sheet-plugin', 'install-plugin']);
  backfillPluginSpawnApprovers(['sheet-plugin', 'install-plugin']);
  assert.equal(pluginSpawnApprover('sheet-plugin'), rom.id);
  assert.equal(pluginSpawnApprover('install-plugin'), ada.id);
});

test('a recorded approver is never replaced by an older audit row', () => {
  audit(rom.id, 'plugins.policy.grant', 'kept:missions:spawn', 1_000);
  recordPluginSpawnApprover('kept', ada.id);
  approveLive(['kept']);
  backfillPluginSpawnApprovers(['kept']);
  assert.equal(pluginSpawnApprover('kept'), ada.id);
  forgetPluginSpawnApprover('kept');
});

test('only the latest gesture counts: a withdrawal after the grant names nobody', () => {
  audit(rom.id, 'plugins.policy.grant', 'withdrawn:missions:spawn', 1_000);
  audit(rom.id, 'plugins.policy.withdraw', 'withdrawn:missions:spawn', 2_000);
  approveLive(['withdrawn']);
  backfillPluginSpawnApprovers(['withdrawn']);
  assert.equal(pluginSpawnApprover('withdrawn'), null);
});

test('an author who no longer has an active account, or a row without a person, names nobody', () => {
  const gone = user('gone@example.com');
  dbApi.setUserStatus(gone.id, 'disabled');
  audit(gone.id, 'plugins.policy.grant', 'orphan:missions:spawn', 1_000);
  audit(null, 'plugins.policy.grant', 'tokened:missions:spawn', 1_000);
  approveLive(['orphan', 'tokened']);
  backfillPluginSpawnApprovers(['orphan', 'tokened']);
  assert.equal(pluginSpawnApprover('orphan'), null);
  assert.equal(pluginSpawnApprover('tokened'), null);
});

test('a plugin the file does not approve gets no approver, and another plugin\'s rows never count', () => {
  audit(rom.id, 'plugins.policy.grant', 'other:missions:spawn', 1_000);
  audit(rom.id, 'plugins.policy.grant', 'other-two:http:outbound:example.com', 1_000);
  approveLive(['other-two']);
  backfillPluginSpawnApprovers(['other-two']);
  assert.equal(pluginSpawnApprover('other-two'), null);
  approveLive([]);
  backfillPluginSpawnApprovers([]);
  assert.equal(pluginSpawnApprover('other'), null);
});
