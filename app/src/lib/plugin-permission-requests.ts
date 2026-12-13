import { parseDaemonMessage } from '@/lib/api-error';
import { t } from '@/lib/i18n';

const REQUESTS = '/api/ui/plugins/-/permission-requests';

export type PluginPermissionScope =
  | { kind: 'missions:spawn' }
  | { kind: 'http:outbound'; host: string }
  | { kind: 'mcp:attach'; server: string; agent: string; url: string };

export type PluginPolicyScope = Exclude<PluginPermissionScope, { kind: 'mcp:attach' }>;

export function pluginPermissionLabel(scope: Pick<PluginPermissionScope, 'kind'>): string {
  switch (scope.kind) {
    case 'missions:spawn': return t('pluginPermissions.spawn');
    case 'http:outbound': return t('pluginPermissions.http');
    case 'mcp:attach': return t('pluginPermissions.mcpAttach');
  }
}

export type PluginPermissionRequest = {
  id: string;
  pluginId: string;
  scope: PluginPermissionScope;
  createdAt: number;
  /** Written by the plugin through `ctx.permissions.request`: untrusted text. */
  reason?: string;
};

export type PluginPermissionTarget =
  | { requestId: string }
  | { pluginId: string; cardCreatedAt: number };

const REQUEST_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function notificationPermissionTarget(notification: {
  type: string;
  anchor: string | null;
  created_at: number;
  dismissed_at?: number | null;
  message_code?: string | null;
}): PluginPermissionTarget | null {
  if (notification.type !== 'action_required' || notification.dismissed_at != null) return null;
  const [kind, id] = notification.anchor?.split(':', 2) ?? [];
  if (!id || notification.anchor !== `${kind}:${id}`) return null;
  if (kind === 'plugin-permission' && REQUEST_ID.test(id)) return { requestId: id };
  // Spawn approvals and quota notices share an anchor. Only approvals have a decision.
  const message = parseDaemonMessage(notification.message_code);
  if (kind === 'plugin-spawn' && message?.code === 'plugin_spawn_requested' && message.params.pluginId === id) {
    return { pluginId: id, cardCreatedAt: notification.created_at };
  }
  return null;
}

export function findPluginPermissionRequest(requests: readonly PluginPermissionRequest[], target: PluginPermissionTarget) {
  if ('requestId' in target) return requests.find(({ id }) => id === target.requestId);
  // A card from before a restart or reinstall must not decide a later request.
  return requests.find(({ pluginId, scope, createdAt }) =>
    pluginId === target.pluginId && scope.kind === 'missions:spawn' && createdAt <= target.cardCreatedAt);
}

function isPluginPermissionRequest(value: unknown): value is PluginPermissionRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<PluginPermissionRequest>;
  if (typeof request.id !== 'string' || !REQUEST_ID.test(request.id)
    || typeof request.pluginId !== 'string' || typeof request.createdAt !== 'number') return false;
  if (request.reason !== undefined && typeof request.reason !== 'string') return false;
  const scope = request.scope;
  return scope?.kind === 'missions:spawn'
    || (scope?.kind === 'http:outbound' && typeof scope.host === 'string' && scope.host.length > 0)
    || (scope?.kind === 'mcp:attach'
      && typeof scope.agent === 'string' && scope.agent.length > 0
      && typeof scope.server === 'string' && scope.server.length > 0
      && typeof scope.url === 'string' && /^https?:\/\//.test(scope.url));
}

export async function fetchPluginPermissionRequests(signal: AbortSignal): Promise<PluginPermissionRequest[]> {
  const response = await fetch(REQUESTS, { cache: 'no-store', signal }).catch(() => {
    throw new Error(t('pluginPermissions.loadError'));
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(permissionError(response.status));
  const body: { requests?: unknown } | null = await response.json().catch(() => null);
  if (!Array.isArray(body?.requests)) throw new Error(t('pluginPermissions.loadError'));
  return body.requests.filter(isPluginPermissionRequest);
}

export type PluginPermissionDecision = 'approve' | 'deny';

export async function decidePluginPermission(id: string, decision: PluginPermissionDecision): Promise<void> {
  await savePluginPermission(`${REQUESTS}/${encodeURIComponent(id)}`, { decision });
}

export async function grantPluginRight(pluginId: string, scope: PluginPolicyScope): Promise<void> {
  await savePluginPermission(`/api/ui/plugins/-/policy/${encodeURIComponent(pluginId)}`, scope);
}

async function savePluginPermission(path: string, body: unknown): Promise<Response> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => { throw new Error(t('pluginPermissions.decisionError')); });
  if (!response.ok) {
    const body: { error?: unknown } | null = await response.json().catch(() => null);
    throw new Error(permissionError(response.status, body?.error));
  }
  return response;
}

