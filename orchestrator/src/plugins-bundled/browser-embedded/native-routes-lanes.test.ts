import { createTestAccount } from '../../../tests/helpers/accounts.js';
import '../../test-home.js';
import '../../../tests/helpers/paid-license.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { dbApi } from '../../db.js';
import { bus } from '../../bus.js';
import { apiError } from '../../api-error.js';
import { config, resetConfig, setConfig } from '../../config/load.js';
import { invalidateSettingsCache } from '../../settings.js';
import { createBrowserProfile, type BrowserProfile } from '../../browser-profiles.js';
import { upsertBrowserCredential } from '../../browser-credentials.js';
import { NativeBrowserError, type callNativeBrowser } from '../../native-browser-provider.js';
import { browserLaneMode, missionLaneId, type BrowserLaneMode } from '../../native-browser-lanes.js';
import { resolveMasterKey } from '../../secrets/key.js';
import { issueMissionApiToken } from '../../users/api-tokens.js';
import { hashSessionToken, SESSION_COOKIE } from '../../users/session.js';
import { createDaemonAuthMiddleware } from '../http/auth.js';
import { registerNativeBrowserRoutes, watchMissionBrowserLanes } from './native-routes.js';

resolveMasterKey({ keyring: null });

/**
 * A desktop that keeps lanes the way the real engine does (`desktop/src/native-browser.ts`):
 * tabs, active tab and refusals per lane, `start`/`stop`/`recordStatus` on `main` only.
 */
type FakeLane = { tabs: Map<string, string>; active: string };
const desktop = new Map<string, { running: boolean; lanes: Map<string, FakeLane> }>();
const calls: { id: string; command: Record<string, unknown> }[] = [];
let tabSeq = 0;
let desktopDown = false;
const refuse = (message: string, status: number): never => {
  throw new NativeBrowserError(apiError('browser_command_failed', `Browser command failed: ${message}`, { detail: message }), status);
};
const newLane = (): FakeLane => {
  const id = `tab-${++tabSeq}`;
  return { tabs: new Map([[id, 'about:blank']]), active: id };
};
const originOf = (url: string): string | null => { try { return new URL(url).origin; } catch { return null; } };
const fakeDesktop: typeof callNativeBrowser = async (profileId, command) => {
  calls.push({ id: profileId, command });
  if (desktopDown) throw new NativeBrowserError(apiError('browser_desktop_unavailable', 'The desktop browser is unavailable.'), 503);
  const action = String(command.action);
  const laneId = command.laneId === undefined ? 'main' : String(command.laneId);
  const profile = desktop.get(profileId) ?? { running: false, lanes: new Map<string, FakeLane>() };
  desktop.set(profileId, profile);
  const status = (id: string) => {
    const lane = profile.lanes.get(id);
    return { running: !!lane, profileId, ...(id === 'main' ? {} : { laneId: id }),
      tabs: lane ? [...lane.tabs].map(([tab, url]) => ({ id: tab, url })) : [], activeTabId: lane?.active ?? null,
      lanes: [...profile.lanes].map(([each, open]) => ({ id: each, tabCount: open.tabs.size,
        origins: [...new Set([...open.tabs.values()].map(originOf).filter((origin) => origin && origin !== 'null'))] })) };
  };
  const warningFor = (url: string) => {
    const origin = originOf(url);
    for (const [id, other] of profile.lanes) {
      if (id !== laneId && [...other.tabs.values()].some((open) => originOf(open) === origin)) {
        return { warning: 'Another browser lane has a tab on this origin. Lanes in the same profile share site data.' };
      }
    }
    return {};
  };
  if (laneId !== 'main' && ['start', 'stop', 'recordStatus'].includes(action)) refuse('This browser command requires the main lane.', 403);
  if (action === 'start') {
    if (!profile.running) { profile.running = true; profile.lanes.set('main', newLane()); }
    return status('main');
  }
  if (action === 'stop') { profile.running = false; profile.lanes.clear(); return status('main'); }
  if (action === 'recordStatus') return { recording: null };
  if (action === 'laneOpen' || action === 'laneClose') {
    if (laneId === 'main') refuse('Use start or stop for the main browser lane.', 400);
    if (action === 'laneClose') { profile.lanes.delete(laneId); return status(laneId); }
    if (!profile.running) refuse('The requested browser profile is not running.', 409);
    if (!profile.lanes.has(laneId)) {
      if (profile.lanes.size >= 4) refuse('A browser profile can have at most 4 lanes.', 409);
      profile.lanes.set(laneId, newLane());
    }
    return status(laneId);
  }
  const lane = profile.lanes.get(laneId) ?? refuse('The requested browser lane is not open.', 404);
  const ownTab = (value: unknown): string => (typeof value === 'string' && lane.tabs.has(value)
    ? value : refuse('The tab does not belong to this browser lane.', 404));
  switch (action) {
    case 'status': return status(laneId);
    case 'navigate': {
      const url = String(command.url);
      lane.tabs.set(lane.active, url);
      return { ...status(laneId), ...warningFor(url) };
    }
    case 'newTab': {
      const url = String(command.url);
      const id = `tab-${++tabSeq}`;
      const warning = warningFor(url);
      lane.tabs.set(id, url);
      lane.active = id;
      return { ...status(laneId), ...warning };
    }
    case 'activateTab': lane.active = ownTab(command.tabId); return status(laneId);
    case 'closeTab': lane.tabs.delete(ownTab(command.tabId)); return status(laneId);
    case 'screenshot': return { data: Buffer.from(`${laneId} ${lane.tabs.get(lane.active)}`).toString('base64'), mimeType: 'image/jpeg' };
    case 'evaluate': return { result: originOf(lane.tabs.get(lane.active) ?? '') };
    case 'fillCredential': return { filled: true };
    default: return status(laneId);
  }
};

