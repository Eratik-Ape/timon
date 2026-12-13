/**
 * MCP elicitations, from the `host_request` a codec emits to the answer the
 * process gets: who is asked, what the process hears, and what the audit keeps.
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.TIMON_HOME = mkdtempSync(join(tmpdir(), 'timon-elicitations-'));
process.env.TIMON_RESOURCE_GUARD_ENABLED = '0';
process.env.TIMON_ELICITATION_TIMEOUT_MS = '60';

const { dbApi } = await import('./db.js');
const { bus } = await import('./bus.js');
const {
  answerElicitation, cancelMissionElicitations, ELICITATION_WITHDRAWN_MESSAGE, elicitationFields, listElicitations, routeHostRequest,
  startElicitationExpiry, withdrawHostRequest, withdrawnElicitationMission,
} = await import('./elicitations.js');
const { onQuestionEvent } = await import('./question-bus.js');
const { startNotificationResolver } = await import('./notifications.js');
const { pluginQuestionEventFromBus } = await import('./plugins/question-events.js');
type Answer = import('./backends/types.js').HostRequestAnswer;
type BusEvent = import('./question-bus.js').QuestionBusEvent;

dbApi.createMission('m-chat', 'timon.coder', 'work');
dbApi.createMission('m-task', 'timon.coder', 'work');

const SCHEMA = {
  type: 'object',
  properties: {
    confirm: { type: 'boolean', title: 'Send the email?' },
    note: { type: 'string', maxLength: 20 },
    count: { type: 'integer', minimum: 1, maximum: 5 },
    tone: { type: 'string', enum: ['short', 'long'], enumNames: ['Short', 'Long'] },
    labels: { type: 'array', items: { anyOf: [{ const: 'work', title: 'Work' }, { const: 'home', title: 'Home' }] } },
  },
  required: ['confirm'],
};

let seq = 0;
function request(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'host_request', kind: 'elicitation', requestId: `req-${++seq}`, serverName: 'gmailmcp',
    message: 'Send this email to bob@example.test?', mode: 'form', requestedSchema: SCHEMA, ...extra,
  };
}

/** Routes a request the way `processEvent` does, and records what the process hears. */
function ask(missionId: string, opts: { unattended?: boolean; canAnswer?: boolean; payload?: Record<string, unknown> } = {}) {
  const heard: Array<{ requestId: string; answer: Answer }> = [];
  const payload = opts.payload ?? request();
  routeHostRequest({
    missionId, agent: 'timon.coder', payload, unattended: opts.unattended ?? false,
    answer: opts.canAnswer === false ? null : (requestId, answer) => { heard.push({ requestId, answer }); },
  });
  return { heard, requestId: payload.requestId as string };
}

function lastCard(missionId: string) {
  const all = listElicitations(missionId);
  const card = all[all.length - 1];
  assert.ok(card, 'a card is pending');
  return card;
}

/** The audit lines written since `from`, the first one asserted present. */
function auditSince(missionId: string, from: number): Record<string, unknown> {
  const line = audits(missionId)[from];
  assert.ok(line, 'an audit line was written');
  return line;
}

function audits(missionId: string): Array<Record<string, unknown>> {
  return dbApi.listEvents(missionId)
    .filter((e) => e.type === 'elicitation_resolved')
    .map((e) => JSON.parse(e.payload) as Record<string, unknown>);
}

const user = { kind: 'user' as const, id: 'u-1' };

test('an unattended mission is declined at once, with no card', () => {
  const before = audits('m-task').length;
  const { heard, requestId } = ask('m-task', { unattended: true });
  assert.deepEqual(heard, [{ requestId, answer: { action: 'decline' } }]);
  assert.equal(listElicitations('m-task').length, 0);
  const line = auditSince('m-task', before);
  assert.equal(line.action, 'decline');
  assert.equal(line.origin, 'unattended');
  assert.equal(line.card, false);
  assert.equal(line.server, 'gmailmcp');
});

