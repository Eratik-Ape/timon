import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findPluginPermissionRequest, notificationPermissionTarget, type PluginPermissionRequest,
} from './plugin-permission-requests';

const spawn: PluginPermissionRequest = {
  id: '39a3c2a8-a550-43cb-bede-3de654aeaaf7',
  pluginId: 'incident-relay',
  scope: { kind: 'missions:spawn' },
  createdAt: 10,
};
const http: PluginPermissionRequest = {
  ...spawn,
  id: '12fe6195-e9bc-4fa2-9073-6eb011a36ea6',
  scope: { kind: 'http:outbound', host: '*.status.example' },
};
const card = {
  type: 'action_required',
  anchor: 'plugin-spawn:incident-relay',
  created_at: 20,
  message_code: JSON.stringify({ code: 'plugin_spawn_requested', params: { pluginId: spawn.pluginId } }),
};

test('a spawn card can review only the matching spawn request that already existed when it was raised', () => {
  const target = notificationPermissionTarget(card);
  assert.ok(target);
  assert.deepEqual(findPluginPermissionRequest([http, spawn], target), spawn);
  assert.equal(findPluginPermissionRequest([{ ...spawn, createdAt: 21 }], target), undefined);
  assert.equal(findPluginPermissionRequest([{ ...spawn, pluginId: 'another-plugin' }], target), undefined);
});

test('quota, dismissed and unrelated cards have no permission action', () => {
  assert.equal(notificationPermissionTarget({ ...card, dismissed_at: 30 }), null);
  assert.equal(notificationPermissionTarget({ ...card, type: 'report' }), null);
  assert.equal(notificationPermissionTarget({ ...card, anchor: 'plugin-spawn:another-plugin' }), null);
  assert.equal(notificationPermissionTarget({ ...card, message_code: '{"code":"plugin_spawn_quota"}' }), null);
});

test('a request-specific card selects an exact request ID, including HTTP wildcard scope', () => {
  const target = notificationPermissionTarget({ ...card, anchor: `plugin-permission:${http.id}` });
  assert.ok(target);
  assert.deepEqual(findPluginPermissionRequest([spawn, http], target), http);
  assert.equal(notificationPermissionTarget({ ...card, anchor: `plugin-permission:${http.id}:extra` }), null);
});
