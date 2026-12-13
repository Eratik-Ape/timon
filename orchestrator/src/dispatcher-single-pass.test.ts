/**
 * One dispatch pass at a time (TODO #1350).
 *
 * 11-12/12/2026: tasks created in a burst made a pass outlast the 60 s
 * interval; the next tick read the same queue and prepared a worktree the
 * running pass was preparing, and the loser blocked the task with
 * `task_worktree_unavailable`, once while its mission ran. Asserted here: a
 * tick that finds a pass running joins it, the next one after it starts fresh,
 * and a pass stuck past the ceiling no longer holds the dispatcher.
 *
 * Empty queue, throwaway TIMON_HOME.
 */
import './test-home.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TIMON_RESOURCE_GUARD_ENABLED = '0';
process.env.TIMON_LOAD_THRESHOLD = '1000';

const { dispatch, DISPATCH_PASS_STUCK_MS } = await import('./dispatcher.js');

test('a tick that finds a pass running joins it instead of reading the queue again', async () => {
  const first = dispatch();
  const second = dispatch();
  assert.equal(second, first, 'the overlapping tick gets the running pass');
  await first;
  const next = dispatch();
  assert.notEqual(next, first, 'once it ended, the next tick starts its own pass');
  await next;
});

test('a pass stuck past the ceiling no longer holds the next ones back', async () => {
  const now = Date.now();
  const stuck = dispatch(now);
  const later = dispatch(now + DISPATCH_PASS_STUCK_MS);
  assert.notEqual(later, stuck);
  await Promise.all([stuck, later]);
});