test('a backend that cannot answer opens no card either', () => {
  const before = audits('m-chat').length;
  ask('m-chat', { canAnswer: false });
  assert.equal(listElicitations('m-chat').length, 0);
  assert.equal(auditSince('m-chat', before).origin, 'provider_cannot_answer');
});

test('an unknown kind of host request is declined at once', () => {
  const { heard } = ask('m-chat', { payload: { type: 'host_request', kind: 'sampling', requestId: 'r-x' } });
  assert.deepEqual(heard, [{ requestId: 'r-x', answer: { action: 'decline' } }]);
  assert.equal(listElicitations('m-chat').length, 0);
});

test('accept forwards the content, and the audit keeps only the field names', () => {
  const events: BusEvent[] = [];
  const stop = onQuestionEvent((ev) => events.push(ev));
  const before = audits('m-chat').length;
  const { heard, requestId } = ask('m-chat');
  const card = lastCard('m-chat');
  assert.equal(card.serverName, 'gmailmcp');
  assert.equal(card.acceptable, true);
  assert.deepEqual(card.fields.map((f) => f.name), ['confirm', 'note', 'count', 'tone', 'labels']);
  assert.deepEqual(card.fields.find((f) => f.name === 'labels')?.options, ['work', 'home']);
  assert.deepEqual(card.fields.find((f) => f.name === 'tone')?.optionLabels, ['Short', 'Long']);
  assert.equal(heard.length, 0, 'the process waits');

  const content = { confirm: true, note: 'secret-value', count: 2, tone: 'short', labels: ['work'] };
  assert.deepEqual(answerElicitation(card.id, { action: 'accept', content }, user), { ok: true });
  assert.deepEqual(heard, [{ requestId, answer: { action: 'accept', content } }]);
  assert.equal(listElicitations('m-chat').length, 0);

  const line = auditSince('m-chat', before);
  assert.deepEqual(line.fields, ['confirm', 'note', 'count', 'tone', 'labels']);
  assert.equal(line.action, 'accept');
  assert.equal(line.origin, 'user');
  assert.equal(line.message, 'Send this email to bob@example.test?');
  assert.ok(!JSON.stringify(dbApi.listEvents('m-chat')).includes('secret-value'), 'no value is ever persisted');

  stop();
  assert.deepEqual(events.map((e) => [e.type, e.question.kind]), [['pending', 'elicitation'], ['resolved', 'elicitation']]);
  const [pending, resolved] = events;
  assert.ok(pending && resolved?.type === 'resolved' && resolved.status === 'answered');
  assert.equal(pluginQuestionEventFromBus(pending), null, 'no plugin hears of an elicitation');
});

test('content that does not fit the form is refused, and the card stays', () => {
  const { heard } = ask('m-chat');
  const card = lastCard('m-chat');
  const wrong: Array<Record<string, unknown>> = [
    {},
    { confirm: 'yes' },
    { confirm: true, note: 'x'.repeat(21) },
    { confirm: true, count: 1.5 },
    { confirm: true, count: 9 },
    { confirm: true, tone: 'medium' },
    { confirm: true, labels: ['garden'] },
    { confirm: true, extra: 'x' },
  ];
  for (const content of wrong) {
    const result = answerElicitation(card.id, { action: 'accept', content: content as Record<string, string> }, user);
    assert.equal(result.ok, false, JSON.stringify(content));
  }
  assert.equal(answerElicitation(card.id, { action: 'decline', content: { confirm: true } }, user).ok, false, 'a decline carries nothing');
  assert.equal(heard.length, 0);
  assert.equal(listElicitations('m-chat').length, 1);
  assert.deepEqual(answerElicitation(card.id, { action: 'decline' }, user), { ok: true });
});