const alice = createTestAccount(dbApi, { email: 'lanes-alice@example.test', name: 'Alice', passwordHash: 'unused' });
const cookie = randomUUID();
dbApi.createSession({ tokenHash: hashSessionToken(cookie), userId: alice.id, expiresAt: Date.now() + 60_000 });
// Reads every account's profiles, but holds none of Alice's sign-ins.
const root = createTestAccount(dbApi, { email: 'lanes-root@example.test', name: 'Root', passwordHash: 'unused', isSuperadmin: true });
const rootCookie = randomUUID();
dbApi.createSession({ tokenHash: hashSessionToken(rootCookie), userId: root.id, expiresAt: Date.now() + 60_000 });
let mode: BrowserLaneMode = 'per-mission';
const app = express();
app.use(createDaemonAuthMiddleware({ required: true, token: 'lanes-test-daemon' }));
app.use(express.json());
const routes = registerNativeBrowserRoutes(app, {
  laneMode: () => mode,
  capabilities: async () => ({ available: true }),
  detectChrome: () => ({ found: false, reason: 'none' }),
  call: fakeDesktop,
});
const stopWatching = watchMissionBrowserLanes(routes);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
test.after(() => { stopWatching(); server.close(); });
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/native-browser`;

type Auth = 'user' | 'root' | 'daemon' | 'anonymous' | { token: string };
async function post(path: string, body: object, auth: Auth) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (auth === 'user') headers.cookie = `${SESSION_COOKIE}=${cookie}`;
  if (auth === 'root') headers.cookie = `${SESSION_COOKIE}=${rootCookie}`;
  if (auth === 'daemon') headers.authorization = 'Bearer lanes-test-daemon';
  if (typeof auth === 'object') headers.authorization = `Bearer ${auth.token}`;
  const res = await fetch(`${base}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() as { result?: any; error?: string; code?: string } };
}
function missionOn(profile: BrowserProfile): { id: string; auth: { token: string }; lane: string } {
  const id = randomUUID();
  dbApi.createMission(id, 'lanes-agent', 'test', undefined, alice.id);
  dbApi.setMissionBrowserProfile(id, profile.id);
  return { id, auth: { token: issueMissionApiToken(id) }, lane: missionLaneId(id) };
}
const tabsOf = (result: { tabs?: { id: string; url: string }[] }) => (result.tabs ?? []).map((tab) => tab.url);

test('the lane limit setting is handed to the desktop when a lane opens', async () => {
  const profile = createBrowserProfile({ name: 'Lanes limit', owner_user_id: alice.id });
  const a = missionOn(profile);
  const before = calls.length;
  assert.equal((await post('mission/command', { action: 'status' }, a.auth)).status, 200);
  const opened = calls.slice(before).find((c) => c.command.action === 'laneOpen');
  assert.equal(opened?.command.maxLanes, 4, 'the default of TIMON_BROWSER_MAX_LANES');
});

