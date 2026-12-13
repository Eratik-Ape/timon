import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { waitUntil } from '../lib/test-wait';
import { BROWSER_LANE_COMMANDS, laneCommandInput, laneLabel, sharedLaneSites } from '../lib/native-browser';

const LANE = `m-${'a'.repeat(32)}`;

test('only a lane command names the watched lane; the main lane is never named', () => {
  assert.deepEqual(laneCommandInput('screenshot', LANE, { clientId: 'c' }), { clientId: 'c', laneId: LANE });
  assert.deepEqual(laneCommandInput('screenshot', 'main', { clientId: 'c' }), { clientId: 'c' });
  for (const action of ['start', 'stop', 'listCredentials', 'fillCredential', 'recordStart', 'annotateStart', 'downloadDelete', 'mediaOffer']) {
    assert.deepEqual(laneCommandInput(action, LANE, {}), {}, action);
  }
});

test('the panel\'s lane commands are the daemon\'s, word for word', () => {
  const source = readFileSync(new URL('../../../orchestrator/src/plugins-bundled/browser-embedded/native-routes.ts', import.meta.url), 'utf8');
  const literal = /const ownerLaneCommands = new Set\(\[([^\]]+)\]\)/.exec(source)?.[1];
  assert.ok(literal, 'ownerLaneCommands in native-routes.ts');
  const daemon = [...literal.matchAll(/'([A-Za-z]+)'/g)].map((match) => match[1]).sort();
  assert.deepEqual([...BROWSER_LANE_COMMANDS].sort(), daemon);
});

test('a site open in two sets of tabs is named once, by host; a lane is named by its agent', () => {
  assert.deepEqual(sharedLaneSites([
    { id: 'main', tabCount: 2, origins: ['https://shop.example', 'https://mail.example'], agent: null },
    { id: LANE, tabCount: 1, origins: ['https://shop.example'], agent: 'scout' },
    { id: 'm-b', tabCount: 1, origins: ['https://news.example', 'https://news.example'], agent: null },
  ]), ['shop.example']);
  assert.deepEqual(sharedLaneSites(undefined), []);
  assert.equal(laneLabel({ id: 'main', tabCount: 1, origins: [], agent: null }), 'Your tabs');
  assert.equal(laneLabel({ id: LANE, tabCount: 1, origins: [], agent: 'scout' }), 'scout');
  assert.equal(laneLabel({ id: LANE, tabCount: 1, origins: [], agent: null }), 'An agent');
});

