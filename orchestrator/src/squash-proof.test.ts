/**
 * Work that reached the base through a squash merge leaves no ancestry. The
 * tree proof (`contentLanded`) accepts it, in the merge close guard and in the
 * worktree GC's branch guard, and still refuses work that is really absent.
 */
import './test-home.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { evaluateMergeClose } from './code-gate.js';
import { contentLanded, contentLandedAsync } from './squash-proof.js';
import { deleteBranchGuarded } from './worktree.js';

const root = mkdtempSync(join(tmpdir(), 'timon-squash-'));
after(() => rmSync(root, { recursive: true, force: true }));

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
}

function commitFile(repo: string, file: string, content: string, message: string): void {
  writeFileSync(join(repo, file), content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', message);
}

let n = 0;
/** A repo on `main` with one commit, and a `task` branch with two more. */
function fixture(): string {
  const repo = join(root, `r${++n}`);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  commitFile(repo, 'a.txt', 'base\n', 'base');
  git(repo, 'checkout', '-qb', 'task');
  commitFile(repo, 'b.txt', 'one\n', 'one');
  commitFile(repo, 'c.txt', 'two\n', 'two');
  git(repo, 'checkout', '-q', 'main');
  return repo;
}

function squash(repo: string): void {
  git(repo, 'merge', '--squash', 'task');
  git(repo, 'commit', '-qm', 'squash');
}

const isAncestor = (repo: string, a: string, b: string): boolean => {
  try { execFileSync('git', ['-C', repo, 'merge-base', '--is-ancestor', a, b], { stdio: 'ignore' }); return true; } catch { return false; }
};

test('a squash merge is proven by content although ancestry says no', () => {
  const repo = fixture();
  squash(repo);
  const head = git(repo, 'rev-parse', 'task');
  const main = git(repo, 'rev-parse', 'main');
  assert.equal(isAncestor(repo, head, main), false);
  assert.equal(contentLanded(repo, head, main), true);
  // Later work on the base does not hide the squash.
  commitFile(repo, 'd.txt', 'later\n', 'later');
  assert.equal(contentLanded(repo, head, git(repo, 'rev-parse', 'main')), true);
});

test('a partial squash is refused: a commit it did not carry is still missing', () => {
  const repo = fixture();
  squash(repo);
  git(repo, 'checkout', '-q', 'task');
  commitFile(repo, 'e.txt', 'after the squash\n', 'three');
  git(repo, 'checkout', '-q', 'main');
  assert.equal(contentLanded(repo, git(repo, 'rev-parse', 'task'), git(repo, 'rev-parse', 'main')), false);
});

test('work that never reached the base, and git failures, are refused', () => {
  const repo = fixture();
  const head = git(repo, 'rev-parse', 'task');
  const main = git(repo, 'rev-parse', 'main');
  assert.equal(contentLanded(repo, head, main), false);
  assert.equal(contentLanded(repo, 'not-a-sha', main), false);
  assert.equal(contentLanded(join(root, 'missing'), head, main), false);
});

test('the async proof used by the GC gives the same answers', async () => {
  const repo = fixture();
  const head = git(repo, 'rev-parse', 'task');
  assert.equal(await contentLandedAsync(repo, head, git(repo, 'rev-parse', 'main')), false);
  squash(repo);
  assert.equal(await contentLandedAsync(repo, head, git(repo, 'rev-parse', 'main')), true);
  assert.equal(await contentLandedAsync(join(root, 'missing'), head, git(repo, 'rev-parse', 'main')), false);
});

test('merge close guard: squash accepted, partial squash and unmerged refused, ancestry still accepted', () => {
  const squashed = fixture();
  squash(squashed);
  const ok = evaluateMergeClose({ repoPath: squashed, baseBranch: 'main', sourceBranches: ['task'], sha: git(squashed, 'rev-parse', 'main') });
  assert.equal(ok.refusal, null);

  const partial = fixture();
  squash(partial);
  git(partial, 'checkout', '-q', 'task');
  commitFile(partial, 'e.txt', 'x\n', 'three');
  git(partial, 'checkout', '-q', 'main');
  const refused = evaluateMergeClose({ repoPath: partial, baseBranch: 'main', sourceBranches: ['task'], sha: git(partial, 'rev-parse', 'main') });
  assert.match(refused.refusal ?? '', /not contained in main/);

  const absent = fixture();
  assert.match(evaluateMergeClose({ repoPath: absent, baseBranch: 'main', sourceBranches: ['task'], sha: null }).refusal ?? '', /not contained/);

  const merged = fixture();
  git(merged, 'merge', '--no-ff', '-qm', 'merge', 'task');
  assert.equal(evaluateMergeClose({ repoPath: merged, baseBranch: 'main', sourceBranches: ['task'], sha: git(merged, 'rev-parse', 'main') }).refusal, null);
});

test('GC branch guard: a squash-merged branch is reclaimed, a partial one and an unmerged one are kept', async () => {
  const squashed = fixture();
  squash(squashed);
  assert.deepEqual(await deleteBranchGuarded(squashed, 'task', ['main'], undefined, true), { branch: 'deleted' });

  const partial = fixture();
  squash(partial);
  git(partial, 'checkout', '-q', 'task');
  commitFile(partial, 'e.txt', 'x\n', 'three');
  git(partial, 'checkout', '-q', 'main');
  assert.equal((await deleteBranchGuarded(partial, 'task', ['main'], undefined, true)).branch, 'kept');

  const absent = fixture();
  assert.equal((await deleteBranchGuarded(absent, 'task', ['main'], undefined, true)).branch, 'kept');

  const merged = fixture();
  git(merged, 'merge', '--no-ff', '-qm', 'merge', 'task');
  assert.deepEqual(await deleteBranchGuarded(merged, 'task', ['main'], undefined, true), { branch: 'deleted' });
});