test('decline and cancel reach the process as given', () => {
  for (const action of ['decline', 'cancel'] as const) {
    const { heard, requestId } = ask('m-chat');
    const card = lastCard('m-chat');
    assert.deepEqual(answerElicitation(card.id, { action }, user), { ok: true });
    assert.deepEqual(heard, [{ requestId, answer: { action } }]);
    assert.equal(answerElicitation(card.id, { action }, user).ok, false, 'answered once');
  }
});

test('a url elicitation is accepted without content, and only on an http(s) address', () => {
  const { heard } = ask('m-chat', { payload: request({ mode: 'url', url: 'https://accounts.example.test/consent', requestedSchema: null }) });
  const card = lastCard('m-chat');
  assert.equal(card.url, 'https://accounts.example.test/consent');
  assert.equal(answerElicitation(card.id, { action: 'accept', content: { a: 'b' } }, user).ok, false);
  assert.deepEqual(answerElicitation(card.id, { action: 'accept' }, user), { ok: true });
  assert.deepEqual(heard[0]?.answer, { action: 'accept' });

  ask('m-chat', { payload: request({ mode: 'url', url: 'javascript:alert(1)', requestedSchema: null }) });
  const bad = lastCard('m-chat');
  assert.equal(bad.url, null);
  assert.equal(bad.acceptable, false);
  assert.equal(answerElicitation(bad.id, { action: 'accept' }, user).ok, false);
  answerElicitation(bad.id, { action: 'cancel' }, user);
});

test('a required field Timon cannot render makes the request decline-only', () => {
  const { fields, unsupportedRequired } = elicitationFields({
    type: 'object', properties: { address: { type: 'object' }, ok: { type: 'boolean' } }, required: ['address'],
  });
  assert.deepEqual(fields.map((f) => f.name), ['ok']);
  assert.equal(unsupportedRequired, true);
});

test('nobody answers in time: the process hears cancel and the card is retired', async () => {
  const before = audits('m-chat').length;
  const { heard, requestId } = ask('m-chat');
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(heard, [{ requestId, answer: { action: 'cancel' } }]);
  assert.equal(listElicitations('m-chat').length, 0);
  assert.equal(auditSince('m-chat', before).origin, 'timeout');
});

test('a stopped turn or an ended mission cancels the open cards', () => {
  const stop = startElicitationExpiry();
  try {
    const a = ask('m-chat');
    assert.equal(cancelMissionElicitations('m-chat', 'interrupted'), 1);
    assert.deepEqual(a.heard[0]?.answer, { action: 'cancel' });

    const b = ask('m-chat');
    bus.publish({ kind: 'mission_complete', missionId: 'm-chat', status: 'completed', exitCode: 0, reason: null });
    assert.deepEqual(b.heard[0]?.answer, { action: 'cancel' });
    assert.equal(listElicitations('m-chat').length, 0);
    const origins = audits('m-chat').slice(-2).map((l) => l.origin);
    assert.deepEqual(origins, ['interrupted', 'mission_end']);
  } finally {
    stop();
  }
});