test('the owner picks a mission\'s tabs from a picto in the address field, follows them by captures, and is brought back when they close', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/chat?agent=orphan', pretendToBeVisual: true });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const install = (key: string, value: unknown) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'CustomEvent', 'MutationObserver', 'getComputedStyle']) {
    install(key, key === 'window' ? dom.window : (dom.window as unknown as Record<string, unknown>)[key]);
  }
  install('IS_REACT_ACT_ENVIRONMENT', true);
  install('ResizeObserver', class { constructor(private callback: () => void) {} observe() { this.callback(); } disconnect() {} });
  dom.window.innerWidth = 390;
  dom.window.innerHeight = 1000;
  dom.window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as Window['matchMedia'];
  dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 200, left: 0, top: 200, width: 300, height: 600, right: 300, bottom: 800, toJSON() {} });
  const React = await import('react');
  install('React', React);
  const { createRoot } = await import('react-dom/client');
  const { PathnameContext, SearchParamsContext } = await import('next/dist/shared/lib/hooks-client-context.shared-runtime');
  const { WorkspaceLayoutProvider } = await import('./workspace-layout-provider');
  const { NativeBrowserView } = await import('./native-browser-panel');
  function Harness() {
    return React.createElement('div', { 'data-dock-mode': 'floating' }, React.createElement(NativeBrowserView, {
      agent: 'orphan', visible: true, available: true, capabilityError: null, retryCapability: () => {},
      display: 'auto', onDisplay: () => {}, placement: 0,
    }));
  }
  const original = globalThis.fetch;
  const commands: Record<string, unknown>[] = [];
  const profile = { id: 'shared-profile', name: 'Shop', scope_kind: 'custom', scope_ref: null };
  let laneOpen = true;
  const lanes = () => [
    { id: 'main', tabCount: 1, origins: ['https://shop.example'], agent: null },
    ...(laneOpen ? [{ id: LANE, tabCount: 1, origins: ['https://shop.example'], agent: 'scout' }] : []),
  ];
  const state = (laneId?: string) => laneId
    ? { profileId: profile.id, laneId, running: laneOpen, tabs: laneOpen ? [{ id: 'lane-tab', url: 'https://shop.example/cart', title: 'Cart' }] : [],
      activeTabId: laneOpen ? 'lane-tab' : null, width: 1366, height: 768, control: { holder: null, kind: null }, lanes: lanes() }
    : { profileId: profile.id, running: true, tabs: [{ id: 'tab-1', url: 'https://shop.example/', title: 'Shop' }], activeTabId: 'tab-1',
      width: 300, height: 600, control: { holder: 'you', kind: 'human' }, lanes: lanes() };
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/api/ui/auth/me') return Response.json({ user: { id: 'owner' } });
    if (url === '/api/ui/agents/orphan') return Response.json({ agent: { project: null } });
    if (url.startsWith('/api/ui/layout?')) return Response.json({ layout: { open: true, display: 'auto', width: 520 } });
    if (url.endsWith('/profiles')) return Response.json({ profiles: [profile] });
    if (url.includes('/resolve?')) return Response.json({ profile });
    assert.ok(url.endsWith('/shared-profile/command'), `unexpected backend: ${url}`);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    commands.push(body);
    const laneId = typeof body.laneId === 'string' ? body.laneId : undefined;
    if (body.action === 'claimControl' || body.action === 'releaseControl') return Response.json({ result: { control: state(laneId).control } });
    if (body.action === 'screenshot') return Response.json({ result: { data: 'AAAA', mimeType: 'image/jpeg', width: 1366, height: 768 } });
    if (body.action === 'mediaOffer') return Response.json({ error: 'no video here' }, { status: 503 });
    return Response.json({ result: state(laneId) });
  };
  const root = createRoot(document.getElementById('root')!);
  const until = (condition: () => boolean, what: string) => waitUntil(React.act, condition, what);
  const button = (label: string) => Array.from(document.querySelectorAll('button')).find((node) => node.getAttribute('aria-label') === label || node.textContent?.startsWith(label));
  const text = () => document.getElementById('root')!.textContent ?? '';
  try {
    await React.act(async () => root.render(React.createElement(PathnameContext.Provider, { value: '/chat' }, React.createElement(SearchParamsContext.Provider, { value: new URLSearchParams('agent=orphan') }, React.createElement(WorkspaceLayoutProvider, { children: React.createElement(Harness) })))));
    await until(() => !!button('Whose tabs to show'), 'the lane picto once the profile lists two sets of tabs');
    const picto = button('Whose tabs to show')!;
    assert.ok(picto.parentElement?.querySelector('input[aria-label="Web address"]'), 'the picto sits in the address field, not beside it');
    const notice = document.querySelector('[data-browser-chrome="lanes"]');
    assert.equal(notice?.textContent, 'shop.example is open in two sets of tabs', 'one short line');
    assert.match(notice?.getAttribute('title') ?? '', /share its sign-ins and saved data/, 'the explanation is the tooltip');

    await React.act(async () => picto.click());
    await until(() => !!document.querySelector('[role="dialog"][aria-label="Tabs on this profile"]'), 'the list of the profile\'s tabs');
    assert.match(text(), /Your tabs/);
    const mark = commands.length;
    await React.act(async () => button('scout')!.click());
    await until(() => commands.slice(mark).some((call) => call.action === 'screenshot' && call.laneId === LANE), 'a capture of the mission\'s tabs');
    assert.ok(button('Showing scout\'s tabs'), 'the picto says whose tabs are shown');
    assert.equal((document.querySelector('input[aria-label="Web address"]') as HTMLInputElement).value, 'https://shop.example/cart');
    const watched = commands.slice(mark);
    assert.ok(watched.some((call) => call.action === 'status' && call.laneId === LANE));
    assert.ok(!commands.some((call) => call.action === 'resize' && call.laneId !== undefined), 'the panel never resizes an agent\'s page');
    assert.ok(!commands.some((call) => String(call.action).startsWith('media') && call.laneId !== undefined), 'a mission\'s tabs are followed by captures');
    const later = commands.length;
    await until(() => commands.slice(later).filter((call) => call.action === 'screenshot').length >= 2, 'captures to keep coming');
    assert.ok(!commands.slice(later).some((call) => call.action === 'resize' || String(call.action).startsWith('media')), 'nothing else while watching');
    assert.ok(watched.every((call) => call.laneId === undefined || call.laneId === LANE));

    // The mission ended: its tabs are gone, and the panel shows the user's own again.
    laneOpen = false;
    await until(() => /The agent's tabs closed: back to yours\./.test(text()), 'the notice that the agent\'s tabs closed');
    const back = commands.length;
    await until(() => commands.slice(back).some((call) => call.action === 'status' && call.laneId === undefined), 'the panel to follow the main lane again');
    assert.equal(button('Whose tabs to show'), undefined, 'one set of tabs left: no picto');
  } finally {
    await React.act(async () => root.unmount());
    globalThis.fetch = original;
    for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as Record<string, unknown>)[key]; }
    dom.window.close();
  }
});
