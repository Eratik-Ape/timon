import './test-home.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dbApi } from './db.js';
import { agentDir } from './paths.js';
import {
  blockIfBaseUnavailable, blockIfSharedCheckout, blockIfTaskWorkspaceMismatch, resolveWorktree, worktreeDirective,
} from './dispatcher.js';
import { getHost } from './host/index.js';
import { createTaskWorktree } from './worktree-service.js';
import { createWorktree, type WorktreeInfo } from './worktree.js';
import { forceRemoveTestWorktree } from './worktree-fixture.js';

test('all worktree briefs protect shared dependencies, including retries and cross-project reviewers', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timon-dispatch-deps-'));
  const repo = join(root, 'source');
  const reviewerRepo = join(root, 'other-project');
  const worktrees: WorktreeInfo[] = [];
  try {
    for (const directory of [repo, reviewerRepo]) {
      mkdirSync(join(directory, 'node_modules'), { recursive: true });
      writeFileSync(join(directory, 'package.json'), '{}');
      writeFileSync(join(directory, '.gitignore'), 'node_modules\n');
      const git = (...args: string[]) => execFileSync('git', ['-C', directory, ...args], { stdio: 'pipe' });
      git('init', '-b', 'main');
      git('config', 'user.name', 'Test');
      git('config', 'user.email', 'test@example.invalid');
      git('add', '.');
      git('commit', '-m', 'Initial packages');
    }
    let codeId = '';
    for (const type of ['code', 'merge', 'review'] as const) {
      const id = randomUUID();
      const agent = `deps.${id}`;
      mkdirSync(agentDir(agent), { recursive: true });
      writeFileSync(join(agentDir(agent), 'config.json'), JSON.stringify({ cwd: type === 'review' ? reviewerRepo : repo }));
      writeFileSync(join(agentDir(agent), 'system-prompt.md'), 'Test');
      dbApi.createTask(id, 'Dependencies fixture', agent, { type, deps: type === 'review' ? [codeId] : [] });
      if (type === 'code') codeId = id;
      for (const retry of [false, true]) {
        const task = dbApi.getTask(id)!;
        const wt = await resolveWorktree(task);
        assert.ok(wt);
        if (!retry && type !== 'review') worktrees.push(wt);
        assert.equal(wt.sourceRepo, repo);
        assert.equal(realpathSync(join(wt.path, 'node_modules')), realpathSync(join(repo, 'node_modules')));
        const brief = worktreeDirective(task, wt);
        assert.ok(brief.includes(repo));
        assert.match(brief, /Do NOT run/);
        for (const command of ['npm ci', 'npm install', 'npm rebuild', 'electron-rebuild', 'npm run typecheck', 'npx tsc --noEmit']) {
          assert.ok(brief.includes(command), `${type} retry=${retry}: ${command}`);
        }
        assert.match(brief, /overrides generic installation advice/);
        // Force preparation on retry to expose a wrong source even if links already existed.
        rmSync(join(wt.path, 'node_modules'));
      }
      assert.equal(worktreeDirective(dbApi.getTask(id)!, null), '');
    }
  } finally {
    for (const wt of worktrees) await forceRemoveTestWorktree(wt);
    rmSync(root, { recursive: true, force: true });
  }
});

