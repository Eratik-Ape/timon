import { randomUUID } from 'node:crypto';

export type PluginPolicyScope =
  | { kind: 'missions:spawn' }
  | { kind: 'http:outbound'; host: string };

/** Consent covers the exact endpoint and the agent instance shown in the request. */
export type PluginMcpAttachScope = {
  kind: 'mcp:attach'; server: string; url: string; agent: string; agentIdentity: string;
};

// Request storage is independent of who may decide and how a grant is applied:
// the operator policy and an agent's MCP servers have different deciders.
export type PluginPermissionScope = PluginPolicyScope | PluginMcpAttachScope;

export type PluginPermissionRequest = {
  readonly id: string;
  readonly pluginId: string;
  readonly scope: Readonly<PluginPermissionScope>;
  readonly createdAt: number;
  readonly reason?: string;
};

type Entry = { request: PluginPermissionRequest; denied: boolean };
const requests = new Map<string, Map<string, Entry>>();
const MAX_PLUGINS = 256;
const MAX_PER_PLUGIN = 32;

export function recordPluginPermissionRequest(
  pluginId: string, scope: PluginPermissionScope, reason?: string,
): PluginPermissionRequest | undefined {
  let entries = requests.get(pluginId);
  if (!entries) {
    if (requests.size >= MAX_PLUGINS) return;
    requests.set(pluginId, entries = new Map());
  }
  const key = JSON.stringify(scope);
  const existing = entries.get(key);
  if (existing) {
    if (existing.denied) return;
    // A refused operation may have queued the same request before the plugin
    // supplied a reason. Keep the existing id and the first reason it gives.
    if (reason !== undefined && existing.request.reason === undefined) {
      existing.request = Object.freeze({ ...existing.request, reason });
    }
    return existing.request;
  }
  if (entries.size >= MAX_PER_PLUGIN) return;

  const request = Object.freeze({
    id: randomUUID(), pluginId, scope: Object.freeze({ ...scope }), createdAt: Date.now(),
    ...(reason === undefined ? {} : { reason }),
  });
  entries.set(key, { request, denied: false });
  return request;
}

export function pendingPluginPermissionRequests(): PluginPermissionRequest[] {
  return [...requests.values()].flatMap((entries) => [...entries.values()]
    .filter((entry) => !entry.denied).map((entry) => entry.request));
}

export function pluginPermissionDecisions(pluginId: string): readonly Readonly<Entry>[] {
  return [...(requests.get(pluginId)?.values() ?? [])];
}

export function isPluginPermissionRequestPending(request: PluginPermissionRequest): boolean {
  const entry = requests.get(request.pluginId)?.get(JSON.stringify(request.scope));
  return entry?.request.id === request.id && !entry.denied;
}

export function denyPluginPermissionRequest(request: PluginPermissionRequest): void {
  const entry = requests.get(request.pluginId)?.get(JSON.stringify(request.scope));
  if (entry?.request.id === request.id) entry.denied = true;
}

export function clearPluginPermissionRequests(pluginId: string, matches?: (scope: PluginPermissionScope) => boolean): boolean {
  if (!matches) return requests.delete(pluginId);
  const entries = requests.get(pluginId);
  if (!entries) return false;
  let hadPending = false;
  for (const [key, { request, denied }] of entries) {
    if (!matches(request.scope)) continue;
    entries.delete(key);
    if (!denied) hadPending = true;
  }
  if (!entries.size) requests.delete(pluginId);
  return hadPending;
}

export function resetPluginPermissionRequests(): void {
  requests.clear();
}