test('a mission lane is derived from the token, opened at the first command, and never taken from the body', async () => {
  const profile = createBrowserProfile({ name: 'Lanes first', owner_user_id: alice.id });
  const a = missionOn(profile);
  assert.match(a.lane, /^m-[a-f0-9]{32}$/);
  assert.notEqual(a.lane, missionLaneId(randomUUID()));
  const before = calls.length;
  const started = await post('mission/command', { action: 'start', laneId: 'main' }, a.auth);
  assert.equal(started.status, 200);
  assert.deepEqual(calls.slice(before).map((c) => [c.command.action, c.command.laneId]), [['start', undefined], ['laneOpen', a.lane]]);
  assert.equal(started.json.result.laneId, a.lane, 'the agent sees its own lane');
  assert.deepEqual(started.json.result.control, { holder: null, kind: null });
  // The first command need not be `start`: the lane opens before it all the same.
  const lazy = missionOn(profile);
  const mark = calls.length;
  assert.equal((await post('mission/command', { action: 'navigate', url: 'https://lazy.example/' }, lazy.auth)).status, 200);
  assert.deepEqual(calls.slice(mark).map((c) => [c.command.action, c.command.laneId]),
    [['start', undefined], ['laneOpen', lazy.lane], ['navigate', lazy.lane]]);
  // A person's lane field reaches the desktop only from the profile's owner (see the owner tests below).
  await post(`${profile.id}/command`, { action: 'status' }, 'user');
  assert.equal(calls.at(-1)?.command.laneId, undefined, 'the panel drives `main` by default');
  assert.equal(calls.at(-1)?.command.action, 'status');
  await routes.endMission(lazy.id);
});

test('mission A can neither list, activate, close nor capture a tab of mission B, even with a forged lane or tab', async () => {
  const profile = createBrowserProfile({ name: 'Lanes isolation', owner_user_id: alice.id });
  const a = missionOn(profile);
  const b = missionOn(profile);
  await post('mission/command', { action: 'newTab', url: 'https://a.example/' }, a.auth);
  const bTabs = (await post('mission/command', { action: 'newTab', url: 'https://b.example/' }, b.auth)).json.result;
  const bTab = bTabs.activeTabId as string;
  assert.ok(tabsOf(bTabs).includes('https://b.example/'));

  const forged = { laneId: b.lane };
  const listed = await post('mission/command', { action: 'status', ...forged }, a.auth);
  assert.equal(listed.status, 200);
  assert.equal(calls.at(-1)?.command.laneId, a.lane, 'a forged lane is replaced by the token\'s');
  assert.ok(tabsOf(listed.json.result).includes('https://a.example/'));
  assert.ok(!tabsOf(listed.json.result).includes('https://b.example/'), 'B\'s tabs are not listed to A');
  assert.ok(!listed.json.result.tabs.some((tab: { id: string }) => tab.id === bTab));

  for (const action of ['activateTab', 'closeTab']) {
    const refused = await post('mission/command', { action, tabId: bTab, ...forged }, a.auth);
    assert.equal(refused.status, 404, action);
    assert.equal(calls.at(-1)?.command.laneId, a.lane);
  }
  // Through the profile route too: a mission token gets its lane there as well.
  assert.equal((await post(`${profile.id}/command`, { action: 'closeTab', tabId: bTab, ...forged }, a.auth)).status, 404);
  assert.equal(calls.at(-1)?.command.laneId, a.lane);
  const still = await post('mission/command', { action: 'status' }, b.auth);
  assert.equal(still.json.result.activeTabId, bTab, 'B\'s active tab did not move');
  assert.ok(tabsOf(still.json.result).includes('https://b.example/'), 'B\'s tab was not closed');

  // B's lane is computable from its mission id: opening or closing a lane is the daemon's alone.
  const count = calls.length;
  for (const action of ['laneOpen', 'laneClose']) {
    assert.equal((await post('mission/command', { action, ...forged }, a.auth)).status, 400, `${action} by a mission`);
    assert.equal((await post(`${profile.id}/command`, { action, ...forged }, a.auth)).status, 400, `${action} through the profile route`);
    assert.equal((await post(`${profile.id}/command`, { action, ...forged }, 'user')).status, 400, `${action} by the owner`);
  }
  assert.equal(calls.length, count, 'no lane command from a caller reaches the desktop');
  assert.equal(desktop.get(profile.id)?.lanes.has(b.lane), true, 'B keeps its lane');

  const shot = await post('mission/command', { action: 'screenshot', ...forged }, a.auth);
  assert.equal(shot.status, 200);
  assert.equal(Buffer.from(shot.json.result.data, 'base64').toString(), `${a.lane} https://a.example/`, 'A captures its own tab');
  await routes.endMission(a.id);
  await routes.endMission(b.id);
});