const RIGHT_STATES = [
  'signed', 'approved', 'denied', 'shared', 'inherited', 'pending', 'refused', 'not-granted', 'attached',
] as const;
export type PluginRight = {
  scope: PluginPolicyScope | { kind: 'mcp:attach'; server: string; agent?: string };
  state: typeof RIGHT_STATES[number];
  withdraw?: boolean;
  name?: string;
  requestId?: string;
  attachmentId?: string;
  /** `missions:spawn` only: the quota every plugin shares, missions per window. */
  max?: number;
  windowMs?: number;
  /**
   * `missions:spawn` once granted: whose subscription its missions use, `null`
   * when nobody can be named (they are refused). Absent from an older daemon.
   */
  payer?: { email: string } | null;
};

const count = (value: unknown): boolean => value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0);

function isPluginRight(value: unknown): value is PluginRight {
  if (!value || typeof value !== 'object') return false;
  const { scope, state, withdraw, name, requestId, attachmentId, max, windowMs, payer } = value as Partial<PluginRight>;
  if (!state || !RIGHT_STATES.includes(state)) return false;
  if (payer !== undefined && payer !== null && (typeof payer !== 'object' || typeof payer.email !== 'string')) return false;
  if (withdraw !== undefined && typeof withdraw !== 'boolean') return false;
  if (!count(max) || !count(windowMs)) return false;
  if (state === 'pending' && (typeof requestId !== 'string' || !REQUEST_ID.test(requestId))) return false;
  if (state === 'attached' && (scope?.kind !== 'mcp:attach' || !scope.agent || typeof attachmentId !== 'string')) return false;
  return scope?.kind === 'missions:spawn'
    || (scope?.kind === 'http:outbound' && typeof scope.host === 'string')
    || (scope?.kind === 'mcp:attach' && typeof scope.server === 'string'
      && (scope.agent === undefined || typeof scope.agent === 'string')
      && (name === undefined || typeof name === 'string'));
}

function rightsPath(pluginId: string): string {
  return `/api/ui/plugins/-/rights/${encodeURIComponent(pluginId)}`;
}

export async function fetchPluginRights(pluginId: string, signal: AbortSignal): Promise<PluginRight[]> {
  const response = await fetch(rightsPath(pluginId), { cache: 'no-store', signal }).catch(() => {
    throw new Error(t('pluginPermissions.rightsLoadError'));
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(permissionError(response.status));
  const body: { rights?: unknown } | null = await response.json().catch(() => null);
  if (!Array.isArray(body?.rights)) throw new Error(t('pluginPermissions.rightsLoadError'));
  return body.rights.filter(isPluginRight);
}

export type PluginRightWithdrawal = PluginPolicyScope
  | { kind: 'mcp:attach'; server: string; agent: string; attachmentId: string };

export async function withdrawPluginRight(pluginId: string, scope: PluginRightWithdrawal): Promise<void> {
  await savePluginPermission(`${rightsPath(pluginId)}/withdraw`, scope);
}

function permissionError(status: number, error?: unknown): string {
  if (status === 401) return t('pluginPermissions.signIn');
  if (status === 403) return t('pluginPermissions.forbidden');
  if (status === 404) return t('pluginPermissions.unavailable');
  if (error === 'spawn-denied') return t('pluginPermissions.spawnDenied');
  if (error === 'config-changed') return t('pluginPermissions.configChanged');
  if (error === 'config-write-failed') return t('pluginPermissions.configWriteFailed');
  if (error === 'mcp-url-refused') return t('pluginPermissions.mcpUrlRefused');
  if (error === 'mcp-detach-failed') return t('pluginPermissions.mcpDetachFailed');
  return t('pluginPermissions.responseError', { status });
}