test('a registered project rejects a legacy task and inherited worktree from another repository', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timon-dispatch-project-'));
  const worktrees: WorktreeInfo[] = [];
  try {
    for (const project of ['project-a', 'project-b']) {
      const repo = join(root, project);
      const cwd = join(repo, 'src');
      mkdirSync(cwd, { recursive: true });
      const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
      git('init', '-q', '-b', 'main');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'Initial commit');
      dbApi.upsertProject(project, { cwd: repo });
      const agent = `${project}.coder`;
      mkdirSync(agentDir(agent), { recursive: true });
      writeFileSync(join(agentDir(agent), 'config.json'), JSON.stringify({ cwd, project, role: 'coder' }));
    }
    const addTask = (type: 'code' | 'review' | 'merge', project: string, agent: string, parent?: string) => {
      const id = randomUUID();
      dbApi.createTask(id, 'Workspace witness', agent, { type, project, deps: parent ? [parent] : [], parentTaskId: parent });
      return dbApi.getTask(id)!;
    };

    const legacy = addTask('code', 'project-b', 'project-a.coder');
    await assert.rejects(createTaskWorktree(legacy), /project-a\.coder.*project-b/);
    assert.equal(blockIfTaskWorkspaceMismatch(legacy), true);
    assert.equal(dbApi.getTask(legacy.id)?.status, 'BLOCKED');
    assert.equal(dbApi.getTask(legacy.id)?.worktree_path, null);

    const sameProject = addTask('code', 'project-a', 'project-a.coder');
    assert.equal(blockIfTaskWorkspaceMismatch(sameProject), false, 'a subdirectory of the same checkout is valid');
    const wt = await resolveWorktree(sameProject);
    assert.ok(wt);
    worktrees.push(wt);
    assert.equal(blockIfTaskWorkspaceMismatch(dbApi.getTask(sameProject.id)!), false, 'a linked worktree shares the project repository');

    const oldCheckout = addTask('code', 'project-b', 'project-b.coder');
    const foreignWorktree = await createWorktree(oldCheckout.id, join(root, 'project-a'));
    worktrees.push(foreignWorktree);
    await assert.rejects(createTaskWorktree(oldCheckout), /existing task worktree.*requested repository/);
    dbApi.setTaskWorktree(oldCheckout.id, foreignWorktree.path, foreignWorktree.branch, foreignWorktree.base);
    assert.equal(blockIfTaskWorkspaceMismatch(dbApi.getTask(oldCheckout.id)!), true);

    for (const type of ['review', 'merge'] as const) {
      const child = addTask(type, 'project-b', 'project-b.coder', sameProject.id);
      assert.equal(blockIfTaskWorkspaceMismatch(child), true);
      assert.match(dbApi.getTask(child.id)?.blocked_reason ?? '', /worktree.*project-b/);
    }

    const reviewer = addTask('review', 'project-a', 'project-b.coder', sameProject.id);
    assert.equal(blockIfTaskWorkspaceMismatch(reviewer), false, 'a review can inherit its own project checkout');
    assert.equal((await resolveWorktree(reviewer))?.path, wt.path);
  } finally {
    for (const wt of worktrees) await forceRemoveTestWorktree(wt);
    rmSync(root, { recursive: true, force: true });
  }
});

test('a burst of preparations of one code task makes one worktree, and none of them fails (TODO #1350)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timon-dispatch-burst-'));
  const repo = join(root, 'repo');
  let wt: WorktreeInfo | null = null;
  try {
    mkdirSync(repo, { recursive: true });
    execFileSync('git', ['-C', repo, 'init', '-q', '-b', 'main']);
    execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'Initial commit']);
    const id = randomUUID();
    const agent = `burst.${id}`;
    mkdirSync(agentDir(agent), { recursive: true });
    writeFileSync(join(agentDir(agent), 'config.json'), JSON.stringify({ cwd: repo }));
    dbApi.createTask(id, 'Burst witness', agent, { type: 'code', baseBranch: 'main' });

    // Two dispatch passes that read the same PENDING row, plus the API: before
    // the fix, the second `git worktree add -b` failed on "reference already exists".
    const results = await Promise.all([
      resolveWorktree(dbApi.getTask(id)!),
      resolveWorktree(dbApi.getTask(id)!),
      createTaskWorktree(dbApi.getTask(id)!, 'main'),
      resolveWorktree(dbApi.getTask(id)!),
    ]);
    wt = results[0];
    assert.ok(wt);
    for (const info of results) {
      assert.ok(info, 'every preparation gets the worktree');
      assert.equal(info.path, wt.path);
      assert.equal(info.branch, `timon/task/${id}`);
    }
    for (const passTask of [dbApi.getTask(id)!]) {
      assert.equal(await blockIfSharedCheckout(passTask, wt, agent), false);
      assert.equal(passTask.status, 'PENDING');
      assert.equal(passTask.worktree_path, wt.path);
    }
    const listed = execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' });
    assert.equal(listed.split('\n').filter((l) => l === `branch refs/heads/timon/task/${id}`).length, 1);
  } finally {
    if (wt) await forceRemoveTestWorktree(wt);
    rmSync(root, { recursive: true, force: true });
  }
});

