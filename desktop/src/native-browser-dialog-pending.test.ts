import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as protocol from './native-browser-protocol.js';
import * as credentials from './native-browser-credentials.js';

const nodeRequire = createRequire(import.meta.url);
const source = (await readFile(new URL('./native-browser.ts', import.meta.url), 'utf8'))
  .replaceAll('import.meta.url', JSON.stringify(new URL('./native-browser.ts', import.meta.url).href));
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

interface FakeImage { resizedTo?: { width: number; height: number } }

function fakeImage(width: number, height: number, bytes = 'frame'): FakeImage & Record<string, unknown> {
  const image: FakeImage & Record<string, unknown> = {
    isEmpty: () => width === 0 || height === 0,
    getSize: () => ({ width, height }),
    resize: (size: { width: number; height: number }) => ({ ...fakeImage(size.width, size.height, `${bytes}@${size.width}x${size.height}`), resizedTo: size }),
    toJPEG: (quality: number) => Buffer.from(quality === 72 ? bytes : 'wrong-quality'),
  };
  return image;
}

function fixture() {
  const exports: Record<string, any> = {};
  const ipcMain = new EventEmitter();
  runInNewContext(compiled, {
    exports, console, Buffer, URL, setTimeout, clearTimeout,
    require: (name: string) => name === 'electron' ? { ipcMain }
      : name === './native-browser-protocol.js' ? protocol
        : name === './native-browser-credentials.js' ? credentials : nodeRequire(name),
  });
  const engine = new exports.NativeBrowserEngine('/unused');
  const contents: Record<string, unknown> = { getURL: () => 'https://example.com/', getTitle: () => 'Fixture',
    isDestroyed: () => false, navigationHistory: { canGoBack: () => false, canGoForward: () => false } };
  const tab = { id: 'tab', view: { webContents: contents }, crashWaiters: new Set(), crash: null, crashes: [] };
  const lane = { id: 'main', dialogs: new Map(), tabs: new Map([['tab', tab]]), activeTabId: 'tab',
    viewport: { width: 640, height: 480, mobile: false }, fileChooser: null, permissions: new Map(),
    contextMenu: null, audioMuted: true };
  const profile = { id: 'profile-a', main: lane, lanes: new Map(), downloads: new Map(),
    annotation: null, annotationPicks: [], annotationCapturing: 0 };
  engine.profiles.set(profile.id, profile);
  const command = (action: string, body: Record<string, unknown> = {}) => engine.command({ profileId: profile.id, action, ...body });
  const close = async () => { engine.queues.clear(); engine.profiles.clear(); await engine.close(); };
  return { engine, profile, lane, contents, command, close };
}

test('pending dialogs reject new renderer work immediately but allow status and the dialog response', { timeout: 1000 }, async () => {
  const { engine, profile, lane, command, close } = fixture();
  let answered = false;
  lane.dialogs.set('dialog', { id: 'dialog', tabId: 'tab', type: 'prompt', respond: () => { answered = true; } });
  engine.queues.set(`${profile.id}:main`, { tail: new Promise(() => {}) });
  try {
    for (const action of ['resize', 'screenshot', 'evaluate', 'input', 'clipboardRead', 'captureCredential']) {
      await assert.rejects(command(action), (error: unknown) => error instanceof protocol.BrowserCommandError && error.statusCode === 409);
    }
    assert.throws(() => engine.mediaSource(profile.id), /pending browser dialog/);
    assert.equal((await command('status')).dialog.id, 'dialog');
    await command('dialogRespond', { dialogId: 'dialog', accept: false });
    assert.equal(answered, true);
    assert.equal(lane.dialogs.size, 0);
  } finally { await close(); }
});

test('a dialog appearing while resize is queued prevents viewport mutation and CDP calls', { timeout: 1000 }, async () => {
  const { engine, profile, lane, command, close } = fixture();
  let release!: () => void;
  engine.queues.set(`${profile.id}:main`, { tail: new Promise<void>((resolve) => { release = resolve; }) });
  engine.cdp = () => assert.fail('A blocked renderer must not receive another CDP command');
  const pending = command('resize', { width: 390, height: 844, mobile: true });
  lane.dialogs.set('dialog', { id: 'dialog' });
  try {
    release();
    await assert.rejects(pending, /pending browser dialog/);
    assert.deepEqual(lane.viewport, { width: 640, height: 480, mobile: false });
  } finally { await close(); }
});

