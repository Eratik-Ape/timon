/**
 * `mcp:attach`: a plugin asks a person to give one agent the tools of a remote
 * MCP server its manifest declares (`mcpServers`, API 26).
 *
 * Attaching a server an agent did not declare is what `agents:privileged-config`
 * guards (`agentConfigRefusal`): the agent then talks to an endpoint outside the
 * permission classifier. A plugin never holds that permission, so this path
 * never lets it write an agent's servers. It records a request for a signed-in
 * superadmin: agent definitions are shared by all accounts.
 *
 * What the approval writes is tagged as consented, never as a privileged write:
 *  - the server has a fresh id for the lifetime of the consent, stamped
 *    `created_by: plugin-consent:<plugin>` (so the plugin's own `ctx.mcpServers`
 *    does not count it as its own and cannot move it) and `public_only: true`
 *    (its host is judged again at each launch, as for a mission's server);
 *  - only `http(s)`, read from the manifest, never from the request: a stdio
 *    server runs a command on the host and stays a person's to declare;
 *  - the URL must resolve to public addresses when the person approves
 *    (`httpUrlRefusal`), the same rule a mission without privileges meets.
 *
 * Revoking the plugin (uninstall, another package taking its id, a manifest that
 * no longer declares the server at that URL) deletes the server and detaches it
 * from every agent: `withdrawPluginMcpConsents`.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findAgentFolder, loadConfig, type AgentConfig } from '../agent-config.js';
import { daemonMessage } from '../daemon-message.js';
import { deleteMcp, getMcp, listMcp, upsertMcp, type McpStoredServer } from '../mcp.js';
import { AGENTS_DIR, agentConfig, agentDir } from '../paths.js';
import { httpUrlRefusal } from '../users/skills-mcp-guard.js';
import type { PluginManifest, PluginMcpServerDecl } from './manifest.js';
import {
  clearPluginPermissionRequests, isPluginPermissionRequestPending, pendingPluginPermissionRequests, recordPluginPermissionRequest,
  type PluginMcpAttachScope, type PluginPermissionRequest,
} from './permission-requests.js';
import { mountedPluginStanding } from './policy.js';
import type { PluginPermissionRequestResult } from './sdk-contract/permissions.js';

type AttachManifest = Pick<PluginManifest, 'id' | 'mcpServers'>;

export class PluginMcpAttachError extends Error {
  constructor(readonly status: 404 | 409, readonly code: string, message: string) {
    super(message);
  }
}

/** `created_by` of a server a person attached on a plugin's request: not the plugin's own `plugin:<id>`. */
function pluginMcpConsentOrigin(pluginId: string): string {
  return `plugin-consent:${pluginId}`;
}

function consentId(pluginId: string, server: string): string {
  // A stale reference (for example in a trashed agent) must never attach a new consent.
  return `${pluginId}.${server}.${randomUUID()}`;
}

/** The folder name of an existing agent, case and Unicode form set aside; null when there is none. */
function existingAgent(name: string): { agent: string; agentIdentity: string } | null {
  try {
    const agent = findAgentFolder(name);
    if (!agent || !existsSync(agentConfig(agent))) return null;
    // The folder survives config saves. A new agent at the same name needs its own request.
    const info = statSync(agentDir(agent));
    return { agent, agentIdentity: `${info.dev}:${info.ino}:${info.birthtimeMs}` };
  } catch {
    return null;
  }
}

function consentedServer(pluginId: string, decl: PluginMcpServerDecl): McpStoredServer | null {
  const prefix = `${pluginId}.${decl.id}.`;
  for (const summary of listMcp()) {
    if (!summary.id.startsWith(prefix) || summary.created_by?.agent !== pluginMcpConsentOrigin(pluginId)) continue;
    const stored = getMcp(summary.id);
    if (stored?.public_only && stored.transport.type === 'http' && stored.transport.url === decl.url) return stored;
  }
  return null;
}

export function currentPluginMcpAttach(pluginId: string, scope: PluginMcpAttachScope): PluginMcpServerDecl | undefined {
  const decl = mountedPluginStanding(pluginId)?.mcpServers?.find(({ id }) => id === scope.server);
  const target = existingAgent(scope.agent);
  return decl?.url === scope.url && target?.agent === scope.agent && target.agentIdentity === scope.agentIdentity
    ? decl : undefined;
}

/* ── The request (`ctx.permissions.request`) ──────────────────────────────── */

const CARDED = new Set<string>();
let cardWrites: Promise<void> = Promise.resolve();
function queueCardWrite(write: (notifications: typeof import('../notifications.js')) => unknown): void {
  cardWrites = cardWrites
    .then(() => import('../notifications.js'))
    .then((notifications) => { write(notifications); })
    .catch(() => { /* no notification subsystem here: the request stands without its card */ });
}