test('the profile\'s owner lists the lanes with their agent and watches one; a mission never sees the list', async () => {
  const profile = createBrowserProfile({ name: 'Lanes owner', owner_user_id: alice.id });
  const a = missionOn(profile);
  await post('mission/command', { action: 'navigate', url: 'https://a.example/page' }, a.auth);

  const listed = await post(`${profile.id}/command`, { action: 'status' }, 'user');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.json.result.lanes, [
    { id: 'main', tabCount: 1, origins: [], agent: null },
    { id: a.lane, tabCount: 1, origins: ['https://a.example'], agent: 'lanes-agent' },
  ]);
  const own = await post('mission/command', { action: 'status' }, a.auth);
  assert.equal(own.json.result.lanes, undefined, 'a mission never learns which sites the other lanes have open');
  const navigated = await post('mission/command', { action: 'navigate', url: 'https://a.example/next' }, a.auth);
  assert.equal(navigated.json.result.lanes, undefined, 'nor through any other command');

  const watched = await post(`${profile.id}/command`, { action: 'status', laneId: a.lane }, 'user');
  assert.equal(calls.at(-1)?.command.laneId, a.lane);
  assert.deepEqual(tabsOf(watched.json.result), ['https://a.example/next']);
  await post(`${profile.id}/command`, { action: 'screenshot', laneId: a.lane }, 'user');
  assert.equal(calls.at(-1)?.command.laneId, a.lane);

  // Presenting the lane takes that lane's lease and revokes only that lane's presentation.
  const mainClient = 'owner-main-client';
  const laneClient = 'owner-lane-client';
  assert.equal((await post(`${profile.id}/command`, { action: 'claimControl', clientId: mainClient }, 'user')).json.result.control.holder, 'you');
  const before = calls.length;
  const presented = await post(`${profile.id}/command`, { action: 'presentation', laneId: a.lane, clientId: laneClient }, 'user');
  assert.equal(presented.status, 200);
  assert.deepEqual(calls.slice(before).map((c) => [c.command.action, c.command.laneId]), [['revokePresentation', a.lane], ['presentation', a.lane]]);
  const mainControl = await post(`${profile.id}/command`, { action: 'status', clientId: mainClient }, 'user');
  assert.equal(mainControl.json.result.control.holder, 'you', 'watching an agent\'s tabs leaves the main lane to its controller');
  const laneControl = await post(`${profile.id}/command`, { action: 'status', laneId: a.lane, clientId: mainClient }, 'user');
  assert.equal(laneControl.json.result.control.holder, 'other');
  await routes.endMission(a.id);
});

test('another person, a forged or unknown lane, and an operation of the main lane are refused before the desktop', async () => {
  const profile = createBrowserProfile({ name: 'Lanes refusals', owner_user_id: alice.id });
  const a = missionOn(profile);
  await post('mission/command', { action: 'start' }, a.auth);
  const before = calls.length;
  const foreign = await post(`${profile.id}/command`, { action: 'status', laneId: a.lane }, 'root');
  assert.equal(foreign.status, 403);
  assert.equal(foreign.json.code, 'browser_lane_owner_only');
  for (const laneId of ['m-forged', '../main', 'M-' + 'a'.repeat(32), 42]) {
    const refused = await post(`${profile.id}/command`, { action: 'status', laneId }, 'user');
    assert.equal(refused.status, 400, String(laneId));
    assert.equal(refused.json.code, 'browser_lane_invalid');
  }
  for (const action of ['stop', 'start', 'fillCredential', 'recordStart', 'annotateStart', 'chromeSigninStatus', 'downloadDelete']) {
    const refused = await post(`${profile.id}/command`, { action, laneId: a.lane, clientId: 'owner-refused-client' }, 'user');
    assert.equal(refused.status, 400, action);
    assert.equal(refused.json.code, 'browser_lane_main_only', action);
  }
  assert.equal((await post(`${profile.id}/command`, { action: 'status', laneId: a.lane }, 'anonymous')).status, 401);
  assert.equal(calls.length, before, 'nothing reached the desktop');
  // Without a lane, the superadmin still reads the profile, but not the list of what agents have open.
  const plain = await post(`${profile.id}/command`, { action: 'status' }, 'root');
  assert.equal(plain.status, 200);
  assert.equal(plain.json.result.lanes, undefined);
  await routes.endMission(a.id);
});

