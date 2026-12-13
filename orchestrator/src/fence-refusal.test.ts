/**
 * A refusal of the mission fence, named: what a launch hands its CLI, what the
 * policy refuses of it, and what a bounced turn's output says it was refused.
 */
import './test-home.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from './config/load.js';
import { fenceAccess, resolveFence, systemWritableFolders, type FencePolicy } from './host/isolation.js';
import { registerLaunchProvenance } from './backends/launch-provenance.js';
import { installedProgramOf } from './mission-fence-target.js';
import {
  fencePreflight, fenceRefusal, fenceRefusalInOutput, fenceRefusalMessage, fenceSuspicionMessage, launchFenceNeeds,
  pathlessRefusalIn, toolResultTexts,
} from './fence-refusal.js';

const ROOT = realpathSync.native(mkdtempSync(join(tmpdir(), 'timon-fence-refusal-')));
process.on('exit', () => rmSync(ROOT, { recursive: true, force: true }));
const HOME = join(ROOT, 'home');
const TH = join(HOME, '.timon');
const MISSION = '11111111-2222-3333-4444-555555555555';
const SCRATCH = join(TH, 'provider-runs', 'provider-codex', MISSION);
const PROJECT = join(HOME, 'project');
for (const dir of [SCRATCH, join(TH, 'run'), join(TH, 'tmp', 'missions', MISSION), join(HOME, '.ssh'), PROJECT]) mkdirSync(dir, { recursive: true });
writeFileSync(join(TH, 'daemon-token'), '');
writeFileSync(join(SCRATCH, 'config.toml'), '');

// The fence exists on Linux and macOS only: a Windows path escapes its backslashes in a JSON value, and a CLI's refusal names a POSIX path.
const POSIX_ONLY = { skip: process.platform === 'win32' && 'the fence exists on Linux and macOS only' };

/** The policy without the system folders every program writes to: this suite's homes sit in one of them. */
function policy(target: Partial<Parameters<typeof resolveFence>[1]> = {}): FencePolicy {
  const cfg = config();
  const system = systemWritableFolders('linux');
  const resolved = resolveFence({ ...cfg, host: { ...cfg.host, isolation: { ...cfg.host.isolation, filesystem: 'auto' } } }, {
    timonHome: TH, home: HOME, platform: 'linux', cwd: PROJECT, missionId: MISSION, providerPlugin: 'provider-codex', backend: 'codex', ...target,
  });
  return { ...resolved, rw: resolved.rw.filter((path) => !system.includes(path)) };
}

test('the needs of a launch: Timon home paths of its arguments, environment and folder, state folders written', POSIX_ONLY, () => {
  const needs = launchFenceNeeds({
    cmd: '/usr/bin/codex',
    args: ['exec', '-c', `model_instructions_file="${join(SCRATCH, 'system-prompt.md')}"`, '--json', JSON.stringify({ path: join(TH, 'skills', 'x') }), '/elsewhere/file'],
    env: { CODEX_HOME: SCRATCH, TIMON_HOME: TH, PATH: `/usr/bin:${join(TH, 'bin')}` },
    cwd: PROJECT,
    workspace: 'rw',
  }, TH);
  const by = Object.fromEntries(needs.map((need) => [need.path, need.access]));
  assert.equal(by[join(SCRATCH, 'system-prompt.md')], 'read');
  assert.equal(by[join(TH, 'skills', 'x')], 'read', 'a path inside a JSON value');
  assert.equal(by[SCRATCH], 'write', 'a *_HOME variable names a folder the CLI writes');
  assert.equal(by[join(TH, 'bin')], 'read', 'each entry of a PATH-like value');
  assert.equal(by[TH], undefined, 'the Timon home itself is never a need');
  assert.equal(by['/elsewhere/file'], undefined, 'outside the Timon home: the fence reads the system anyway');
  assert.equal(by[PROJECT], undefined);
});

