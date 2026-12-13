import test from 'node:test';
import assert from 'node:assert/strict';

import { PENDING_BROWSER_URL_TTL_MS, requestBrowserNavigate, takePendingBrowserUrl } from './browser-panel-bus';

// requestBrowserNavigate announces the link on `window`, absent under node.
(globalThis as { window?: unknown }).window ??= new EventTarget();

test('a link waits for the panel and is taken once', () => {
  requestBrowserNavigate('https://example.com/', 1_000);
  assert.equal(takePendingBrowserUrl(2_000), 'https://example.com/');
  assert.equal(takePendingBrowserUrl(2_000), null);
});

test('a link no panel took in time is dropped', () => {
  requestBrowserNavigate('https://example.com/old', 1_000);
  assert.equal(takePendingBrowserUrl(1_000 + PENDING_BROWSER_URL_TTL_MS + 1), null);
  assert.equal(takePendingBrowserUrl(1_000), null);
});
