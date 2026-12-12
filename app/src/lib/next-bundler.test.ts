/**
 * Next 16 chooses the custom server's runtime separately from the build.
 * Development uses Turbopack, while the production runtime must match the
 * webpack artifacts from the build script.
 *
 * These tests read the behaviour of the Next that `node_modules` resolves. A
 * worktree whose `node_modules` still holds Next 15 (no `webpack` option, no
 * Turbopack default) would fail them for the wrong reason, so the first test
 * names the version it found.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import next from 'next';

function majorMinor(version: string): string {
  return version.replace(/^[~^]/, '').split('.').slice(0, 2).join('.');
}

test('node_modules resolves the Next that package.json pins', () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
  const pinned = pkg.dependencies.next ?? '';
  const installed = (JSON.parse(readFileSync(join(process.cwd(), 'node_modules', 'next', 'package.json'), 'utf8')) as { version: string }).version;
  assert.equal(
    majorMinor(installed),
    majorMinor(pinned),
    `node_modules holds next ${installed} but package.json pins ${pinned}: install the app's dependencies before reading the tests below`,
  );
});

function turbopackAfter(dev: boolean, options: { webpack?: boolean; turbopack?: boolean }): string | undefined {
  const before = process.env.TURBOPACK;
  delete process.env.TURBOPACK;
  try {
    next({ dev, dir: process.cwd(), ...options });
    return process.env.TURBOPACK;
  } finally {
    if (before === undefined) delete process.env.TURBOPACK;
    else process.env.TURBOPACK = before;
  }
}

test('the custom development server defaults to Turbopack', () => {
  assert.ok(turbopackAfter(true, {}));
});

// `turbopack: false` reads like an opt-out but is not one: `createServer` only
// tests the flag for truthiness, then falls back to `TURBOPACK=auto` unless
// `webpack` is set (`next/dist/server/next.js`, `createServer`).
test('turbopack: false is not an opt-out, Turbopack stays selected', () => {
  assert.ok(turbopackAfter(false, { turbopack: false }));
});

test('a custom server created with webpack: true stays on webpack', () => {
  assert.equal(turbopackAfter(false, { webpack: true }), undefined);
});

test('server.ts asks for webpack only when serving a production build', () => {
  const server = readFileSync(join(process.cwd(), 'src', 'server.ts'), 'utf8');
  assert.match(server, /next\(\{[^}]*webpack: !dev\b/);
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.match(pkg.scripts.build ?? '', /^next build --webpack\b/);
});
