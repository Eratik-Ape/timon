import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The install sheet of a plugin declaring `missions:spawn`: what it spends and
 * the shared quota, a box (unticked) only when nobody decided yet, a line
 * otherwise, and the box's answer sent with the install — unticked again for
 * every new preview. The installed plugin's sheet gets one row of its Rights,
 * with the quota and one action, through the same route as every other right.
 */
type Preview = import('@/lib/plugin-install').PluginPreview;
type SpawnApproval = import('@/lib/plugin-spawn').SpawnApproval;

async function withDom(run: (env: {
  React: typeof import('react');
  root: import('react-dom/client').Root;
}) => Promise<void>): Promise<void> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/plugins' });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const install = (key: string, value: unknown) => {
    if (!saved.has(key)) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLAnchorElement', 'Element', 'Node', 'NodeFilter', 'MutationObserver', 'CustomEvent', 'Event', 'FocusEvent', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle', 'DocumentFragment']) {
    install(key, Reflect.get(dom.window, key));
  }
  install('self', dom.window);
  install('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  install('AsyncLocalStorage', AsyncLocalStorage);
  install('IS_REACT_ACT_ENVIRONMENT', true);
  const React = await import('react');
  install('React', React);
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root')!);
  try {
    await run({ React, root });
  } finally {
    await React.act(async () => root.unmount());
    await new Promise((done) => setTimeout(done, 50));
    dom.window.close();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

const QUOTA = { max: 5, windowMs: 3_600_000 };

function preview(spawn: SpawnApproval | null, token = 'a'.repeat(48)): Preview {
  return {
    token, origin: 'path', format: 'folder', pkg: '@acme/bot', version: '1.0.0', id: 'acme-bot',
    label: 'Acme bot', description: null, author: 'Acme', kind: ['behavior'], permissions: ['missions:spawn'],
    slots: [], route: null, declares: {}, modifies: [], contains: [], settings: [], webhooks: [], licenseRequired: false,
    provider: null, icon: null, cover: null, signature: { state: 'signed', keyId: 'k' }, manifestError: null, installed: null,
    installable: true, blocked: null, vault: null, spawn,
  };
}

const sheet = () => document.querySelector('[role="dialog"]')!;
const block = () => sheet().querySelector('[data-testid="spawn-consent"]');
const spawnBox = () => block()?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null;
const button = (scope: Element, label: string) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === label)!;

test('nobody decided yet: an unticked box, what it spends, and its answer sent with the install', async () => {
  await withDom(async ({ React, root }) => {
    const { PluginInstallDialog } = await import('./plugin-install-dialog');
    const sent: Array<boolean | undefined> = [];
    const render = (p: Preview) => root.render(React.createElement(PluginInstallDialog, {
      preview: p, open: true, busy: false, onOpenChange: () => {},
      onInstall: (_p, _exec, _vault, _execChildren, _vaultChildren, approveSpawn) => { sent.push(approveSpawn); },
    }));
    await React.act(async () => render(preview({ state: 'none', ...QUOTA })));
    assert.ok(block(), 'the block is there');
    assert.match(block()!.textContent ?? '', /AI subscriptions/);
    assert.match(block()!.textContent ?? '', /At most 5 missions per 60 min/);
    assert.equal(spawnBox()?.checked, false, 'unticked by default');
    assert.match(block()!.textContent ?? '', /its first mission is refused/);

    await React.act(async () => button(sheet(), 'Install').click());
    assert.equal(sent[0], false);
    await React.act(async () => spawnBox()!.click());
    await React.act(async () => button(sheet(), 'Install').click());
    assert.equal(sent[1], true);

    // A new preview starts unticked again.
    await React.act(async () => render(preview({ state: 'none', ...QUOTA }, 'b'.repeat(48))));
    assert.equal(spawnBox()?.checked, false);
  });
});

test('allowed by its signature, already allowed or refused: a line, no box, nothing sent', async () => {
  await withDom(async ({ React, root }) => {
    const { PluginInstallDialog } = await import('./plugin-install-dialog');
    const sent: Array<boolean | undefined> = [];
    const cases: Array<[SpawnApproval['state'], RegExp]> = [
      ['signed', /Allowed by its publisher’s signature/],
      ['approved', /Allowed to start missions/],
      ['denied', /pluginPolicy\.spawn\.denied/],
    ];
    for (const [state, line] of cases) {
      await React.act(async () => root.render(React.createElement(PluginInstallDialog, {
        preview: preview({ state, ...QUOTA }, state.padEnd(48, 'c')), open: true, busy: false, onOpenChange: () => {},
        onInstall: (_p, _exec, _vault, _execChildren, _vaultChildren, approveSpawn) => { sent.push(approveSpawn); },
      })));
      assert.equal(spawnBox(), null, `${state}: no box`);
      assert.match(block()!.textContent ?? '', line);
      await React.act(async () => button(sheet(), 'Install').click());
    }
    assert.deepEqual(sent, [false, false, false]);
  });
});

test('a plugin that does not declare it has no block', async () => {
  await withDom(async ({ React, root }) => {
    const { PluginInstallDialog } = await import('./plugin-install-dialog');
    await React.act(async () => root.render(React.createElement(PluginInstallDialog, {
      preview: { ...preview(null), permissions: [] }, open: true, busy: false, onOpenChange: () => {}, onInstall: () => {},
    })));
    assert.equal(block(), null);
  });
});

test('installed plugin: its Rights row says what it spends; Allow and Withdraw go through the one policy route', async () => {
  await withDom(async ({ React, root }) => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    });
    const RIGHTS = '/api/ui/plugins/-/rights/acme-bot';
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    let right: Record<string, unknown> = { scope: { kind: 'missions:spawn' }, state: 'not-granted', withdraw: false, ...QUOTA };
    const savedFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, url, body });
      if (url === '/api/ui/auth/me') return Response.json({ user: { id: 'viewer', is_superadmin: true } });
      if (url === RIGHTS) return Response.json({ rights: [right] });
      if (url === '/api/ui/plugins/-/policy/acme-bot') {
        right = { ...right, state: 'approved', withdraw: true };
        return Response.json({ status: 'approved' });
      }
      if (url === `${RIGHTS}/withdraw`) {
        right = { ...right, state: 'not-granted', withdraw: false };
        return Response.json({ rights: [right] });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;
    try {
      const { PluginRightsSection } = await import('./plugin-permissions/rights-section');
      const plugin = { id: 'acme-bot', label: 'Acme bot', signed: false, builtin: false, source: 'third-party' as const };
      await React.act(async () => root.render(React.createElement(PluginRightsSection, { plugin })));
      const section = () => document.querySelector<HTMLElement>('section[aria-label="Rights"]')!;
      assert.match(section().querySelector('[data-spawn-quota]')?.textContent ?? '', /AI subscriptions.*At most 5 missions per 60 min/);

      await React.act(async () => button(section(), 'Allow').click());
      const review = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).find((d) => d.textContent?.includes('Allow plugin access'))!;
      assert.ok(review, 'a review dialog, not a silent grant');
      await React.act(async () => button(review, 'Allow').click());
      assert.deepEqual(calls.find((c) => c.method === 'POST'), {
        method: 'POST', url: '/api/ui/plugins/-/policy/acme-bot', body: { kind: 'missions:spawn' },
      });
      assert.match(section().textContent ?? '', /Granted/);

      await React.act(async () => button(section(), 'Withdraw').click());
      assert.deepEqual(calls.filter((c) => c.method === 'POST').at(-1), {
        method: 'POST', url: `${RIGHTS}/withdraw`, body: { kind: 'missions:spawn' },
      });
      assert.equal(calls.some((c) => c.url.includes('plugin-spawn')), false, 'no second route');
    } finally {
      globalThis.fetch = savedFetch;
    }
  });
});