test('a path inside a permission rule is a pattern the CLI matches, never a file it reads', POSIX_ONLY, () => {
  const secrets = join(TH, 'secrets.env');
  const banned = [`Read(${secrets})`, `Read(${secrets}*)`, `Edit(/${join(TH, 'timon.config.json')})`, `Bash(cat ${join(TH, 'daemon-token')}:*)`, 'mcp__timon__agent_delete'];
  const launch = (args: string[]) => launchFenceNeeds({ args, workspace: 'rw' }, TH);
  // The launch of the tester's agent (macOS, 0.1.12): its bans were read as needs, and every launch was cancelled.
  assert.deepEqual(launch(['-p', '--disallowedTools', banned.join(',')]), []);
  assert.deepEqual(launch([`--disallowedTools=${banned.join(' ')}`]), []);
  assert.deepEqual(launch(['--settings', JSON.stringify({ permissions: { deny: banned } })]), [], 'a rule of a JSON configuration');
  assert.equal(fencePreflight(policy(), launch(['--disallowedTools', banned.join(',')])), null);
  // The rest is still checked: a bare path, one beside the rules, one in code that only looks like a call.
  const bare = launch(['--disallowedTools', `Read(${secrets})`, secrets]);
  assert.deepEqual(bare.map((need) => need.path), [secrets]);
  assert.equal(fencePreflight(policy(), bare)?.path, secrets, 'a path the CLI is told to read is refused at launch');
  assert.deepEqual(launch([`Read(${secrets}) ${join(TH, 'run', 'a')}`]).map((need) => need.path), [join(TH, 'run', 'a')], 'after a closed rule');
  assert.deepEqual(launch([`require("${join(TH, 'run', 'b')}")`]).map((need) => need.path), [join(TH, 'run', 'b')], 'a quoted call');
  assert.deepEqual(launch([`(${join(TH, 'run', 'c')})`]).map((need) => need.path), [join(TH, 'run', 'c')], 'a parenthesis with no tool name');
  assert.deepEqual(launch([`x/Read(${join(TH, 'run', 'd')})`]).map((need) => need.path), [join(TH, 'run', 'd')], 'a name glued to a path');
  assert.deepEqual(launch([`Read(${join(TH, 'run', 'e')}`]).map((need) => need.path), [join(TH, 'run', 'e')], 'a rule never closed');
  const env = launchFenceNeeds({ args: [], env: { CODEX_HOME: SCRATCH }, cwd: join(TH, 'run'), workspace: 'rw' }, TH);
  assert.deepEqual(env.map((need) => need.path).sort(), [join(TH, 'run'), SCRATCH].sort(), 'the environment and the working folder');
});

test('the preflight passes a launch whose folders the fence opens', () => {
  const needs = launchFenceNeeds({ args: [], env: { CODEX_HOME: SCRATCH, TMPDIR: join(TH, 'tmp', 'missions', MISSION) }, workspace: 'rw' }, TH);
  assert.equal(needs.length, 2);
  assert.equal(fencePreflight(policy(), needs), null);
});

test('the preflight lets an ACP registry agent run from the version folder the daemon installed, and that one only', POSIX_ONLY, () => {
  const agents = join(TH, 'providers', 'acp-registry', 'agents');
  const program = join(agents, 'mistral-vibe', '3.1.4', 'vibe-acp');
  const other = join(agents, 'goose', '1.0.0', 'goose');
  for (const file of [program, other]) {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '');
  }
  writeFileSync(join(TH, 'secret-key'), '');
  // The provenance the registry records when it registers the agent's profile; an account instance reads its base's.
  const off = registerLaunchProvenance('acp-mistral-vibe', { source: 'acp-registry', path: program, version: '3.1.4' });
  try {
    for (const backend of ['acp-mistral-vibe', 'acp-mistral-vibe@acc-1']) {
      const installedProgram = installedProgramOf(backend);
      assert.equal(installedProgram, program, backend);
      const fenced = policy({ backend, installedProgram });
      assert.equal(fencePreflight(fenced, launchFenceNeeds({ cmd: program, args: [], workspace: 'rw' }, TH)), null, backend);
      assert.deepEqual(fenceAccess(fenced, program), { read: true, write: false, exec: true });
      // Another agent of the registry, the daemon token and the vault key stay out of reach.
      assert.equal(fencePreflight(fenced, launchFenceNeeds({ cmd: other, args: [], workspace: 'rw' }, TH))?.path, other);
      for (const name of ['daemon-token', 'secret-key']) assert.equal(fenceAccess(fenced, join(TH, name)).read, false, name);
    }
    // Before this fix: the same launch without the provenance is refused, which is the 503 of TODO #1274.
    assert.equal(fencePreflight(policy({ backend: 'acp-mistral-vibe' }), launchFenceNeeds({ cmd: program, args: [], workspace: 'rw' }, TH))?.path, program);
  } finally {
    off();
  }
  assert.equal(installedProgramOf('acp-mistral-vibe'), undefined);
  assert.equal(installedProgramOf('codex'), undefined);
});