test('an anonymous request and the daemon token are refused before reaching the desktop', async () => {
  const profile = createBrowserProfile({ name: 'Lanes auth', owner_user_id: alice.id });
  const before = calls.length;
  assert.equal((await post('mission/command', { action: 'start' }, 'anonymous')).status, 401);
  assert.equal((await post('mission/command', { action: 'status', laneId: 'main' }, 'anonymous')).status, 401);
  assert.equal((await post('mission/command', { action: 'start' }, 'daemon')).status, 403);
  assert.equal((await post('mission/command', { action: 'navigate', url: 'https://x.example/', laneId: 'm-forged' }, 'daemon')).status, 403);
  assert.equal((await post(`${profile.id}/command`, { action: 'status' }, 'anonymous')).status, 401);
  assert.equal(calls.length, before);
});

test('a mission\'s stop closes its lane only, and mission_complete closes the lane it opened', async () => {
  const profile = createBrowserProfile({ name: 'Lanes lifecycle', owner_user_id: alice.id });
  const a = missionOn(profile);
  const b = missionOn(profile);
  await post('mission/command', { action: 'start' }, a.auth);
  await post('mission/command', { action: 'start' }, b.auth);
  const stopped = await post('mission/command', { action: 'stop' }, a.auth);
  assert.equal(stopped.status, 200);
  assert.deepEqual([calls.at(-1)?.command.action, calls.at(-1)?.command.laneId], ['laneClose', a.lane]);
  assert.ok(!calls.some((c) => c.id === profile.id && c.command.action === 'stop'), 'the profile keeps running');
  assert.equal(desktop.get(profile.id)?.lanes.has(b.lane), true, 'B keeps its lane');
  assert.equal(desktop.get(profile.id)?.lanes.has('main'), true, 'the panel keeps its lane');

  const before = calls.length;
  bus.publish({ kind: 'mission_complete', missionId: b.id, status: 'completed', exitCode: 0 });
  for (let i = 0; i < 50 && calls.length === before; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.slice(before).map((c) => [c.id, c.command.action, c.command.laneId]), [[profile.id, 'laneClose', b.lane]]);
  assert.equal(desktop.get(profile.id)?.lanes.has(b.lane), false);

  // A mission that never opened a lane, or one already closed, sends nothing.
  const idle = missionOn(profile);
  const mark = calls.length;
  bus.publish({ kind: 'mission_complete', missionId: idle.id, status: 'completed', exitCode: 0 });
  bus.publish({ kind: 'mission_complete', missionId: a.id, status: 'failed', exitCode: 1 });
  await routes.endMission(b.id);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, mark);
});

test('a closed desktop at mission end is not an unhandled rejection', async () => {
  const profile = createBrowserProfile({ name: 'Lanes gone', owner_user_id: alice.id });
  const a = missionOn(profile);
  await post('mission/command', { action: 'start' }, a.auth);
  desktopDown = true;
  const before = calls.length;
  try {
    await routes.endMission(a.id);
  } finally {
    desktopDown = false;
  }
  assert.equal(calls.at(-1)?.command.action, 'laneClose');
  assert.equal(calls.length, before + 1);
});

