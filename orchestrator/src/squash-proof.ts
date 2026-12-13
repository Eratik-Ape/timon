import { getHost } from './host/index.js';
import type { ExecOpts } from './host/types.js';

/**
 * Second proof that a branch landed, for work that arrived through a squash
 * (or a rebase) merge: no commit of the branch is an ancestor of the target,
 * so ancestry says "not merged" although the content is there.
 *
 * The proof is by tree. `git merge-tree --write-tree <target> <head>` merges
 * the branch into the target in memory (nothing in the working directory, no
 * ref). When the result is the target's own tree, the merge brings nothing:
 * every change of `merge-base..head` is already applied in the target. A
 * commit the squash did not carry changes the tree; a change the target made
 * differently afterwards conflicts. Both refuse, as does any git failure
 * (an old git without `--write-tree`, a timeout, a shallow clone): this proof
 * only ever adds acceptances, and only on positive evidence.
 *
 * Cost: a few git processes per (head, target), each bounded by
 * {@link SQUASH_PROOF_TIMEOUT_MS}, and only run once ancestry has said no.
 * Two entry points share one sequence of steps: `contentLanded` for the merge
 * close guard, which is synchronous, and `contentLandedAsync` for the worktree
 * GC, which must not hold the event loop while git runs.
 */
export const SQUASH_PROOF_TIMEOUT_MS = 10_000;

const FULL_SHA = /^[0-9a-f]{40,64}$/;

type GitResult = { code: number; stdout: string };

/** The proof as a sequence of git calls: yields each call's arguments, receives its result. */
function* proofSteps(head: string, target: string): Generator<string[], boolean, GitResult> {
  if (!FULL_SHA.test(head) || !FULL_SHA.test(target)) return false;
  // A branch whose commits change nothing (empty commits) has no content to
  // prove: refuse, as the ancestry guard does.
  const fork = yield ['merge-base', target, head];
  const forkSha = fork.stdout.trim();
  if (fork.code !== 0 || !FULL_SHA.test(forkSha)) return false;
  if ((yield ['diff', '--quiet', forkSha, head]).code !== 1) return false;
  // Exit 0 = clean merge; 1 = conflicts. Anything else is a failure.
  const merged = yield ['merge-tree', '--write-tree', '--no-messages', target, head];
  if (merged.code !== 0) return false;
  const tree = merged.stdout.split('\n')[0]?.trim() ?? '';
  if (!FULL_SHA.test(tree)) return false;
  const targetTree = yield ['rev-parse', '--verify', '--quiet', `${target}^{tree}`];
  return targetTree.code === 0 && targetTree.stdout.trim() === tree;
}

function gitOpts(repoPath: string): ExecOpts {
  return { cwd: repoPath, timeout: SQUASH_PROOF_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] };
}

/** `true` only when merging `head` into `target` leaves `target`'s tree unchanged. */
export function contentLanded(repoPath: string, head: string, target: string): boolean {
  try {
    const steps = proofSteps(head, target);
    for (let step = steps.next(); ; ) {
      if (step.done) return step.value;
      step = steps.next(getHost().exec('git', step.value, gitOpts(repoPath)));
    }
  } catch {
    return false;
  }
}

/** {@link contentLanded} without blocking the event loop, for the worktree GC. */
export async function contentLandedAsync(repoPath: string, head: string, target: string): Promise<boolean> {
  try {
    const steps = proofSteps(head, target);
    for (let step = steps.next(); ; ) {
      if (step.done) return step.value;
      step = steps.next(await getHost().execAsync('git', step.value, gitOpts(repoPath)));
    }
  } catch {
    return false;
  }
}