/** Resolves once every card raised or closed so far is written (tests). */
export function mcpAttachCardsSettled(): Promise<void> {
  return cardWrites;
}

/** Anchor the app reads to open the review of one request. */
function permissionRequestAnchor(requestId: string): string {
  return `plugin-permission:${requestId}`;
}

function raiseCard(pluginId: string, decl: PluginMcpServerDecl, agent: string, requestId: string): void {
  if (CARDED.has(requestId)) return;
  CARDED.add(requestId);
  const host = new URL(decl.url).host;
  const server = decl.name ?? decl.id;
  queueCardWrite(({ createNotification }) => createNotification({
    type: 'action_required',
    title: `Plugin \`${pluginId}\` wants to give agent \`${agent}\` the MCP server ${server}`,
    body: `The agent would load the tools of ${host} at its next mission. `
      + 'A signed-in superadmin can review the request.',
    source: `plugin:${pluginId}`,
    anchor: permissionRequestAnchor(requestId),
    message: daemonMessage('plugin_mcp_attach_requested', { pluginId, agent, server, host }),
  }));
}

/** The request's card is answered, by a decision or because it no longer applies. */
export function answerPermissionRequestCard(requestId: string): void {
  CARDED.delete(requestId);
  queueCardWrite(({ resolveGoneAnchor }) => resolveGoneAnchor(permissionRequestAnchor(requestId)));
}

/** The plugin is gone or replaced: its pending attachment requests and their cards go with it. */
export function closePluginMcpAttachRequests(pluginId: string): void {
  for (const request of pendingPluginPermissionRequests()) {
    if (request.pluginId === pluginId && request.scope.kind === 'mcp:attach') answerPermissionRequestCard(request.id);
  }
  clearPluginPermissionRequests(pluginId, (scope) => scope.kind === 'mcp:attach');
}

/**
 * `ctx.permissions.request({ permission: 'mcp:attach', server, agent, reason })`:
 * `granted` when the agent already loads that server as declared, `pending`
 * with a stable id otherwise. A server the mounted manifest does not declare, an
 * unknown agent or a full store answer `denied`: the plugin learns nothing more.
 */
export function requestPluginMcpAttach(
  manifest: AttachManifest, input: { server: string; agent: string; reason: string },
): PluginPermissionRequestResult {
  const { id: pluginId } = manifest;
  const standing = mountedPluginStanding(pluginId);
  if (!standing?.mcpServers || standing.mcpServers !== manifest.mcpServers) return { status: 'denied', id: null };
  const decl = standing.mcpServers.find(({ id }) => id === input.server);
  const target = existingAgent(input.agent);
  if (!decl || !target) return { status: 'denied', id: null };
  const server = consentedServer(pluginId, decl);
  if (server && loadConfig(target.agent).mcp_servers?.includes(server.id)) return { status: 'granted', id: null };
  const scope: PluginMcpAttachScope = { kind: 'mcp:attach', server: decl.id, url: decl.url, ...target };
  const request = recordPluginPermissionRequest(pluginId, scope, input.reason);
  if (!request) return { status: 'denied', id: null };
  raiseCard(pluginId, decl, target.agent, request.id);
  return { status: 'pending', id: request.id };
}

/* ── The approval (permission routes) ─────────────────────────────────────── */

/**
 * Creates the consented server if needed and adds it to the agent's
 * `mcp_servers`. The caller has checked who decides. Throws
 * `PluginMcpAttachError` for a refusal the person must read.
 */
export async function grantPluginMcpAttach(
  request: PluginPermissionRequest & { scope: PluginMcpAttachScope },
): Promise<{ serverId: string; agent: string }> {
  const { pluginId, scope } = request;
  const [{ patchAgentConfig }, refusal] = await Promise.all([import('../agent.js'), httpUrlRefusal(scope.url, false)]);
  // DNS yields to other decisions and to plugin reloads. Claim and write in the same turn.
  const decl = currentPluginMcpAttach(pluginId, scope);
  if (!decl || !isPluginPermissionRequestPending(request)) {
    throw new PluginMcpAttachError(404, 'permission-request-not-found', 'the plugin permission request is no longer pending');
  }
  if (refusal) throw new PluginMcpAttachError(409, 'mcp-url-refused', refusal);

  const { agent } = scope;
  const current = loadConfig(agent).mcp_servers ?? [];
  const existing = consentedServer(pluginId, decl);
  const serverId = existing?.id ?? consentId(pluginId, decl.id);
  const origin = pluginMcpConsentOrigin(pluginId);
  if (!existing) {
    upsertMcp({
      id: serverId,
      name: decl.name ?? decl.id,
      description: `Declared by plugin ${pluginId}; attached with a person's consent.`,
      transport: { type: 'http', url: decl.url },
      createdBy: { mission_id: origin, agent: origin },
      publicOnly: true,
    });
  }
  try {
    if (!current.includes(serverId)) patchAgentConfig(agent, { mcp_servers: [...current, serverId] });
  } catch (error) {
    if (!existing) deleteMcp(serverId);
    throw error;
  }
  clearPluginPermissionRequests(pluginId, (candidate) => candidate === scope);
  return { serverId, agent };
}

