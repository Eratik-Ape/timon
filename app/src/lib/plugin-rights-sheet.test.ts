import assert from 'node:assert/strict';
import test from 'node:test';
import type { PluginCardData } from '@/components/plugin-card';
import type { PluginRight } from './plugin-permission-requests';

const plugin: PluginCardData = {
  id: 'example-permission-request', pkg: 'example-permission-request', label: 'Permission request example',
  description: 'Requests permission to start missions and read an HTTP status service.',
  author: 'Timon', signed: false, coverUrl: null, screenshots: [], version: '1.0.0', kinds: ['behavior'],
  slots: [], route: null, declares: {}, modifies: [], contains: [], settings: [], source: 'third-party',
  tier: null, enabled: true, blockedReason: null,
};
const RIGHTS = '/api/ui/plugins/-/rights/example-permission-request';
const POLICY = '/api/ui/plugins/-/policy/example-permission-request';
const spawn = { kind: 'missions:spawn' } as const;
const host = { kind: 'http:outbound', host: 'status.example.com' } as const;
const wildcard = { kind: 'http:outbound', host: '*.reports.example.com' } as const;
const reviewId = '39a3c2a8-a550-43cb-bede-3de654aeaaf7';

test('the installed plugin sheet keeps decided rights visible and supports withdrawal and fresh approval', async (context) => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const React = await import('react');
  const browser = dom.window as unknown as Record<string, unknown>;
  browser.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const install = (name: string, value: unknown) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
    context.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  };
  install('window', dom.window);
  install('self', dom.window);
  install('React', React);
  install('IS_REACT_ACT_ENVIRONMENT', true);
  for (const name of ['document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Node', 'NodeFilter', 'MutationObserver', 'CustomEvent', 'Event', 'getComputedStyle']) {
    install(name, browser[name]);
  }
  const rights: PluginRight[] = [
    { scope: spawn, state: 'pending', requestId: reviewId },
    { scope: host, state: 'approved', withdraw: true },
    { scope: wildcard, state: 'refused' },
  ];
  install('fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/ui/auth/me') return Response.json({ user: { id: 'viewer', is_superadmin: true } });
    if (url === RIGHTS) return Response.json({ rights });
    if (url === `${RIGHTS}/withdraw`) {
      assert.equal(init?.method, 'POST');
      assert.deepEqual(JSON.parse(String(init?.body)), host);
      rights[1] = { scope: host, state: 'not-granted' };
      return Response.json({ rights });
    }
    if (url === POLICY) {
      assert.equal(init?.method, 'POST');
      assert.deepEqual(JSON.parse(String(init?.body)), wildcard);
      rights[2] = { scope: wildcard, state: 'approved', withdraw: true };
      return Response.json({ status: 'approved' });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const { createRoot } = await import('react-dom/client');
  const { PluginDetailDialog } = await import('@/components/plugin-detail-dialog');
  const root = createRoot(document.getElementById('root')!);
  try {
    await React.act(async () => root.render(React.createElement(PluginDetailDialog, {
      plugin, open: true, onOpenChange() {}, onToggle() {},
    })));
    const section = document.querySelector<HTMLElement>('section[aria-label="Rights"]')!;
    assert.ok(section);
    const buttons = () => Array.from(section.querySelectorAll('button'));
    assert.deepEqual(buttons().map((button) => button.textContent), ['Allow', 'Withdraw', 'Allow']);
    assert.match(section.textContent!, /Awaiting approval.*Granted.*Refused/);

    await React.act(async () => buttons()[1]!.click());
    assert.match(section.textContent!, /status\.example\.comNot granted/);
    await React.act(async () => buttons()[2]!.click());
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
    const review = dialogs.find((dialog) => dialog.textContent?.includes('Allow plugin access'))!;
    assert.ok(review);
    assert.match(review.textContent!, /\*\.reports\.example\.com/);
    assert.doesNotMatch(review.textContent!, /Refuse/);
    const approve = Array.from(review.querySelectorAll('button')).find((button) => button.textContent === 'Allow')!;
    await React.act(async () => approve.click());
    assert.match(section.textContent!, /\*\.reports\.example\.comGranted/);
  } finally {
    await React.act(async () => {
      root.unmount();
      // Radix restores focus on the next timer after a dialog closes.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    dom.window.close();
  }
});
