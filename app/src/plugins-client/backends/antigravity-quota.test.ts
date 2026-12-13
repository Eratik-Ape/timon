import assert from 'node:assert/strict';
import test from 'node:test';
import { waitUntil } from '@/lib/test-wait';
import type { ProviderOverview } from '@/lib/provider-overview';

/**
 * The quota gauge switch of the Antigravity provider page, mounted on the real page with the common
 * sections and the client half of the ACP provider: one row on the Antigravity page, none on Hermes'
 * (the same plugin brings both), and the switch writes the plugin's declared `quotaGauge` setting.
 * The daemon's side (no `agy` started while it is off) is covered by `antigravity-usage.test.ts`.
 */
function overview(id: string, name: string, backend: string): ProviderOverview {
  return {
    id, name, brand: null, icon: null, origin: 'built-in', pluginId: 'provider-acp', plugin: null, catalogAgent: null, enabled: true, isDefault: false,
    backends: [{ id: backend, label: name, active: true, disabled: false, reason: null, modelCount: 1, defaultModel: null, isDefault: false, remote: false }],
    modelCount: 1, agentCount: 0,
    connection: { signedIn: null, signInCommand: null, signInThen: null, acceptsAccounts: false, accounts: [] },
    secret: { required: false, present: false, names: [] }, programs: [], status: 'available', updateAvailable: false,
  };
}

test('the gauge reads the declared setting, on by default', async () => {
  const { quotaGaugeOn } = await import('./antigravity-quota');
  assert.equal(quotaGaugeOn([{ key: 'quotaGauge', default: true }]), true);
  assert.equal(quotaGaugeOn([{ key: 'quotaGauge', value: false, default: true }]), false);
  assert.equal(quotaGaugeOn([{ key: 'quotaGauge', value: true, default: true }]), true);
  assert.equal(quotaGaugeOn([]), null, 'an older plugin without the setting: no row');
  assert.equal(quotaGaugeOn(undefined), null);
});

test('the keychain reads the declared setting, off by default', async () => {
  const { systemKeychainOn } = await import('./antigravity-quota');
  assert.equal(systemKeychainOn([{ key: 'systemKeychain', default: false }]), false);
  assert.equal(systemKeychainOn([{ key: 'systemKeychain', value: true, default: false }]), true);
  assert.equal(systemKeychainOn([{ key: 'systemKeychain', value: 'yes', default: false }]), false, 'only an explicit true turns it on');
  assert.equal(systemKeychainOn([{ key: 'quotaGauge', default: true }]), null, 'an older plugin without the setting: no row');
  assert.equal(systemKeychainOn(undefined), null);
});