test('the credential fill checks and types in the mission\'s lane, never in the panel\'s tab', async () => {
  const profile = createBrowserProfile({ name: 'Lanes credentials', owner_user_id: alice.id });
  const row = upsertBrowserCredential(profile, { origin: 'https://login.example', username: 'lane-user', password: 'lane-secret' });
  const a = missionOn(profile);
  await post('mission/command', { action: 'navigate', url: 'https://login.example/form' }, a.auth);
  const before = calls.length;
  const filled = await post('mission/command', { action: 'fillCredential', credentialId: row.id, laneId: 'main' }, a.auth);
  assert.equal(filled.status, 200);
  assert.deepEqual(filled.json.result, { filled: true });
  const sent = calls.slice(before);
  assert.deepEqual(sent.map((c) => [c.command.action, c.command.laneId, c.command.origin]), [['fillCredential', a.lane, 'https://login.example']],
    'the desktop checks the origin on the mission\'s active tab, and types there');
  await routes.endMission(a.id);
});

test('the same site in two lanes is a warning in the answer, never a refusal; the lane cap comes from the desktop', async () => {
  const profile = createBrowserProfile({ name: 'Lanes warning', owner_user_id: alice.id });
  const a = missionOn(profile);
  const b = missionOn(profile);
  await post('mission/command', { action: 'newTab', url: 'https://shared.example/one' }, a.auth);
  const second = await post('mission/command', { action: 'navigate', url: 'https://shared.example/two' }, b.auth);
  assert.equal(second.status, 200);
  assert.match(second.json.result.warning, /Another browser lane has a tab on this origin/);
  // `main` plus three mission lanes fill the profile.
  const c = missionOn(profile);
  assert.equal((await post('mission/command', { action: 'start' }, c.auth)).status, 200);
  const d = missionOn(profile);
  const refused = await post('mission/command', { action: 'start' }, d.auth);
  assert.equal(refused.status, 409);
  assert.match(refused.json.error ?? '', /at most 4 lanes/);
  for (const m of [a, b, c, d]) await routes.endMission(m.id);
});

test('shared mode keeps every mission on the main lane and closes nothing at mission end', async () => {
  mode = 'shared';
  try {
    const profile = createBrowserProfile({ name: 'Lanes shared', owner_user_id: alice.id });
    const a = missionOn(profile);
    const before = calls.length;
    await post('mission/command', { action: 'start' }, a.auth);
    await post('mission/command', { action: 'navigate', url: 'https://shared-mode.example/', laneId: 'm-forged' }, a.auth);
    await post('mission/command', { action: 'stop' }, a.auth);
    const sent = calls.slice(before);
    assert.ok(sent.every((c) => c.command.laneId === undefined), 'nothing carries a lane');
    assert.ok(!sent.some((c) => c.command.action === 'laneOpen' || c.command.action === 'laneClose'));
    // The agent's stop still collects the profile's recording and picks first, as before lanes.
    assert.deepEqual(sent.map((c) => c.command.action), ['start', 'navigate', 'annotateCollect', 'recordStatus', 'stop']);
    const mark = calls.length;
    bus.publish({ kind: 'mission_complete', missionId: a.id, status: 'completed', exitCode: 0 });
    await routes.endMission(a.id);
    assert.equal(calls.length, mark);
  } finally {
    mode = 'per-mission';
  }
});

test('TIMON_BROWSER_LANES resolves environment, then config file, then per-mission; the settings table is ignored', () => {
  const previous = process.env.TIMON_BROWSER_LANES;
  const resolveWith = (env: string | undefined, file: string | undefined, table: string | undefined): BrowserLaneMode => {
    if (env === undefined) delete process.env.TIMON_BROWSER_LANES; else process.env.TIMON_BROWSER_LANES = env;
    const current = config();
    setConfig({ ...current, settings: file === undefined ? {} : { TIMON_BROWSER_LANES: file } });
    if (table !== undefined) dbApi.setSetting('TIMON_BROWSER_LANES', table);
    invalidateSettingsCache();
    return browserLaneMode();
  };
  try {
    assert.equal(resolveWith(undefined, undefined, undefined), 'per-mission');
    assert.equal(resolveWith(undefined, undefined, 'shared'), 'per-mission', 'the table cannot switch it');
    assert.equal(resolveWith(undefined, 'shared', undefined), 'shared');
    assert.equal(resolveWith('per-mission', 'shared', undefined), 'per-mission', 'the environment wins');
    assert.equal(resolveWith('everything', 'shared', undefined), 'shared', 'an unknown value falls to the next source');
  } finally {
    if (previous === undefined) delete process.env.TIMON_BROWSER_LANES; else process.env.TIMON_BROWSER_LANES = previous;
    resetConfig();
    invalidateSettingsCache();
  }
});