test('the preflight names a refused path, and why the fence dropped its own grant', () => {
  const refused = fencePreflight(policy(), launchFenceNeeds({ args: ['--config', join(TH, 'run', 'x.toml')], workspace: 'rw' }, TH));
  assert.equal(refused?.path, join(TH, 'run', 'x.toml'));
  assert.equal(refused?.access, 'read');
  // A mission folder that was not made before the fence was computed: a silent hole until now.
  const other = '99999999-2222-3333-4444-555555555555';
  const missing = join(TH, 'provider-runs', 'provider-codex', other);
  const dropped = fencePreflight(policy({ missionId: other }), launchFenceNeeds({ args: [], env: { CODEX_HOME: missing }, workspace: 'rw' }, TH));
  assert.equal(dropped?.path, missing);
  assert.equal(dropped?.access, 'write');
  assert.match(dropped?.dropped ?? '', /does not resolve to an existing file or folder/);
});

test('a refusal in a CLI\'s output is the fence\'s only when the policy refuses it and the OS would not', POSIX_ONLY, () => {
  const p = policy();
  const yes = () => true;
  const token = join(TH, 'daemon-token');
  assert.deepEqual(fenceRefusalInOutput(`Error: EACCES: permission denied, open '${token}'`, p, { osAllows: yes }), { path: token, access: 'read' });
  const dotfile = join(HOME, '.gitconfig');
  assert.deepEqual(fenceRefusalInOutput(`fatal: could not lock config file ${dotfile}: Operation not permitted`, p, { osAllows: yes }), { path: dotfile, access: 'write' });
  assert.equal(fenceRefusalInOutput(`EACCES: permission denied, mkdir '/usr/lib/x'`, p, { osAllows: () => false }), null, 'the OS refuses it anyway');
  assert.equal(fenceRefusalInOutput('Error: Operation not permitted (os error 1)', p, { osAllows: yes }), null, 'no path, nothing guessed');
  assert.equal(fenceRefusalInOutput(`wrote ${token}`, p, { osAllows: yes }), null, 'no refusal words');
  assert.equal(fenceRefusalInOutput(`permission denied: ${join(PROJECT, 'a')}`, p, { osAllows: yes }), null, 'the fence opens the working folder');
});

test('no write refusal is inferred from a path that merely shares a line with the words (#424)', POSIX_ONLY, () => {
  const p = policy();
  const yes = () => true;
  const outside = join(HOME, 'other-repo', 'doc.md');
  // A search hit quoting the words: the path is the file searched, not a refused one.
  assert.equal(fenceRefusalInOutput(`${outside}:32:- Permission denied is what the fence says`, p, { osAllows: yes }), null);
  // One JSON line carrying another mission's text: a real refusal of that mission, plus paths it read.
  const json = JSON.stringify({ text: `read ${outside} then cat: ${join(HOME, 'other-repo', 'x')}: ok`, trace: 'bash failed: Permission denied' });
  assert.equal(fenceRefusalInOutput(json, p, { osAllows: yes }), null);
  assert.equal(fenceRefusalInOutput(`Permission denied while reading the notes in ${outside}`, p, { osAllows: yes }), null);
  // The output of a command that only reads cannot be a refused write.
  const dotfile = join(HOME, '.gitconfig');
  const line = `fatal: could not lock config file ${dotfile}: Operation not permitted`;
  assert.deepEqual(fenceRefusalInOutput(line, p, { osAllows: yes }), { path: dotfile, access: 'write' });
  assert.equal(fenceRefusalInOutput(line, p, { osAllows: yes, readOnly: true }), null);
  // A refused read still counts for a read-only command.
  const token = join(TH, 'daemon-token');
  assert.deepEqual(fenceRefusalInOutput(`cat: ${token}: Permission denied`, p, { osAllows: yes, readOnly: true }), { path: token, access: 'read' });
});

