/**
 * The compact catalogue of Timon's MCP servers (`bin/mcp-compact.mjs`), served when the daemon starts them with
 * `TIMON_MCP_COMPACT=1` (`ProviderMcpOptions.compactCatalog`, Antigravity's row). agy 1.5.25 declares about 57 KB
 * of serialised tools to its model, for all servers together, and nothing past it can be called: the four
 * servers' compact catalogues must fit under BUDGET_BYTES together, measured as agy measures them (name,
 * description, inputSchema). Every tool of the normal catalogue stays in the compact one, under its name and with
 * its parameters; clients that do not ask keep the normal catalogue untouched.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const BUDGET_BYTES = 50 * 1024;
const BIN = fileURLToPath(new URL('../bin/', import.meta.url));
const SERVERS = { timon: 'timon-mcp.mjs', timon_ask: 'permission-mcp.mjs', 'timon-browser': 'browser-mcp.mjs', chrome: 'chrome-mcp.mjs' } as const;
type ServerName = keyof typeof SERVERS;
type Schema = { type?: unknown; properties?: Record<string, Schema>; required?: string[]; items?: Schema; anyOf?: Schema[]; oneOf?: Schema[] };
type Tool = { name: string; title?: string; description: string; inputSchema: Schema };
type Rpc = { id?: number; result?: { tools?: Tool[]; content?: Array<{ text: string }>; isError?: boolean } };

const HOME = mkdtempSync(join(tmpdir(), 'timon-mcp-compact-'));
process.on('exit', () => rmSync(HOME, { recursive: true, force: true }));

/** Sends `requests` to one server script, returns its answers by id. Nothing reaches a daemon. */
function talk(script: string, compact: boolean, requests: Array<{ id: number; method: string; params?: unknown }>): Promise<Map<number, Rpc>> {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', TIMON_HOME: HOME, TIMON_ORCH_URL: 'http://127.0.0.1:9', TIMON_ASK_FORMS_ONLY: '1' };
  if (compact) env.TIMON_MCP_COMPACT = '1';
  const child = spawn(process.execPath, [join(BIN, script)], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  return new Promise((resolve, reject) => {
    const answers = new Map<number, Rpc>();
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${script}: no answer`)); }, 15_000);
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const message = JSON.parse(line) as Rpc;
      if (typeof message.id === 'number') answers.set(message.id, message);
      if (answers.size === requests.length) { clearTimeout(timer); child.kill(); resolve(answers); }
    });
    for (const request of requests) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...request })}\n`);
  });
}

async function list(server: ServerName, compact: boolean): Promise<Tool[]> {
  const answers = await talk(SERVERS[server], compact, [{ id: 1, method: 'tools/list' }]);
  return answers.get(1)?.result?.tools ?? assert.fail(`${server}: no tools/list result`);
}

/** The bytes agy counts for one tool. */
const weight = (tool: Tool) => Buffer.byteLength(JSON.stringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }));

const catalogues = Object.fromEntries(await Promise.all((Object.keys(SERVERS) as ServerName[]).map(async (server) =>
  [server, { full: await list(server, false), compact: await list(server, true) }] as const))) as Record<ServerName, { full: Tool[]; compact: Tool[] }>;

test(`the four servers' compact catalogues fit agy's budget together (${BUDGET_BYTES} bytes)`, () => {
  const rows = (Object.keys(SERVERS) as ServerName[]).flatMap((server) => catalogues[server].compact.map((tool) => ({ server, tool, bytes: weight(tool) })));
  const total = rows.reduce((sum, row) => sum + row.bytes, 0);
  const heaviest = [...rows].sort((a, b) => b.bytes - a.bytes).slice(0, 12)
    .map((row) => `  ${row.bytes} B  ${row.server}.${row.tool.name} (description ${Buffer.byteLength(row.tool.description)} B)`).join('\n');
  assert.ok(total <= BUDGET_BYTES, `The compact MCP catalogue weighs ${total} bytes, over the budget of ${BUDGET_BYTES}: past it, `
    + 'Antigravity cannot call the tools at all. Shorten the short descriptions (TIMON_COMPACT in bin/mcp-compact.mjs, '
    + 'COMPACT in permission-mcp.mjs, browser-mcp.mjs, chrome-mcp.mjs) or the parameters of the heaviest tools:\n' + heaviest);
});