test('a dialog does not cancel an already started screenshot or invalidate an existing media source', { timeout: 1000 }, async () => {
  const { engine, profile, lane, command, contents, close } = fixture();
  let complete!: (image: FakeImage) => void;
  let started!: () => void;
  const wasStarted = new Promise<void>((resolve) => { started = resolve; });
  contents.capturePage = () => { started(); return new Promise((resolve) => { complete = resolve; }); };
  const source = engine.mediaSource(profile.id);
  const screenshot = command('screenshot');
  try {
    await wasStarted;
    lane.dialogs.set('dialog', { id: 'dialog' });
    complete(fakeImage(640, 480, 'completed-frame'));
    assert.equal((await screenshot).data, Buffer.from('completed-frame').toString('base64'));
    assert.equal(source.webContents, contents);
  } finally { await close(); }
});

test('screenshot captures the composited frame without the debugger, in viewport CSS px', { timeout: 1000 }, async () => {
  const { engine, contents, command, close } = fixture();
  engine.cdp = () => assert.fail('Page.captureScreenshot never answers one call in two on a static page (TODO #473)');
  try {
    contents.capturePage = async () => fakeImage(640, 480);
    assert.deepEqual({ ...(await command('screenshot')) },
      { data: Buffer.from('frame').toString('base64'), mimeType: 'image/jpeg', width: 640, height: 480 });
    // A HiDPI frame comes back at the size the command always declared.
    contents.capturePage = async () => fakeImage(1280, 960);
    const hidpi = await command('screenshot');
    assert.equal(Buffer.from(hidpi.data, 'base64').toString(), 'frame@640x480');
    assert.deepEqual([hidpi.width, hidpi.height], [640, 480]);
  } finally { await close(); }
});

test('screenshot refuses an empty frame and a closed tab instead of answering a blank image', { timeout: 3000 }, async () => {
  const { contents, command, close } = fixture();
  try {
    contents.capturePage = async () => fakeImage(0, 0);
    await assert.rejects(command('screenshot'), (error: unknown) => error instanceof protocol.BrowserCommandError && error.statusCode === 503);
    // Electron 45 rejects where Electron 33 answered an empty image: retried, then the same 503, not a raw Viz error.
    let attempts = 0;
    contents.capturePage = async () => { attempts += 1; throw new Error('UnknownVizError'); };
    await assert.rejects(command('screenshot'), (error: unknown) => error instanceof protocol.BrowserCommandError && error.statusCode === 503);
    assert.equal(attempts, 5);
    contents.isDestroyed = () => true;
    contents.capturePage = () => assert.fail('A closed tab must not be captured');
    await assert.rejects(command('screenshot'), (error: unknown) => error instanceof protocol.BrowserCommandError && error.statusCode === 409);
  } finally { await close(); }
});

test('a frame missing for a moment after a resize is captured once it is there', { timeout: 3000 }, async () => {
  const { contents, command, close } = fixture();
  try {
    let attempts = 0;
    contents.capturePage = async () => { attempts += 1; if (attempts < 3) throw new Error('UnknownVizError'); return fakeImage(640, 480); };
    assert.deepEqual([(await command('screenshot')).width, attempts], [640, 3]);
  } finally { await close(); }
});

test('a right click returns once the page\'s context menu is known, which Electron 45 reports after the release', { timeout: 3000 }, async () => {
  const { engine, lane, contents, command, close } = fixture();
  const page = new EventEmitter();
  Object.assign(contents, { once: page.once.bind(page), removeListener: page.removeListener.bind(page) });
  const sent: string[] = [];
  engine.cdp = async (_tab: unknown, _method: string, params: { type: string; button: string }) => {
    sent.push(`${params.type}:${params.button}`);
    // What the engine's own listener does, later than the CDP answer, as Electron 45 does it.
    if (params.type === 'mouseReleased' && params.button === 'right') {
      setTimeout(() => { lane.contextMenu = { id: 'menu', tabId: 'tab', x: 5, y: 5 }; page.emit('context-menu'); }, 30);
    }
    return {};
  };
  try {
    await command('input', { event: { type: 'click', x: 5, y: 5, button: 'right' } });
    assert.deepEqual(lane.contextMenu, { id: 'menu', tabId: 'tab', x: 5, y: 5 });
    assert.equal(page.listenerCount('context-menu'), 0, 'the wait leaves no listener behind');
    // A page that cancels its menu emits nothing: the click still returns, after the bounded wait.
    lane.contextMenu = null;
    engine.cdp = async () => ({});
    const started = Date.now();
    await command('input', { event: { type: 'click', x: 5, y: 5, button: 'right' } });
    assert.ok(Date.now() - started < 2000);
    assert.equal(lane.contextMenu, null);
    assert.equal(page.listenerCount('context-menu'), 0);
    // A left click never waits for a menu.
    const left = Date.now();
    await command('input', { event: { type: 'click', x: 5, y: 5 } });
    assert.ok(Date.now() - left < 200);
    assert.ok(sent.includes('mouseReleased:right'));
  } finally { await close(); }
});
