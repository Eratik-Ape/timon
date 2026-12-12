import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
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

function fakeTab(id: string) {
  const contents = { getURL: () => 'https://example.test/', getTitle: () => id,
    isDestroyed: () => false, navigationHistory: { canGoBack: () => false, canGoForward: () => false } };
  return { id, view: { webContents: contents }, crashWaiters: new Set(), crash: null, crashes: [] };
}

function fakeProfile(id: string, tabId: string) {
  return { id, dialogs: new Map(), tabs: new Map([[tabId, fakeTab(tabId)]]), activeTabId: tabId,
    viewport: { width: 640, height: 480, mobile: false }, fileChooser: null, permissions: new Map(),
    downloads: new Map(), contextMenu: null, audioMuted: true, annotation: null, annotationPicks: [], annotationCapturing: 0 };
}

interface TestEngine {
  profiles: Map<string, ReturnType<typeof fakeProfile>>;
  command(body: Record<string, unknown>): Promise<{ profileId: string; activeTabId: string; tabs: Array<{ id: string }> }>;
  cdp(tab: { id: string }): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

function fixture() {
  const exports: { NativeBrowserEngine?: new (home: string) => TestEngine } = {};
  const ipcMain = new EventEmitter();
  runInNewContext(compiled, {
    exports, console, Buffer, URL, setTimeout, clearTimeout, setInterval, clearInterval,
    require: (name: string) => name === 'electron' ? { ipcMain }
      : name === './native-browser-protocol.js' ? protocol
        : name === './native-browser-credentials.js' ? credentials : nodeRequire(name),
  });
  const Engine = exports.NativeBrowserEngine;
  assert.ok(Engine);
  const engine = new Engine(tmpdir());
  const close = async () => { engine.profiles.clear(); await engine.close(); };
  return { engine, close };
}

test('a pending navigation cannot block another profile or expose the first profile’s tabs', { timeout: 5000 }, async () => {
  const { engine, close } = fixture();
  engine.profiles.set('p1', fakeProfile('p1', 't1'));
  engine.profiles.set('p2', fakeProfile('p2', 't2'));
  const renderer = new EventEmitter();
  const entered = new Promise<void>((resolve) => renderer.once('navigating', resolve));
  const released = new Promise<void>((resolve) => renderer.once('release', resolve));
  engine.cdp = async (tab) => {
    if (tab.id === 't1') {
      renderer.emit('navigating');
      await released;
    }
    return {};
  };
  const pending = engine.command({ profileId: 'p1', action: 'navigate', url: 'https://slow.example.test/' });
  void pending.catch(() => {});
  try {
    await entered;
    const other = await engine.command({ profileId: 'p2', action: 'navigate', url: 'https://fast.example.test/' });
    assert.equal(other.profileId, 'p2');
    assert.equal(other.activeTabId, 't2');
    assert.equal(other.tabs.length, 1);
    assert.equal(other.tabs[0]?.id, 't2');
    for (const action of ['activateTab', 'closeTab']) {
      await assert.rejects(engine.command({ profileId: 'p2', action, tabId: 't1' }),
        (error: unknown) => error instanceof protocol.BrowserCommandError && error.statusCode === 404);
    }
  } finally {
    renderer.emit('release');
    await pending.catch(() => {});
    await close();
  }
});