test('every tool of the normal catalogue is in the compact one, under its name, with its parameters and required fields', () => {
  for (const server of Object.keys(SERVERS) as ServerName[]) {
    const compact = new Map(catalogues[server].compact.map((tool) => [tool.name, tool]));
    for (const tool of catalogues[server].full) {
      const short = compact.get(tool.name);
      assert.ok(short, `${server}.${tool.name} is missing from the compact catalogue`);
      assert.ok(short.description.length > 0, `${server}.${tool.name} has no short description`);
      assert.ok(short.description.length < tool.description.length || tool.description.length < 80, `${server}.${tool.name}: the short description is not shorter`);
      assert.deepEqual(Object.keys(short.inputSchema.properties ?? {}), Object.keys(tool.inputSchema.properties ?? {}), `${server}.${tool.name}: parameters`);
      assert.deepEqual(short.inputSchema.required ?? [], tool.inputSchema.required ?? [], `${server}.${tool.name}: required fields`);
    }
    const extra = catalogues[server].compact.map((tool) => tool.name).filter((name) => !catalogues[server].full.some((tool) => tool.name === name));
    assert.deepEqual(extra, server === 'timon' ? ['tool_help'] : [], `${server}: only the timon server adds a tool, tool_help`);
  }
});

test('every timon tool has its own line in TIMON_COMPACT, and the table names no tool that is gone', async () => {
  const { TIMON_COMPACT } = await import('../bin/mcp-compact.mjs') as { TIMON_COMPACT: Record<string, unknown> };
  const names = catalogues.timon.full.map((tool) => tool.name);
  assert.deepEqual(names.filter((name) => !Object.hasOwn(TIMON_COMPACT, name)), [], 'add a short description to TIMON_COMPACT in bin/mcp-compact.mjs');
  assert.deepEqual(Object.keys(TIMON_COMPACT).filter((name) => !names.includes(name)), [], 'remove the line of a tool that left the catalogue');
});

test('without the variable, the timon server lists its catalogue exactly as before', async () => {
  const { TOOLS } = await import('../bin/timon-mcp-catalog.mjs') as { TOOLS: Tool[] };
  assert.deepEqual(catalogues.timon.full, JSON.parse(JSON.stringify(TOOLS)));
  assert.ok(catalogues.timon.full.every((tool) => tool.name !== 'tool_help'), 'tool_help is a tool of the compact catalogue only');
});

test('the compact schema keeps types, enums and nesting, and drops what the daemon checks anyway', () => {
  const look = catalogues.timon.compact.find((tool) => tool.name === 'agent_set_look')?.inputSchema.properties?.look;
  assert.deepEqual(look?.properties?.shape, { type: 'string' }, 'a union of string branches becomes a string');
  const list = catalogues.timon.compact.find((tool) => tool.name === 'kanban_list')?.inputSchema;
  assert.deepEqual(list?.properties?.status, { type: 'string', enum: ['PENDING', 'IN_PROGRESS', 'DONE', 'BLOCKED', 'TODO'] });
  assert.deepEqual(list?.properties?.limit, { type: 'integer' }, 'bounds and descriptions go');
  const question = catalogues.timon_ask.compact.find((tool) => tool.name === 'question')?.inputSchema;
  assert.deepEqual(question?.properties?.questions?.items?.properties?.options?.items?.required, ['label'], 'nested forms keep their structure');
  const done = catalogues.timon.compact.find((tool) => tool.name === 'kanban_mark_as_done')?.inputSchema;
  assert.equal(typeof done?.properties?.comment && (done.properties.comment as { description?: string }).description, 'What was done, for the orchestrator.');
});

test('tool_help answers with the normal definition of a timon tool, in the compact catalogue only', async () => {
  const call = (compact: boolean, name: string) => talk(SERVERS.timon, compact, [{ id: 1, method: 'tools/call', params: { name: 'tool_help', arguments: { name } } }]);
  const help = (await call(true, 'kanban_add')).get(1)?.result;
  const full = catalogues.timon.full.find((tool) => tool.name === 'kanban_add');
  assert.deepEqual(JSON.parse(help?.content?.[0]?.text ?? '{}'), { name: 'kanban_add', description: full?.description, inputSchema: full?.inputSchema });
  assert.equal((await call(true, 'no_such_tool')).get(1)?.result?.isError, true);
  assert.equal((await call(false, 'kanban_add')).get(1)?.result?.isError, true, 'unknown to a client of the normal catalogue');
});

test('timon_http_call relays both file forms as paths for the daemon to read', async () => {
  const { runTool } = await import('../bin/timon-mcp-catalog.mjs');
  const path = join(HOME, 'not-present.webp');
  const multipart = { files: { file: path } };
  const body = { imageBase64: { $file_base64: path } };
  const base = { identity: 'BLOG_API_KEY', method: 'POST', path: '/cover' };
  for (const upload of [{ multipart }, { body }]) {
    const args = { ...base, ...upload };
    const ctx = {
      call: async (method: string, route: string, payload: unknown) => {
        assert.equal(method, 'POST');
        assert.equal(route, '/api/secrets/broker/http');
        assert.deepEqual(payload, args);
        return { status: 201 };
      },
      env: { missionId: 'm-upload' },
      hostFiles: false,
    };
    assert.deepEqual(await runTool('timon_http_call', args, ctx), { status: 201 });
  }
});