test('TODO #1310: the CLI gives a request up, the card closes unanswered and a late answer is told why', () => {
  const events: BusEvent[] = [];
  const stop = onQuestionEvent((ev) => events.push(ev));
  const before = audits('m-chat').length;
  const { heard, requestId } = ask('m-chat');
  const other = ask('m-task');
  const card = lastCard('m-chat');

  // Another mission's id, or an unreadable payload, retires nothing.
  assert.equal(withdrawHostRequest('m-task', { type: 'host_request_cancelled', requestId }), false);
  assert.equal(withdrawHostRequest('m-chat', { type: 'host_request_cancelled' }), false);
  assert.equal(withdrawHostRequest('m-chat', null), false);
  assert.equal(listElicitations('m-chat').length, 1);

  assert.equal(withdrawHostRequest('m-chat', { type: 'host_request_cancelled', requestId }), true);
  assert.equal(listElicitations('m-chat').length, 0);
  assert.deepEqual(heard, [], 'nothing is written to a CLI that stopped waiting');
  assert.equal(withdrawnElicitationMission(card.id), 'm-chat');
  const line = auditSince('m-chat', before);
  assert.equal(line.action, 'cancel');
  assert.equal(line.origin, 'withdrawn');
  assert.equal(line.card, true);
  stop();
  const resolved = events.find((e) => e.type === 'resolved' && e.question.id === card.id);
  assert.ok(resolved?.type === 'resolved' && resolved.status === 'expired' && resolved.decisionOrigin === 'client_disconnected');

  // The person answers from a page that still shows it.
  assert.deepEqual(answerElicitation(card.id, { action: 'accept', content: { confirm: true } }, user),
    { ok: false, code: 'withdrawn', message: ELICITATION_WITHDRAWN_MESSAGE });
  assert.equal(heard.length, 0);
  assert.equal(withdrawHostRequest('m-chat', { type: 'host_request_cancelled', requestId }), false, 'once only');

  // The other mission's card was left alone.
  assert.equal(listElicitations('m-task').length, 1);
  cancelMissionElicitations('m-task', 'interrupted');
  assert.deepEqual(other.heard[0]?.answer, { action: 'cancel' });
});

test('a process that throws on the answer does not break the daemon', () => {
  routeHostRequest({
    missionId: 'm-chat', agent: 'timon.coder', payload: request(), unattended: false,
    answer: () => { throw new Error('stdin closed'); },
  });
  const card = lastCard('m-chat');
  assert.deepEqual(answerElicitation(card.id, { action: 'decline' }, user), { ok: true });
});

test('an open card posts an action_required notification, and every way it closes retires it', () => {
  const stop = startNotificationResolver();
  const mine = (anchor: string) => dbApi.listActiveNotificationsByMission('m-chat', 'action_required').filter((n) => n.anchor === anchor);
  try {
    // Answered by the person.
    ask('m-chat');
    const answered = lastCard('m-chat');
    const [note] = mine(answered.id);
    assert.ok(note, 'the card was announced');
    assert.equal(note.urgent, 1);
    assert.equal(note.mission_id, 'm-chat');
    assert.equal(note.expires_at, answered.expiresAt);
    assert.match(note.title, /gmailmcp/);
    assert.equal(JSON.parse(note.message_code ?? '{}').code, 'elicitation_requested');
    answerElicitation(answered.id, { action: 'decline' }, user);
    assert.equal(mine(answered.id).length, 0, 'answered');

    // Cancelled with the turn.
    ask('m-chat');
    const stopped = lastCard('m-chat');
    assert.equal(mine(stopped.id).length, 1);
    cancelMissionElicitations('m-chat', 'interrupted');
    assert.equal(mine(stopped.id).length, 0, 'cancelled');

    // Given up by the CLI.
    const { requestId } = ask('m-chat');
    const withdrawn = lastCard('m-chat');
    assert.equal(mine(withdrawn.id).length, 1);
    withdrawHostRequest('m-chat', { type: 'host_request_cancelled', requestId });
    assert.equal(mine(withdrawn.id).length, 0, 'withdrawn');

    // A request declined at once opens no card, so notifies nobody.
    const before = dbApi.listActiveNotificationsByMission('m-chat', 'action_required').length;
    ask('m-chat', { unattended: true });
    assert.equal(dbApi.listActiveNotificationsByMission('m-chat', 'action_required').length, before);
  } finally {
    stop();
  }
});

test('a card nobody answers in time retires its notification', async () => {
  const stop = startNotificationResolver();
  try {
    ask('m-chat');
    const card = lastCard('m-chat');
    const live = () => dbApi.listActiveNotificationsByMission('m-chat', 'action_required').filter((n) => n.anchor === card.id);
    assert.equal(live().length, 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(listElicitations('m-chat').filter((v) => v.id === card.id).length, 0, 'timed out');
    assert.equal(live().length, 0);
  } finally {
    stop();
  }
});
