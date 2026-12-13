import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { waitUntil } from '@/lib/test-wait';
import type { ProviderOverview } from '@/lib/provider-overview';
import type { CustomBackend } from './form';

/**
 * The Models section of a provider page against a daemon that behaves like the
 * real one: a save is answered, the list is read again, `backends_changed`
 * comes on the stream, and a default model nobody could pick is refused. What
 * each gesture costs in requests, and how long the switches stay locked.
 */
type Model = { slug: string; label: string; hidden?: boolean };
type Sent = { method: string; url: string; body: Record<string, unknown> };

function overview(): ProviderOverview {
  return {
    id: 'provider-claude', name: 'Claude', brand: null, icon: null, origin: 'plugin', pluginId: 'provider-claude', plugin: null, catalogAgent: null,
    enabled: true, isDefault: false,
    backends: [{ id: 'claude', label: 'Claude', active: true, disabled: false, reason: null, modelCount: 3, defaultModel: null, isDefault: false, remote: false }],
    modelCount: 3, agentCount: 0,
    connection: { signedIn: null, signInCommand: null, signInThen: null, acceptsAccounts: false, accounts: [] },
    secret: { required: false, present: false, names: [] }, programs: [], status: 'available', updateAvailable: false,
  };
}

function claude(models: Model[], defaultModel: string | null): CustomBackend {
  return {
    id: 'claude', file: null, origin: 'plugin', label: 'Claude', dialect: null, protocol: null, baseUrl: null, models, defaultModel,
    icon: null, brand: 'claude', hasVaultKey: false, active: true, reason: null, warnings: [],
  };
}

/** A stand-in for the one stream the app opens: the test sends its events. */
class FakeEventSource {
  static readonly CLOSED = 2;
  static current: FakeEventSource | null = null;
  readyState = 1;
  private readonly handlers = new Map<string, Set<(event: MessageEvent) => void>>();
  constructor() { FakeEventSource.current = this; }
  addEventListener(type: string, fn: (event: MessageEvent) => void): void {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: (event: MessageEvent) => void): void { this.handlers.get(type)?.delete(fn); }
  close(): void { this.readyState = FakeEventSource.CLOSED; }
  emit(type: string): void { for (const fn of this.handlers.get(type) ?? []) fn(new MessageEvent(type, { data: '{}' })); }
}

