/**
 * Issue #450: a long "Always allowed" command widened the form column and
 * pushed the revoke button out of view. The value column must be able to
 * shrink below its content so the entry truncates instead.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const source = readFileSync(fileURLToPath(new URL('./agent-editor.tsx', import.meta.url)), 'utf8');
const approvals = readFileSync(fileURLToPath(new URL('./agent-approvals.tsx', import.meta.url)), 'utf8');

test('FormRow lets its value column shrink (no bare 1fr track)', () => {
  const row = source.slice(source.indexOf('function FormRow'));
  assert.match(row, /md:grid-cols-\[180px_minmax\(0,1fr\)\]/);
  assert.match(row, /<div className="min-w-0">\{children\}<\/div>/);
});

test('an approval entry truncates and keeps a labelled revoke button', () => {
  assert.match(approvals, /min-w-0 flex-1 truncate/);
  assert.match(approvals, /shrink-0[\s\S]*aria-label=\{t\('agentApprovals\.revoke'/);
});