/* ── Revocation ───────────────────────────────────────────────────────────── */

function agentNames(): string[] {
  if (!existsSync(AGENTS_DIR)) return [];
  return readdirSync(AGENTS_DIR).filter((name) => {
    try { return statSync(join(AGENTS_DIR, name)).isDirectory(); } catch { return false; }
  });
}

export function listPluginMcpAttachments(manifest: AttachManifest) {
  const consents = (manifest.mcpServers ?? []).flatMap((decl) => {
    const stored = consentedServer(manifest.id, decl);
    return stored ? [{ server: decl.id, attachmentId: stored.id }] : [];
  });
  if (!consents.length) return [];
  return agentNames().flatMap((agent) => {
    let cfg: AgentConfig;
    try { cfg = loadConfig(agent); } catch { return []; }
    return consents.filter(({ attachmentId }) => cfg.mcp_servers?.includes(attachmentId))
      .map((consent) => ({ ...consent, agent }));
  });
}

export async function withdrawPluginMcpAttachment(
  manifest: AttachManifest, scope: { server: string; agent: string; attachmentId: string },
): Promise<void> {
  const { patchAgentConfig } = await import('../agent.js');
  const decl = manifest.mcpServers?.find(({ id }) => id === scope.server);
  const target = existingAgent(scope.agent);
  if (!decl || target?.agent !== scope.agent || consentedServer(manifest.id, decl)?.id !== scope.attachmentId) {
    throw new PluginMcpAttachError(404, 'mcp-attachment-not-found', 'the plugin attachment is no longer available');
  }
  try {
    const servers = loadConfig(target.agent).mcp_servers ?? [];
    if (servers.includes(scope.attachmentId)) {
      patchAgentConfig(target.agent, { mcp_servers: servers.filter((id) => id !== scope.attachmentId) });
    }
  } catch {
    throw new PluginMcpAttachError(409, 'mcp-detach-failed', 'the plugin attachment could not be removed from the agent');
  }
}

/** Removes `serverId` from every agent that loads it. Filesystem only: the uninstall CLI runs it too. */
function detachEverywhere(serverIds: ReadonlySet<string>, failures: string[]): void {
  for (const name of agentNames()) {
    let cfg: AgentConfig;
    try { cfg = loadConfig(name); } catch { continue; }
    if (!cfg.mcp_servers?.some((id) => serverIds.has(id))) continue;
    const next: AgentConfig = { ...cfg, mcp_servers: cfg.mcp_servers.filter((id) => !serverIds.has(id)) };
    try { writeFileSync(agentConfig(name), JSON.stringify(next, null, 2)); } catch {
      failures.push(`cannot detach MCP servers from agent ${name}`);
    }
  }
}

/**
 * Deletes the servers attached on this plugin's requests and detaches them
 * from every agent. Never touches a server another writer declared.
 */
export function withdrawPluginMcpConsents(
  pluginId: string,
): string[] {
  return removePluginMcpConsents((id) => id === pluginId);
}

function removePluginMcpConsents(remove: (plugin: string, server: string, url: string | undefined) => boolean): string[] {
  const revoked = new Set<string>();
  const failures: string[] = [];
  for (const summary of listMcp()) {
    const match = /^plugin-consent:([a-z0-9-]+)$/.exec(summary.created_by?.agent ?? '');
    if (!match) continue;
    const pluginId = match[1]!;
    const server = summary.id.split('.')[1] ?? '';
    const stored = getMcp(summary.id);
    const url = stored?.public_only && stored.transport.type === 'http' ? stored.transport.url : undefined;
    if (!remove(pluginId, server, url)) continue;
    // Revoke the endpoint even if a stale configuration on disk cannot be edited.
    revoked.add(summary.id);
    try { deleteMcp(summary.id); } catch {
      failures.push(`cannot delete MCP server ${summary.id}`);
    }
  }
  if (revoked.size) detachEverywhere(revoked, failures);
  if (failures.length) throw new Error(failures.join(', '));
  return [...revoked];
}

/** After discovery, withdraw consents whose plugin or approved declaration is no longer active. */
export function reconcilePluginMcpConsents(): string[] {
  return removePluginMcpConsents((plugin, server, url) =>
    !url || mountedPluginStanding(plugin)?.mcpServers?.find(({ id }) => id === server)?.url !== url);
}
