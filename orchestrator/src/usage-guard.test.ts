import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearUsage, noteSteps, noteTokens, usageWarning, type UsageTrip } from './usage-guard.js';
import { describeInterruption, isInterruptionReason, isRequeueableInterruption } from './interruption.js';

const call = (n = 1) => ({ message: { content: Array.from({ length: n }, () => ({ type: 'tool_use', id: 'x', name: 'Bash', input: {} })) } });
const text = { message: { content: [{ type: 'text', text: 'hi' }] } };

test('steps: 0 is off, whatever the count', () => {
  for (let i = 0; i < 50; i++) assert.equal(noteSteps('m-off', 'assistant', call(), 0), null);
  clearUsage('m-off');
});

test('steps: warned at 80 %, stopped at the limit, once each', () => {
  const m = 'm-steps';
  const trips: (UsageTrip | null)[] = [];
  for (let i = 0; i < 10; i++) trips.push(noteSteps(m, 'assistant', call(), 10));
  assert.equal(trips.findIndex((t) => t !== null), 7, 'warned on the 8th call');
  assert.equal(trips[7]?.verdict, 'warn');
  assert.ok(trips.slice(8, 9).every((t) => t === null), 'one warning only');
  assert.equal(trips[9]?.verdict, 'stop');
  assert.equal(trips[9]?.kind, 'steps');
  assert.match(usageWarning(trips[7]!), /8 of the 10 tool calls/);
  clearUsage(m);
});

test('steps: text turns do not count, a result starts the count again', () => {
  const m = 'm-steps-reset';
  for (let i = 0; i < 20; i++) assert.equal(noteSteps(m, 'assistant', text, 5), null);
  for (let i = 0; i < 3; i++) noteSteps(m, 'assistant', call(), 5);
  noteSteps(m, 'result', {}, 5);
  for (let i = 0; i < 3; i++) assert.equal(noteSteps(m, 'assistant', call(), 5), null, 'a new turn');
  clearUsage(m);
});

test('steps: several calls in one event and a limit of 1 stop at once', () => {
  assert.equal(noteSteps('m-many', 'assistant', call(6), 5)?.verdict, 'stop');
  assert.equal(noteSteps('m-one', 'assistant', call(), 1)?.verdict, 'stop');
  clearUsage('m-many'); clearUsage('m-one');
});

test('tokens: per-turn usage is added turn after turn, warned at 80 % then stopped', () => {
  const m = 'm-tok';
  const opts = { cumulative: false };
  assert.equal(noteTokens(m, { input_tokens: 300, output_tokens: 100 }, 1000, opts), null);
  assert.equal(noteTokens(m, { input_tokens: 250, output_tokens: 100 }, 1000, opts), null);
  const warn = noteTokens(m, { input_tokens: 50, output_tokens: 50 }, 1000, opts);
  assert.equal(warn?.verdict, 'warn');
  assert.equal(warn?.used, 850);
  assert.equal(noteTokens(m, { input_tokens: 40, output_tokens: 0 }, 1000, opts), null, 'one warning only');
  assert.equal(noteTokens(m, { input_tokens: 110, output_tokens: 0 }, 1000, opts)?.verdict, 'stop');
  clearUsage(m);
});

test('tokens: a cumulative backend (Codex) adds the growth, not each figure', () => {
  const cumulative = 'm-codex';
  const perTurn = 'm-claude';
  // Codex reports 100, 250, 400 for turns of 100, 150, 150 tokens: 400 in all.
  const codex = [100, 250, 400].map((n) => noteTokens(cumulative, { input_tokens: n, output_tokens: 0 }, 10_000, { cumulative: true }));
  assert.deepEqual(codex, [null, null, null]);
  // The same three turns on a per-turn backend.
  [100, 150, 150].forEach((n) => noteTokens(perTurn, { input_tokens: n, output_tokens: 0 }, 10_000, { cumulative: false }));
  // Both sit at 400: prove it from the ceiling, 401 is the first to stop.
  assert.equal(noteTokens(cumulative, { input_tokens: 400, output_tokens: 0 }, 400, { cumulative: true })?.verdict, 'stop');
  assert.equal(noteTokens(perTurn, { input_tokens: 0, output_tokens: 0 }, 400, { cumulative: false })?.verdict, 'stop');
  // Summing the cumulative figures as they come would have said 750, over a 700 budget.
  const naive = 'm-naive';
  assert.equal(noteTokens(naive, { input_tokens: 400, output_tokens: 0 }, 700, { cumulative: false }), null);
  assert.equal(noteTokens(naive, { input_tokens: 400, output_tokens: 0 }, 700, { cumulative: false })?.verdict, 'stop');
  const real = 'm-real';
  assert.equal(noteTokens(real, { input_tokens: 400, output_tokens: 0 }, 700, { cumulative: true }), null);
  assert.equal(noteTokens(real, { input_tokens: 400, output_tokens: 0 }, 700, { cumulative: true }), null, 'no growth, no tokens');
  for (const id of [cumulative, perTurn, naive, real]) clearUsage(id);
});

test('tokens: a cumulative counter that restarts counts its whole value, a lost state uses the saved baseline', () => {
  const m = 'm-restart';
  noteTokens(m, { input_tokens: 500, output_tokens: 0 }, 10_000, { cumulative: true });
  // The session restarted: 120 is new, not a negative delta.
  const trip = noteTokens(m, { input_tokens: 120, output_tokens: 0 }, 600, { cumulative: true });
  assert.equal(trip?.used, 620);
  assert.equal(trip?.verdict, 'stop');
  // After a daemon restart nothing is in memory: the figure saved by the previous result is the baseline.
  const r = 'm-resumed';
  assert.equal(noteTokens(r, { input_tokens: 1_000_150, output_tokens: 0 }, 200, { cumulative: true, baseline: { input: 1_000_000, output: 0 } }), null);
  assert.equal(noteTokens(r, { input_tokens: 1_000_160, output_tokens: 0 }, 200, { cumulative: true })?.used, 160, 'only 160 tokens, not a million');
  clearUsage(m); clearUsage(r);
});

test('tokens: 0 is off and the new causes read well', () => {
  assert.equal(noteTokens('m-zero', { input_tokens: 9e9, output_tokens: 9e9 }, 0, { cumulative: false }), null);
  clearUsage('m-zero');
  for (const reason of ['step_limit', 'token_budget']) {
    assert.ok(isInterruptionReason(reason));
    assert.equal(isRequeueableInterruption(reason as 'step_limit'), false);
  }
  assert.match(describeInterruption('step_limit'), /TIMON_MAX_STEPS_PER_TURN/);
  assert.match(describeInterruption('token_budget'), /TIMON_MISSION_TOKEN_BUDGET/);
});
