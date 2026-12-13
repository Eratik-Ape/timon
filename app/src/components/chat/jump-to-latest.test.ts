/**
 * The chat's jump-to-latest button: hidden while the reader follows the end of
 * the thread, shown once they scroll up past `followSlack`, labelled "New
 * messages" when new replies arrive below (but not when older history is
 * prepended above), and scrolls smoothly back to the end on click.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { offersJumpToLatest } from './jump-to-latest';

function install(key: string, value: unknown) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

test('offersJumpToLatest follows the followSlack threshold', () => {
  assert.equal(offersJumpToLatest({ scrollHeight: 500, scrollTop: 0, clientHeight: 500 }, 160), false);
  assert.equal(offersJumpToLatest({ scrollHeight: 2000, scrollTop: 1040, clientHeight: 800 }, 160), false);
  assert.equal(offersJumpToLatest({ scrollHeight: 2000, scrollTop: 1039, clientHeight: 800 }, 160), true);
  assert.equal(offersJumpToLatest({ scrollHeight: 2000, scrollTop: 0, clientHeight: 800 }, 160), true);
});

test('JumpToLatest reveals on scroll up, flags new messages below, ignores prepended history, and jumps back', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  for (const key of [
    'window', 'self', 'document', 'navigator', 'HTMLElement', 'HTMLButtonElement', 'Element', 'Node',
    'DocumentFragment', 'Event', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame',
  ] as const) install(key, key === 'self' ? dom.window : (dom.window as unknown as Record<string, unknown>)[key]);

  const resizeListeners: Array<() => void> = [];
  install('ResizeObserver', class {
    private cb: () => void;
    constructor(cb: () => void) { this.cb = cb; }
    observe() { if (!resizeListeners.includes(this.cb)) resizeListeners.push(this.cb); }
    unobserve() {}
    disconnect() {}
  });
  install('IS_REACT_ACT_ENVIRONMENT', true);

  let reducedMotion = false;
  dom.window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  })) as typeof dom.window.matchMedia;

  const React = await import('react');
  install('React', React);
  const { createRoot } = await import('react-dom/client');
  const { JumpToLatest } = await import('./jump-to-latest');

  let scrollHeight = 2000;
  let clientHeight = 800;
  let scrollTop = 1200; // at the bottom
  const scrollCalls: Array<{ top?: number; behavior?: ScrollBehavior }> = [];

  const scroller = document.createElement('div');
  const inner = document.createElement('div');
  scroller.appendChild(inner);
  Object.defineProperties(scroller, {
    scrollHeight: { get: () => scrollHeight, configurable: true },
    clientHeight: { get: () => clientHeight, configurable: true },
    scrollTop: {
      get: () => scrollTop,
      set: (v: number) => { scrollTop = v; },
      configurable: true,
    },
  });
  scroller.scrollTo = ((opts: ScrollToOptions) => {
    scrollCalls.push({ top: opts.top, behavior: opts.behavior });
    if (typeof opts.top === 'number') scrollTop = opts.top;
    scroller.dispatchEvent(new dom.window.Event('scroll'));
  }) as typeof scroller.scrollTo;

  const host = document.createElement('div');
  document.body.appendChild(scroller);
  document.body.appendChild(host);
  const root = createRoot(host);

  let jumped = 0;
  const scrollRef = { current: scroller };
  await React.act(async () => {
    root.render(React.createElement(JumpToLatest, {
      scrollRef,
      followSlack: 160,
      onJump: () => { jumped += 1; },
    }));
  });

  const button = () => host.querySelector<HTMLButtonElement>('button')!;
  assert.equal(button().getAttribute('aria-hidden'), 'true', 'hidden at the bottom');
  assert.equal(button().getAttribute('data-jump-to-latest'), null);

  // Scroll up past the slack: arrow button appears without "New messages".
  await React.act(async () => {
    scrollTop = 500;
    scroller.dispatchEvent(new dom.window.Event('scroll'));
  });
  assert.equal(button().getAttribute('aria-hidden'), 'false');
  assert.equal(button().getAttribute('data-jump-to-latest'), '');

  // Prepending older history grows scrollHeight and scrollTop equally: not "New messages".
  await React.act(async () => {
    scrollHeight = 2600;
    scrollTop = 1100;
    for (const cb of resizeListeners) cb();
  });
  assert.equal(button().getAttribute('data-jump-to-latest'), '', 'older history above is not a new message');

  // New reply arrives at the bottom: scrollHeight grows while scrollTop stays put.
  await React.act(async () => {
    scrollHeight = 2900;
    for (const cb of resizeListeners) cb();
  });
  assert.equal(button().getAttribute('data-jump-to-latest'), 'fresh');

  // Clicking jumps smoothly to the end, calls onJump, and hides the button again.
  await React.act(async () => {
    button().click();
  });
  assert.equal(jumped, 1);
  assert.deepEqual(scrollCalls[0], { top: 2900, behavior: 'smooth' });
  assert.equal(button().getAttribute('aria-hidden'), 'true');
  assert.equal(button().getAttribute('data-jump-to-latest'), null);

  // Reduced motion uses an instant jump instead of smooth scrolling.
  reducedMotion = true;
  await React.act(async () => {
    scrollTop = 400;
    scroller.dispatchEvent(new dom.window.Event('scroll'));
  });
  await React.act(async () => {
    button().click();
  });
  assert.deepEqual(scrollCalls[1], { top: 2900, behavior: 'auto' });

  await React.act(async () => { root.unmount(); });
  dom.window.close();
});