test('the page of the backend that reports a quota shows the gauge switch, marked experimental; Hermes\' page does not', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const install = (key: string, value: unknown) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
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

  const sent: { method: string; url: string; body: Record<string, unknown> }[] = [];
  install('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (method !== 'GET') {
      sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} });
      return Response.json({ ok: true, configured: true });
    }
    if (url === '/api/ui/providers/overview') {
      return Response.json({
        providers: [overview('provider-acp.antigravity', 'Antigravity (Google)', 'antigravity'), overview('provider-acp.hermes', 'Hermes', 'hermes')],
        defaultBackend: 'antigravity',
      });
    }
    if (url === '/api/ui/plugins/provider-acp/settings') {
      return Response.json({ id: 'provider-acp', settings: [
        { key: 'quotaGauge', type: 'boolean', label: 'Quota gauge', default: true, value: true, configured: false },
        { key: 'systemKeychain', type: 'boolean', label: 'System keychain', default: false, configured: false },
        { key: 'skipPermissions', type: 'boolean', label: 'Skip permissions', default: false, configured: false },
      ] });
    }
    if (url === '/api/ui/backends/manage') return Response.json({ backends: [], protocols: [] });
    // The catalogue: only the Antigravity backend reports an account quota.
    if (url === '/api/ui/backends/catalog') {
      return Response.json({ backends: [{ id: 'antigravity', label: 'Antigravity', accountUsage: true }, { id: 'hermes', label: 'Hermes' }], defaultBackend: 'antigravity' });
    }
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
  const { providerAcpClient } = await import('@/plugins-client/provider-acp');
  for (const plugin of [coreBackendsClient, providerAcpClient]) {
    plugin.apply({
      id: plugin.module,
      realtime: { subscribe: () => () => {} } as never,
      caps: null,
      zoneVisible: () => true,
      options: {},
      register: (options, Component) => (options.slot === 'settings.provider.section'
        ? slots.register({ ...options, pluginId: plugin.module }, Component)
        : () => {}),
      onDispose: () => {},
    });
  }
  const { ProviderPage } = await import('@/components/provider-page/provider-page');

  const root = createRoot(document.getElementById('root')!);
  const show = (requested: string) => React.act(async () => {
    root.render(React.createElement(ProviderPage, { requested, onBack: () => {} }));
  });
  const until = (condition: () => boolean, what: string) => waitUntil(React.act, condition, what);
  const row = () => document.querySelector('[data-antigravity-quota]');
  const keychain = () => document.querySelector('[data-antigravity-keychain]');

  try {
    await show('provider-acp.antigravity');
    await until(() => row() !== null, 'the quota gauge row');
    assert.equal(row()!.getAttribute('data-antigravity-quota'), 'on', 'on by default');
    assert.match(row()!.textContent ?? '', /Quota gauge/);
    assert.match(row()!.textContent ?? '', /Experimental/);
    assert.match(row()!.textContent ?? '', /internal interface of agy/);

    const toggle = row()!.querySelector('button[role="switch"]') as HTMLButtonElement;
    assert.ok(toggle, 'its action is a switch');
    await React.act(async () => { toggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
    await until(() => sent.length === 1, 'the switch to save the setting');
    assert.deepEqual(sent[0], { method: 'PUT', url: '/api/ui/plugins/provider-acp/settings', body: { key: 'quotaGauge', value: false } });
    await until(() => row()?.getAttribute('data-antigravity-quota') === 'off', 'the row to read off');
    assert.match(row()!.textContent ?? '', /starts no agy/);

    // The keychain: off by default, its status says what turning it on gives the missions.
    assert.equal(keychain()!.getAttribute('data-antigravity-keychain'), 'off');
    assert.match(keychain()!.textContent ?? '', /Let Antigravity use the system keychain/);
    assert.match(keychain()!.textContent ?? '', /can read the system keychain, and the other secrets in it/);
    const keychainSwitch = keychain()!.querySelector('button[role="switch"]') as HTMLButtonElement;
    assert.equal(keychainSwitch.getAttribute('aria-label'), 'Let Antigravity use the system keychain');
    await React.act(async () => { keychainSwitch.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
    await until(() => sent.length === 2, 'the keychain switch to save its setting');
    assert.deepEqual(sent[1], { method: 'PUT', url: '/api/ui/plugins/provider-acp/settings', body: { key: 'systemKeychain', value: true } });
    await until(() => keychain()?.getAttribute('data-antigravity-keychain') === 'on', 'the keychain row to read on');
    assert.match(keychain()!.textContent ?? '', /^.*On: Antigravity missions/);

    // Bypass approvals: off by default, its status warns of the risk, on at the person's switch.
    const skip = () => document.querySelector('[data-antigravity-skip]');
    assert.equal(skip()!.getAttribute('data-antigravity-skip'), 'off');
    assert.match(skip()!.textContent ?? '', /at your own risk/);
    const skipSwitch = skip()!.querySelector('button[role="switch"]') as HTMLButtonElement;
    await React.act(async () => { skipSwitch.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
    await until(() => sent.length === 3, 'the approvals switch to save its setting');
    assert.deepEqual(sent[2], { method: 'PUT', url: '/api/ui/plugins/provider-acp/settings', body: { key: 'skipPermissions', value: true } });
    await until(() => skip()?.getAttribute('data-antigravity-skip') === 'on', 'the approvals row to read on');

    await show('provider-acp.hermes');
    await until(() => document.querySelector('[data-provider-section="models"]') !== null, 'the Hermes page');
    assert.equal(row(), null, 'the same plugin brings Hermes: its page has no gauge switch');
    assert.equal(keychain(), null, 'nor the keychain switch');
  } finally {
    await React.act(async () => { root.unmount(); });
    await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    slots.resetSlotsForTests();
    setLocale(previousLocale);
    dom.window.close();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
});