async function mount(start: { models: Model[]; defaultModel: string | null }) {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const install = (key: string, value: unknown) => {
    if (!saved.has(key)) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  install('window', dom.window);
  install('self', dom.window);
  for (const key of ['document', 'navigator', 'HTMLElement', 'HTMLButtonElement', 'HTMLInputElement', 'Element', 'Node', 'DocumentFragment',
    'MutationObserver', 'NodeFilter', 'SVGElement', 'Event', 'CustomEvent', 'FocusEvent', 'MouseEvent', 'KeyboardEvent', 'InputEvent',
    'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    install(key, (dom.window as unknown as Record<string, unknown>)[key]);
  }
  install('IS_REACT_ACT_ENVIRONMENT', true);
  install('EventSource', FakeEventSource);

  const state = { ...start };
  const sent: Sent[] = [];
  /** The management list's reads, held while `hold` is set: a slow daemon. */
  const reads: string[] = [];
  let release: (() => void) | null = null;
  let held: Promise<void> | null = null;
  const hold = () => { held = new Promise((resolve) => { release = resolve; }); };
  const unhold = () => { held = null; release?.(); release = null; };
  install('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (method === 'PATCH' && url === '/api/ui/backends/manage/claude') {
      const body = JSON.parse(String(init?.body)) as { models: Model[]; defaultModel: string | null };
      sent.push({ method, url, body });
      // The daemon's own guard (`saveBackendOverlay`): a default must stay pickable.
      if (body.defaultModel && !body.models.some((model) => model.slug === body.defaultModel && !model.hidden)) {
        return Response.json({ error: 'The default model must be visible' }, { status: 409 });
      }
      state.models = body.models;
      state.defaultModel = body.defaultModel;
      // After the answer: an event that overtakes it costs one more read, on purpose
      // (`patchBackend` drops what was read while the write was on its way).
      setTimeout(() => FakeEventSource.current?.emit('backends_changed'), 5);
      return Response.json({});
    }
    if (method !== 'GET') return new Response(null, { status: 404 });
    if (url === '/api/ui/providers/overview') return Response.json({ providers: [overview()], defaultBackend: 'claude' });
    if (url === '/api/ui/backends/manage') {
      reads.push(url);
      if (held) await held;
      return Response.json({ backends: [claude(state.models, state.defaultModel)], protocols: [] });
    }
    if (url === '/api/ui/backends/claude-token') return Response.json({ configured: false, readable: false, serviceOutsideSession: false });
    return new Response(null, { status: 404 });
  });

  const React = await import('react');
  install('React', React);
  const { createRoot } = await import('react-dom/client');
  const { setLocale, getLocale } = await import('@/lib/i18n');
  const previousLocale = getLocale();
  setLocale('en');
  const slots = await import('@/lib/plugin-host/slots');
  slots.resetSlotsForTests();
  slots.declareSlot('settings.provider.section', 'list');
  const { coreBackendsClient } = await import('@/plugins-client/backends');
  coreBackendsClient.apply({
    id: coreBackendsClient.module,
    realtime: { subscribe: () => () => {} } as never,
    caps: null,
    zoneVisible: () => true,
    options: {},
    register: (options, Component) => (options.slot === 'settings.provider.section'
      ? slots.register({ ...options, pluginId: coreBackendsClient.module }, Component)
      : () => {}),
    onDispose: () => {},
  });
  const { ProviderPage } = await import('@/components/provider-page/provider-page');
  // `require`, not `import()`: the components load sonner's CommonJS build, another `toast` object.
  const { toast } = createRequire(import.meta.url)('sonner') as typeof import('sonner');
  const toasts: string[] = [];
  const originals = { info: toast.info, error: toast.error, success: toast.success };
  toast.info = ((message: string) => { toasts.push(`info: ${message}`); return 0; }) as typeof toast.info;
  toast.error = ((message: string) => { toasts.push(`error: ${message}`); return 0; }) as typeof toast.error;
  toast.success = ((message: string) => { toasts.push(`success: ${message}`); return 0; }) as typeof toast.success;

  const root = createRoot(document.getElementById('root')!);
  await React.act(async () => { root.render(React.createElement(ProviderPage, { requested: 'provider-claude', onBack: () => {} })); });
  const section = () => document.querySelector('[data-provider-section="models"]');
  const until = (condition: () => boolean, what: string) => waitUntil(React.act, condition, what);
  await until(() => section()?.querySelector('[data-model-row]') !== null && section()?.querySelector('[data-model-row]') !== undefined, 'the Models section');

  return {
    state, sent, reads, toasts, hold, unhold, section, until,
    rows: () => Array.from(section()?.querySelectorAll('[data-model-row]') ?? []).map((row) => row.getAttribute('data-model-row')),
    switchOf: (slug: string) => section()!.querySelector(`[data-model-row="${slug}"] button[role="switch"]`) as HTMLButtonElement,
    button: (label: string) => Array.from(section()?.querySelectorAll('button') ?? []).find((b) => b.textContent === label) as HTMLButtonElement | undefined,
    count: () => section()?.querySelector('[data-models-count]')?.textContent,
    click: (el: Element) => React.act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); }),
    type: (el: HTMLInputElement, value: string) => React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    }),
    settle: () => React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); }),
    async close() {
      unhold();
      await React.act(async () => { root.unmount(); });
      await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
      Object.assign(toast, originals);
      slots.resetSlotsForTests();
      setLocale(previousLocale);
      dom.window.close();
      FakeEventSource.current = null;
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete (globalThis as Record<string, unknown>)[key];
      }
    },
  };
}

