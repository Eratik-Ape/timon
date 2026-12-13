// Spelled out from the daemon's list the manifest schema validates; a compile-time guard
// in the daemon proves that both agree.
/**
 * The permissions a plugin may declare in its manifest (`timon.permissions`).
 * Each one opens a facade of `ctx`; which facade, and which permissions are
 * sensitive, is listed at https://docs.timon-ai.com/plugins/permissions.
 */
export type PluginPermission =
  | 'missions:spawn'
  | 'missions:read'
  | 'missions:control'
  | 'missions:transcript'
  | 'kanban:write'
  | 'kanban:read'
  | 'kanban:read:project'
  | 'kanban:delete'
  | 'todos:write'
  | 'todos:read'
  | 'triggers:disable'
  | 'triggers:read'
  | 'triggers:write'
  | 'triggers:execute'
  | 'routines:read'
  | 'routines:write'
  | 'pipelines:read'
  | 'pipelines:write'
  | 'pipelines:run'
  | 'notify'
  | 'storage'
  | 'storage:sql'
  | 'accounts:provision'
  | 'accounts:permissions-source'
  | 'http:public'
  | 'settings'
  | 'secrets:read'
  | 'secrets:list'
  | 'secrets:manage'
  | 'secrets:broker'
  | 'accounts:read'
  | 'accounts:manage'
  | 'plugins:read'
  | 'plugins:manage'
  | 'system:read'
  | 'system:logs'
  | 'backup:read'
  | 'backup:manage'
  | 'browser:read'
  | 'browser:manage'
  | 'browser:recordings:read'
  | 'browser:recordings:write'
  | 'browser:control'
  | 'browser:annotations:read'
  | 'browser:annotations:write'
  | 'docs:read'
  | 'license:read'
  | 'users:read'
  | 'http:outbound'
  | 'host:exec'
  | 'events:subscribe'
  | 'realtime:publish'
  | 'usage:read'
  | 'usage:collect'
  | 'backends:register'
  | 'events:register'
  | 'events:publish'
  | 'events:publish:users'
  | 'events:listen'
  | 'workflows:read'
  | 'workflows:run'
  | 'workflows:triggers:register'
  | 'workflows:executors:register'
  | 'transports:register'
  | 'connections:read'
  | 'connections:write'
  | 'connections:register'
  | 'connections:users:read'
  | 'webhooks:receive'
  | 'agents:read'
  | 'agents:manage'
  | 'agents:docs:read'
  | 'agents:docs:write'
  | 'agents:export'
  | 'messages:send'
  | 'messages:read'
  | 'skills:read'
  | 'skills:write'
  | 'mcp-servers:read'
  | 'mcp-servers:write'
  | 'backends:read'
  | 'mcp:issue'
  | 'ui-documents:read'
  | 'ui-documents:write'
  | 'questions:read'
  | 'questions:answer'
  | 'notifications:read'
  | 'notifications:write'
  | 'memory:read'
  | 'memory:write'
  | 'projects:read'
  | 'projects:manage'
  | 'series:read'
  | 'series:manage'
  | 'worktrees:read'
  | 'worktrees:manage'
  | 'layout:read'
  | 'layout:propose'
  | 'layout:presets'
  | 'chat:media'
  | 'chat:command'
  | 'onboarding:read'
  | 'dictation:engine'
  | 'forge:read'
  | 'forge:propose'
  | 'http:public-images'
  | 'google:use'
  | 'mcp:attach';
/**
 * A runtime request for a permission already declared in the manifest (API 26).
 * `mcp:attach` names a server of the manifest's `mcpServers` by its `id` and
 * the agent, by name, that would load it.
 */
export type PluginPermissionRequestInput = { reason: string } & (
  | { permission: 'missions:spawn'; host?: never }
  | { permission: 'http:outbound'; host: string }
  | { permission: 'mcp:attach'; server: string; agent: string }
);

/** Snapshot of the live policy or the pending request for the operator. */
export type PluginPermissionRequestResult =
  | { status: 'granted' | 'denied'; id: null }
  | { status: 'pending'; id: string };

export type PluginPermissions = readonly PluginPermission[] & {
  /**
   * API 26. Ask a superadmin to allow mission spawning, a declared HTTP host,
   * or a declared MCP server for one agent. The reason is a single line of
   * up to 300 characters.
   * Returns immediately: retry when the operator has decided. A pending
   * request has a stable id. A grant leaves the operation's own checks in place.
   * Malformed input and undeclared permissions reject the promise.
   */
  request(input: PluginPermissionRequestInput): Promise<PluginPermissionRequestResult>;
};