test('a pass whose preparation failed never blocks a task another pass already launched', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timon-dispatch-late-block-'));
  const repo = join(root, 'repo');
  try {
    mkdirSync(repo, { recursive: true });
    execFileSync('git', ['-C', repo, 'init', '-q', '-b', 'main']);
    execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'Initial commit']);
    const id = randomUUID();
    const agent = `lateblock.${id}`;
    mkdirSync(agentDir(agent), { recursive: true });
    writeFileSync(join(agentDir(agent), 'config.json'), JSON.stringify({ cwd: repo }));
    dbApi.createTask(id, 'Late block witness', agent, { type: 'code' });
    const stale = dbApi.getTask(id)!;
    // The winning pass reserved it and its mission runs.
    assert.ok(dbApi.claimTaskForDispatch(id));
    assert.equal(await blockIfSharedCheckout(stale, null, agent), true, 'the losing pass launches nothing');
    assert.equal(dbApi.getTask(id)?.status, 'IN_PROGRESS', 'and leaves the running task alone');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a git that does not answer in time leaves the task pending, and the next pass starts it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timon-dispatch-slow-git-'));
  const repo = join(root, 'repo');
  const plain = join(root, 'plain');
  const host = getHost();
  const realExec = host.execAsync;
  let slow = true;
  // The probe alone times out, as on a loaded machine; every other git call runs.
  host.execAsync = (name, args, opts) => slow && args.includes('--is-inside-work-tree')
    ? Promise.resolve({ code: 1, stdout: '', stderr: '', timedOut: true })
    : realExec(name, args, opts);
  let wt: WorktreeInfo | null = null;
  try {
    mkdirSync(repo, { recursive: true });
    mkdirSync(plain, { recursive: true });
    execFileSync('git', ['-C', repo, 'init', '-q', '-b', 'main']);
    execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'Initial commit']);
    const addTask = (cwd: string) => {
      const id = randomUUID();
      const agent = `slowgit.${id}`;
      mkdirSync(agentDir(agent), { recursive: true });
      writeFileSync(join(agentDir(agent), 'config.json'), JSON.stringify({ cwd }));
      dbApi.createTask(id, 'Slow git witness', agent, { type: 'merge' });
      return { id, agent };
    };

    const { id, agent } = addTask(repo);
    assert.equal(await blockIfBaseUnavailable(dbApi.getTask(id)!), true, 'no base is frozen without git');
    assert.equal(await resolveWorktree(dbApi.getTask(id)!), null);
    assert.equal(await blockIfSharedCheckout(dbApi.getTask(id)!, null, agent), true, 'the task is held back');
    assert.equal(dbApi.getTask(id)?.status, 'PENDING');

    slow = false;
    assert.equal(await blockIfBaseUnavailable(dbApi.getTask(id)!), false);
    wt = await resolveWorktree(dbApi.getTask(id)!);
    assert.ok(wt, 'git answers: the worktree is made');
    assert.equal(await blockIfSharedCheckout(dbApi.getTask(id)!, wt, agent), false);
    assert.equal(dbApi.getTask(id)?.status, 'PENDING');

    // A folder git answers for and that is no repository runs as before: no worktree, no wait, no block.
    const outside = addTask(plain);
    assert.equal(await resolveWorktree(dbApi.getTask(outside.id)!), null);
    assert.equal(await blockIfSharedCheckout(dbApi.getTask(outside.id)!, null, outside.agent), false);
    assert.equal(dbApi.getTask(outside.id)?.status, 'PENDING');
  } finally {
    host.execAsync = realExec;
    if (wt) await forceRemoveTestWorktree(wt);
    rmSync(root, { recursive: true, force: true });
  }
});