test('the structured refusal: Timon home and credentials are never grantable, the rest is', () => {
  const p = policy();
  const base = { stage: 'run' as const, policy: p, mechanism: 'seatbelt' as const, missionId: MISSION, agent: 'a', backend: 'codex', timonHome: TH, home: HOME };
  const inHome = fenceRefusal({ ...base, path: join(TH, 'daemon-token'), access: 'read' });
  assert.equal(inHome.timonHome, true);
  assert.equal(inHome.grantable, false);
  assert.equal(inHome.display, join('~', '.timon', 'daemon-token'));
  // Met by a turn while running (`timon doctor --report` in a mission): the protection working, not a defect.
  assert.equal(inHome.kept, true);
  assert.match(fenceRefusalMessage(inHome), /This is intended/);
  assert.match(fenceRefusalMessage(inHome), /Seatbelt/);
  const configRefusal = fenceRefusal({ ...base, path: join(TH, 'timon.config.json'), access: 'read' });
  assert.equal(configRefusal.kept, true);
  const config = fenceRefusalMessage(configRefusal);
  assert.match(config, /read ~\/\.timon\/timon\.config\.json/);
  assert.match(config, /keeps Timon's own files/);
  assert.doesNotMatch(config, /defect of Timon|Off/, 'never offers to turn the fence off');
  assert.equal(fenceRefusal({ ...base, path: join(TH, 'timon.config.json.bak-1'), access: 'read' }).kept, true, 'a copy a prefix catches');
  // A hole in the folders the fence reopens, met while running: still a defect of Timon.
  const hole = fenceRefusal({ ...base, path: join(TH, 'provider-runs', 'x', 'y'), access: 'write' });
  assert.equal(hole.timonHome, true);
  assert.equal(hole.kept, false);
  assert.match(fenceRefusalMessage(hole), /defect of Timon/);
  assert.match(fenceRefusalMessage(hole), /Mission isolation to Off/);
  // Handed to the CLI by Timon at launch: a defect, with the workaround, even on an entry kept on purpose.
  for (const path of [join(TH, 'run', 'x.toml'), join(TH, 'secrets.env')]) {
    const atLaunch = fenceRefusalMessage(fenceRefusal({ ...base, stage: 'launch', path, access: 'read' }));
    assert.match(atLaunch, /Mission not started/);
    assert.match(atLaunch, /defect of Timon/);
    assert.match(atLaunch, /Mission isolation to Off/);
  }
  const ssh = fenceRefusal({ ...base, path: join(HOME, '.ssh', 'id_ed25519'), access: 'read' });
  assert.equal(ssh.timonHome, false);
  assert.equal(ssh.grantable, false, 'a credential folder stays closed');
  assert.equal(ssh.kept, false);
  assert.match(fenceRefusalMessage(ssh), /always keeps this folder from missions/);
  const cache = fenceRefusal({ ...base, path: join(HOME, '.cache', 'tool'), access: 'write' });
  assert.equal(cache.grantable, true);
  assert.match(fenceRefusalMessage(cache), /writable exceptions in Settings › System › Security/);
  assert.deepEqual(cache.setting, { category: 'system', tab: 'security' });
});

test('the text of each tool result of a normalised user event, as a string or as text blocks', () => {
  const payload = {
    type: 'user',
    message: {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'a', content: 'cat: /x: Permission denied' },
        { type: 'text', text: 'not a tool output' },
        { type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: 'one' }, { type: 'image', source: {} }, { type: 'text', text: 'two' }] },
        { type: 'tool_result', tool_use_id: 'c', content: '' },
      ],
    },
  };
  assert.deepEqual(toolResultTexts(payload), ['cat: /x: Permission denied', 'one\ntwo']);
  assert.deepEqual(toolResultTexts(null), []);
  assert.deepEqual(toolResultTexts({ message: { content: 'plain' } }), []);
  assert.equal(toolResultTexts({ message: { content: [{ type: 'tool_result', content: 'x'.repeat(300_000) }] } })[0]?.length, 200_000);
});

