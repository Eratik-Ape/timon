import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { Script } from 'node:vm';
import { smokeArgs, smokeElectron, smokeEnv } from './electron-binary.fixture.js';
import { writeEngine } from './native-browser-smoke.fixture.js';

const fixture = String.raw`
const { app, dialog, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const { readFileSync, writeSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const home = process.env.TIMON_HOME;
const fail = (...errors) => {
  writeSync(2, errors.map(error => error?.stack ?? String(error)).join('\n') + '\n');
  app.exit(1);
};
dialog.showErrorBox = fail;
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
app.setPath('userData', join(home, 'shell'));
app.on('window-all-closed', () => {});

(async () => {
  await app.whenReady();
  app.dock?.hide();
  const { NativeBrowserEngine } = await import('./native-browser.js');
  const engine = new NativeBrowserEngine(home, { headless: true });
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/writer') response.setHeader('Set-Cookie', 'timon_lane_fixture=yes; Path=/; HttpOnly');
    const signedIn = request.headers.cookie?.includes('timon_lane_fixture=yes') ? 'yes' : 'no';
    const color = request.url === '/writer' ? '#d02020' : '#20d020';
    response.end('<!doctype html><title>Lane fixture</title><body style="background:' + color + '" data-signed-in="' + signedIn + '"></body>');
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port;
    const command = (action, laneId, params = {}) => engine.command({ profileId: 'p', action, laneId, ...params });
    const loaded = async (laneId, path) => {
      for (let i = 0; i < 80; i++) {
        const reply = await command('evaluate', laneId, { expression: '[location.pathname, document.body?.dataset.signedIn]' });
        if (reply.result?.[0] === path && reply.result[1]) return reply.result[1];
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error('Lane never loaded ' + path);
    };
    const main = await command('start');
    await command('navigate', undefined, { url: url + '/main' });
    assert.equal(await loaded(undefined, '/main'), 'no');
    const [writer, reader] = await Promise.all(['writer', 'reader'].map(lane => command('laneOpen', lane)));
    assert.notEqual(writer.activeTabId, reader.activeTabId);
    await command('navigate', 'writer', { url: url + '/writer' });
    await loaded('writer', '/writer');
    assert.match((await command('navigate', 'reader', { url: url + '/reader' })).warning, /share site data/);
    assert.equal(await loaded('reader', '/reader'), 'yes', 'the reader sent the HttpOnly cookie set in the writer');
    for (const lane of ['writer', 'reader']) {
      const capture = await command('screenshot', lane);
      assert.equal(capture.mimeType, 'image/jpeg');
      const image = nativeImage.createFromBuffer(Buffer.from(capture.data, 'base64'));
      const { width, height } = image.getSize();
      const pixelOffset = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
      const [, green, red] = image.toBitmap().subarray(pixelOffset, pixelOffset + 4);
      assert.ok(lane === 'writer' ? red > 170 && green < 70 : green > 170 && red < 70, 'capture shows ' + lane);
    }
    assert.equal((await command('laneClose', 'writer')).running, false);
    assert.equal((await command('status', 'reader')).activeTabId, reader.activeTabId);
    assert.equal((await command('status')).activeTabId, main.activeTabId);
    const tabs = JSON.parse(readFileSync(join(home, 'browser-profiles', 'p', 'electron', 'timon-tabs.json'), 'utf8'));
    assert.deepEqual(tabs.urls, [url + '/main']);
    console.log('NATIVE_BROWSER_LANES_SMOKE_OK');
  } finally {
    await engine.close();
    server.close();
  }
  app.exit(0);
})().catch(fail);
`;

test('real headless Electron shares cookies between independent lanes and saves only main', {
  skip: process.env.TIMON_ELECTRON_SMOKE !== '1' || process.platform !== 'linux', timeout: 35_000,
}, async () => {
  const electron = smokeElectron();
  const root = await mkdtemp(join(tmpdir(), 'timon-native-browser-lanes-smoke-'));
  try {
    await writeEngine(root);
    const script = join(root, 'lanes.cjs');
    new Script(fixture, { filename: 'lanes.cjs' });
    await writeFile(script, fixture);
    const env = smokeEnv({ ...process.env, TIMON_HOME: root }, true);
    delete env.ELECTRON_RUN_AS_NODE;
    const { stdout } = await promisify(execFile)(electron, smokeArgs(script, true), { env, timeout: 25_000, killSignal: 'SIGKILL' })
      .catch((error) => { throw new Error(`Electron lane smoke failed (${error.code ?? error.signal}): ${error.stdout}\n${error.stderr}`); });
    assert.match(stdout, /NATIVE_BROWSER_LANES_SMOKE_OK/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