const THREE: Model[] = [{ slug: 'opus', label: 'Opus' }, { slug: 'haiku', label: 'Haiku' }, { slug: 'sonnet', label: 'Sonnet' }];

test('a page reads the management list once, however many of its sections need it', async () => {
  const page = await mount({ models: THREE, defaultModel: 'opus' });
  try {
    await page.settle();
    assert.equal(page.reads.length, 1, 'Models and Settings share one read on entry');
  } finally {
    await page.close();
  }
});

test('a model switch is free again as soon as the daemon took the save, and costs one read', async () => {
  const page = await mount({ models: THREE, defaultModel: 'opus' });
  try {
    await page.settle();
    const before = page.reads.length;
    // The list is slow to come back: the switch must not wait for it.
    page.hold();
    await page.click(page.switchOf('haiku'));
    await page.until(() => page.sent.length === 1, 'the save');
    await page.until(() => !page.switchOf('sonnet').disabled, 'the switches unlocked');
    assert.equal(page.switchOf('haiku').getAttribute('aria-checked'), 'false', 'shown as saved before the list comes back');
    assert.equal(page.count(), '2 of 3 models appear in the selector');
    page.unhold();
    await page.settle();
    // The save's own refresh, the stream's backends_changed and both sections: one read.
    assert.equal(page.reads.length - before, 1, `one read after a save, not ${page.reads.length - before}`);
    assert.equal(page.switchOf('haiku').getAttribute('aria-checked'), 'false');
  } finally {
    await page.close();
  }
});

const shownOf = (models: readonly Model[]) => models.filter((model) => !model.hidden).map((model) => model.slug);

test('Hide all hides every model but the default, which it keeps and says why', async () => {
  const page = await mount({ models: THREE, defaultModel: 'opus' });
  try {
    await page.click(page.button('Hide all')!);
    await page.until(() => page.sent.length === 1, 'the save');
    await page.settle();
    assert.deepEqual(shownOf(page.state.models), ['opus'], 'saved, not refused');
    assert.equal(page.state.defaultModel, 'opus');
    assert.equal(page.count(), '1 of 3 models appear in the selector');
    assert.deepEqual(page.toasts, ['info: Opus stays visible: it is this provider\'s default model, and the selector always offers it. Make another model the default to hide it.']);
    assert.ok(page.button('Show all'), 'what is left to do is to show them again');

    await page.click(page.button('Show all')!);
    await page.until(() => page.sent.length === 2, 'the second save');
    await page.settle();
    assert.deepEqual(shownOf(page.state.models), ['opus', 'haiku', 'sonnet']);
  } finally {
    await page.close();
  }
});

test('Hide all on a search acts on what the search shows', async () => {
  const page = await mount({ models: THREE, defaultModel: 'opus' });
  try {
    const search = page.section()!.querySelector('input[type="search"]') as HTMLInputElement;

    // The default is among the results: the other result is hidden, the default kept.
    await page.type(search, 'o');
    assert.deepEqual(page.rows(), ['opus', 'sonnet']);
    await page.click(page.button('Hide all')!);
    await page.until(() => page.sent.length === 1, 'the save');
    await page.settle();
    assert.deepEqual(shownOf(page.state.models), ['opus', 'haiku'], 'a model the search hides is left alone');
    assert.equal(page.toasts.length, 1);
    assert.match(page.toasts[0]!, /^info: Opus stays visible/);

    // The default is not among them: the action simply succeeds, nothing to say.
    await page.type(search, 'haiku');
    await page.click(page.button('Hide all')!);
    await page.until(() => page.sent.length === 2, 'the second save');
    await page.settle();
    assert.deepEqual(shownOf(page.state.models), ['opus']);
    assert.equal(page.toasts.length, 1, 'no message when the default was not in the way');
    assert.ok(!page.toasts.some((line) => line.startsWith('error')));
  } finally {
    await page.close();
  }
});