test('a refusal naming no path is a suspicion; one naming a path is left to the policy check', () => {
  assert.equal(pathlessRefusalIn('Error: Operation not permitted (os error 1)\n'), 'Error: Operation not permitted (os error 1)');
  assert.equal(pathlessRefusalIn('starting\nfailed: EPERM\n'), 'failed: EPERM');
  assert.equal(pathlessRefusalIn('cat: /home/me/x: Operation not permitted'), null, 'a path: fenceRefusalInOutput decides');
  assert.equal(pathlessRefusalIn("open '/etc/x': os error 1"), null);
  assert.equal(pathlessRefusalIn('all good'), null);
  assert.equal(pathlessRefusalIn(''), null);
  assert.equal(pathlessRefusalIn(`Operation not permitted ${'x'.repeat(400)}`)?.length, 200);
  const message = fenceSuspicionMessage({
    missionId: MISSION, agent: 'a', backend: 'codex', mechanism: 'seatbelt', stage: 'run',
    said: 'Operation not permitted (os error 1)', unguarded: false, setting: { category: 'system', tab: 'security' },
  });
  assert.match(message, /the macOS sandbox \(Seatbelt\)/);
  assert.match(message, /Settings › System › Security/);
  assert.match(message, /extra folders/);
  const unguarded = fenceSuspicionMessage({
    missionId: MISSION, agent: 'a', backend: 'codex', mechanism: 'landlock', stage: 'run',
    said: 'Operation not permitted (os error 1)', unguarded: true, setting: { category: 'system', tab: 'security' },
  });
  assert.match(unguarded, /full access/);
  assert.match(unguarded, /Timon's own files/);
  assert.doesNotMatch(unguarded, /extra folders/, 'nothing else is closed to add');
});

test('an unguarded mission: a refusal names the protection of Timon\'s files, the path and the setting that lifts it', () => {
  const p = policy({ unguarded: true });
  assert.equal(p.unguarded, true);
  const base = { stage: 'run' as const, policy: p, mechanism: 'landlock' as const, missionId: MISSION, agent: 'a', backend: 'codex', timonHome: TH, home: HOME };
  const token = fenceRefusal({ ...base, path: join(TH, 'daemon-token'), access: 'write' });
  assert.equal(token.unguarded, true);
  assert.equal(token.kept, true);
  assert.equal(token.grantable, false);
  const said = fenceRefusalMessage(token);
  assert.match(said, /protection of Timon's files \(Landlock\)/);
  assert.match(said, /write to ~\/\.timon\/daemon-token/);
  assert.match(said, /Mission isolation to Off in Settings › System › Security/);
  assert.doesNotMatch(said, /This is intended|defect of Timon/);
  // The refusal is confirmed by the policy: the home and the credentials are open, the Timon home is not.
  assert.equal(fenceRefusalInOutput(`cat: ${join(HOME, '.ssh', 'id_ed25519')}: Permission denied`, p, { osAllows: () => true }), null);
  assert.deepEqual(
    fenceRefusalInOutput(`echo: ${join(TH, 'daemon-token')}: Operation not permitted`, p, { osAllows: () => true }),
    { path: join(TH, 'daemon-token'), access: 'read' },
  );
  // A hole in the mission's own folders is still a defect, whatever the level.
  assert.match(fenceRefusalMessage(fenceRefusal({ ...base, path: join(TH, 'provider-runs', 'x', 'y'), access: 'write' })), /defect of Timon/);
  // A guarded mission keeps the wording it had.
  assert.equal(fenceRefusal({ ...base, policy: policy(), path: join(TH, 'daemon-token'), access: 'read' }).unguarded, false);
});
