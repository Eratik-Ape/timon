import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as protocol from './native-browser-protocol.js';

const nodeRequire = createRequire(import.meta.url);
const source = (await readFile(new URL('./native-browser.ts', import.meta.url), 'utf8'))
  .replaceAll('import.meta.url', JSON.stringify(new URL('./native-browser.ts', import.meta.url).href));
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

interface FakeContents extends EventEmitter {
  reloads: number; sent: string[]; isDestroyed: () => boolean; reload: () => void;
  debugger: { isAttached: () => boolean; attach: () => void; sendCommand: (method: string) => Promise<unknown> };
  capturePage: () => Promise<unknown>;
}

function fixture() {
  const exports: Record<string, any> = {};
  const warnings: string[] = [];
  const quiet = { ...console, warn: (...parts: unknown[]) => { warnings.push(parts.join(' ')); } };
  runInNewContext(compiled, {
    exports, console: quiet, Buffer, URL, setTimeout, clearTimeout,
    require: (name: string) => name === 'electron' ? { ipcMain: new EventEmitter() }
      : name === './native-browser-protocol.js' ? protocol : nodeRequire(name),
  });
  const engine = new exports.NativeBrowserEngine('/unused');
  const contents = new EventEmitter() as FakeContents;
  Object.assign(contents, {
    reloads: 0, sent: [] as string[],
    isDestroyed: () => false,
    reload: () => { contents.reloads++; },
    // A dead renderer answers nothing: every command hangs, as it does after `kill -9`.
    debugger: { isAttached: () => true, attach: () => {}, sendCommand: (method: string) => { contents.sent.push(method); return new Promise(() => {}); } },
    capturePage: () => new Promise(() => {}),
  });
  const tab = { id: 'tab', view: { webContents: contents }, uiWaiters: new Set(), crashWaiters: new Set(), crash: null, crashes: [] as number[] };
  const lane = { id: 'main', stopping: false, dialogs: new Map(), tabs: new Map([['tab', tab]]), activeTabId: 'tab',
    viewport: { width: 640, height: 480, mobile: false }, permissions: new Map() };
  const profile = { id: 'profile-a', main: lane, lanes: new Map(), annotation: null };
  engine.profiles.set(profile.id, profile);
  engine.watchRenderer(lane, tab);
  const gone = (reason = 'killed') => contents.emit('render-process-gone', {}, { reason, exitCode: 9 });
  const close = async () => { engine.queues.clear(); engine.profiles.clear(); await engine.close(); };
  return { engine, profile, lane, tab, contents, warnings, gone, close };
}

const crashed = (pattern: RegExp) => (error: unknown) =>
  error instanceof protocol.BrowserCommandError && error.statusCode === 503 && pattern.test(error.message);

test('a dead renderer fails the waiting commands at once, then the tab reloads', { timeout: 2000 }, async () => {
  const { engine, tab, contents, warnings, gone, close } = fixture();
  try {
    const evaluate = engine.cdp(tab, 'Runtime.evaluate', { expression: '1' });
    const click = engine.cdp(tab, 'Input.dispatchMouseEvent', {});
    gone();
    await assert.rejects(evaluate, crashed(/crashed and is reloading/));
    await assert.rejects(click, crashed(/crashed and is reloading/));
    assert.equal(tab.crashWaiters.size, 0);
    assert.equal(contents.reloads, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /renderer is gone \(killed, exit code 9\): reloading the tab/);
    // Until the reload starts, renderer work fails at once rather than waiting for its timeout.
    const sentBefore = contents.sent.length;
    await assert.rejects(engine.cdp(tab, 'Runtime.evaluate', { expression: '1' }), crashed(/reloading/));
    assert.equal(contents.sent.length, sentBefore, 'nothing is sent to a dead renderer');
    contents.emit('did-start-navigation', {}, 'https://example.com/', false, true);
    assert.equal(tab.crash, null);
    void engine.cdp(tab, 'Runtime.evaluate', { expression: '1' }).catch(() => {});
    assert.equal(contents.sent.at(-1), 'Runtime.evaluate');
  } finally { await close(); }
});

test('a screenshot waiting on a dead renderer fails at once', { timeout: 2000 }, async () => {
  const { engine, profile, contents, gone, close } = fixture();
  try {
    const shot = engine.command({ profileId: profile.id, action: 'screenshot' });
    await new Promise((resolve) => setImmediate(resolve));
    gone('crashed');
    await assert.rejects(shot, crashed(/crashed and is reloading/));
    await assert.rejects(engine.command({ profileId: profile.id, action: 'screenshot' }), crashed(/reloading/));
    contents.emit('dom-ready');
    assert.equal(profile.main.tabs.get('tab')!.crash, null);
  } finally { await close(); }
});

test('a page that keeps crashing is reloaded three times a minute, then left for a navigation', { timeout: 2000 }, async () => {
  const { engine, tab, contents, warnings, gone, close } = fixture();
  try {
    for (let crash = 0; crash < 3; crash++) {
      gone('crashed');
      contents.emit('did-start-navigation', {}, 'https://example.com/', false, true);
    }
    assert.equal(contents.reloads, 3);
    gone('crashed');
    assert.equal(contents.reloads, 3, 'the fourth crash within a minute is not reloaded');
    assert.match(warnings.at(-1)!, /not reloading it again after 3 crashes within a minute/);
    await assert.rejects(engine.cdp(tab, 'Runtime.evaluate', { expression: '1' }), crashed(/keeps crashing.*navigate/));
    // A navigation is what brings it back: it still reaches the debugger.
    void engine.cdp(tab, 'Page.navigate', { url: 'https://example.com/' }).catch(() => {});
    assert.equal(contents.sent.at(-1), 'Page.navigate');
    // Crashes older than a minute no longer count.
    tab.crashes = tab.crashes.map((at) => at - 61_000);
    gone('crashed');
    assert.equal(contents.reloads, 4);
  } finally { await close(); }
});

test('a renderer that ends with its profile is neither reported nor reloaded', { timeout: 2000 }, async () => {
  const { lane, tab, contents, warnings, gone, close } = fixture();
  try {
    lane.stopping = true;
    gone('clean-exit');
    assert.equal(contents.reloads, 0);
    assert.equal(tab.crash, null);
    assert.equal(warnings.length, 0);
  } finally { await close(); }
});
