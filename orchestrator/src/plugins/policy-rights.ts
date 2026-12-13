import { config } from '../config/load.js';
import type { PluginManifest } from './manifest.js';
import { currentPluginMcpAttach, listPluginMcpAttachments } from './mcp-attach.js';
import { pluginPermissionDecisions } from './permission-requests.js';
import { samePluginHttpHost } from './policy-grants.js';
import { hostCovers, pluginHttpHosts, pluginSpawnGrant } from './policy.js';
import { pluginSpawnPayer } from './spawn-approver.js';

function requestState(entry?: { denied: boolean; request: { id: string } }) {
  if (!entry) return { state: 'not-granted' } as const;
  if (entry.denied) return { state: 'refused' } as const;
  return { state: 'pending', requestId: entry.request.id } as const;
}

export function listPluginPolicyRights(manifest: PluginManifest) {
  const { id, permissions } = manifest;
  const decisions = pluginPermissionDecisions(id);
  const spawn = () => {
    const scope = { kind: 'missions:spawn' } as const;
    const grant = pluginSpawnGrant(id);
    const state = grant === 'none'
      ? requestState(decisions.find(({ request }) => request.scope.kind === scope.kind))
      : { state: grant };
    const { approved, max, windowMs } = config().pluginPolicy.spawn;
    const withdraw = (grant === 'signed' || grant === 'approved') && approved.includes(id);
    // Whose subscription its missions run on, so a sheet can say it and let a
    // superadmin take it over when nobody can be named (`spawn-approver.ts`).
    const named = grant === 'signed' || grant === 'approved' ? pluginSpawnPayer(id) : null;
    const payer = named ? { email: named.email } : null;
    // What it may spend once allowed: the quota every plugin shares, shown with the right.
    return { scope, ...state, withdraw, max, windowMs, ...(grant === 'signed' || grant === 'approved' ? { payer } : {}) };
  };
  const own = pluginHttpHosts(id);
  const shared = config().pluginPolicy.http.allow;
  const http = (host: string) => {
    const scope = { kind: 'http:outbound', host } as const;
    const withdraw = own.some((entry) => samePluginHttpHost(entry, host));
    const state = shared.some((entry) => hostCovers(entry, host)) ? 'shared'
      : own.some((entry) => !samePluginHttpHost(entry, host) && hostCovers(entry, host)) ? 'inherited'
        : withdraw ? 'approved' : null;
    return {
      scope, withdraw,
      ...(state ? { state } : requestState(decisions.find(({ request }) => request.scope.kind === scope.kind && request.scope.host === host))),
    };
  };
  const attachments = permissions.includes('mcp:attach') ? listPluginMcpAttachments(manifest) : [];
  const mcp = permissions.includes('mcp:attach') ? (manifest.mcpServers ?? []).map(({ id: server, name }) => {
    const scope = { kind: 'mcp:attach', server } as const;
    const attached = attachments.filter((item) => item.server === server).map(({ agent, attachmentId }) => ({
      scope: { ...scope, agent }, name, state: 'attached' as const, attachmentId,
    }));
    const requested = decisions.flatMap((entry) => {
      const target = entry.request.scope;
      if (target.kind !== scope.kind || target.server !== server || !currentPluginMcpAttach(id, target)
        || attached.some(({ scope }) => scope.agent === target.agent)) return [];
      return [{ scope: { ...scope, agent: target.agent }, name, ...requestState(entry) }];
    });
    return attached.length || requested.length ? [...attached, ...requested]
      : [{ scope, name, state: 'not-granted' as const }];
  }).flat() : [];

  return [
    ...(permissions.includes('missions:spawn') ? [spawn()] : []),
    ...(permissions.includes('http:outbound') ? (manifest.http?.hosts ?? []).map(({ host }) => http(host)) : []),
    ...mcp,
  ];
}
