import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forwardMode, shouldForward, formatNotification, usablePublicUrl, pickNew, forwardOnce, type ForwardableNotification } from './notifyForward';

const n = (id: string, type: string, urgent = 0, created_at = 1): ForwardableNotification =>
  ({ id, type, urgent, title: `t-${id}`, body: null, created_at });

test('the default mode forwards nothing', () => {
  assert.equal(forwardMode({}), 'none');
  assert.equal(forwardMode({ forward_notifications: 'bogus' as never }), 'none');
  for (const type of ['report', 'alert', 'action_required']) assert.equal(shouldForward('none', n('a', type, 1)), false);
});

test('urgent mode lets urgent alerts and action_required through only', () => {
  assert.equal(shouldForward('urgent', n('a', 'alert', 1)), true);
  assert.equal(shouldForward('urgent', n('a', 'alert', 0)), false);
  assert.equal(shouldForward('urgent', n('a', 'action_required')), true);
  assert.equal(shouldForward('urgent', n('a', 'report')), false);
});

test('all mode forwards every type', () => {
  for (const type of ['report', 'alert', 'action_required']) assert.equal(shouldForward('all', n('a', type)), true);
});

test('the link appears only for a reachable public URL', () => {
  assert.equal(usablePublicUrl('http://timon.localhost'), null);
  assert.equal(usablePublicUrl('http://127.0.0.1:3000'), null);
  assert.equal(usablePublicUrl(undefined), null);
  assert.equal(usablePublicUrl('https://timon.example.com/'), 'https://timon.example.com');
  const base = { type: 'alert', urgent: 1, title: 'Disk full', body: 'x'.repeat(500) };
  const withLink = formatNotification(base, 'https://timon.example.com');
  assert.match(withLink, /^Alert \(urgent\): Disk full\n/);
  assert.ok(withLink.endsWith('https://timon.example.com/notifications'));
  assert.ok(withLink.length < 520);
  assert.ok(!formatNotification(base, null).includes('http'));
});

test('pickNew skips seen and dismissed cards and sorts oldest first', () => {
  const seen = new Set(['old']);
  const rows = [n('b', 'alert', 1, 3), n('old', 'alert', 1, 1), { ...n('gone', 'alert', 1, 2), dismissed_at: 5 }, n('a', 'action_required', 0, 2), n('r', 'report', 0, 4)];
  assert.deepEqual(pickNew('urgent', rows, seen).map((x) => x.id), ['a', 'b']);
  assert.deepEqual(pickNew('urgent', rows, seen), [], 'a second round sends nothing again');
});

test('forwardOnce sends only new matching cards to the allowed chats, never on the first round', async () => {
  const sent: [number, string][] = [];
  let rows = [n('1', 'alert', 1)];
  process.env.TEST_FWD_BOT = 'secret-token';
  const cfg = { type: 'telegram' as const, bot_token_env: 'TEST_FWD_BOT', default_agent: 'a', allowed_chat_ids: [10, 11], forward_notifications: 'urgent' as const };
  const deps = {
    channels: () => [{ name: 'tg', config: cfg }, { name: 'open', config: { ...cfg, allowed_chat_ids: [] } }],
    list: async () => rows, send: async (_t: string, chat: number, text: string) => { sent.push([chat, text]); }, publicUrl: null,
  };
  const seen = new Map<string, Set<string>>();
  await forwardOnce(seen, deps);
  assert.equal(sent.length, 0, 'existing cards are not replayed');
  rows = [n('2', 'report'), n('3', 'action_required'), ...rows];
  await forwardOnce(seen, deps);
  assert.deepEqual(sent.map(([c]) => c), [10, 11]);
  assert.match(sent[0]![1], /^Action required: t-3/);
  assert.ok(!sent.some(([, t]) => t.includes('secret-token')));
});
