/**
 * A read-only mission (`ctx.missions.spawn({ readOnly: true })`, plugin API 31):
 * a mission that reads text nobody vouches for (a Discord conversation, an
 * issue) and must not be steered into writing anything.
 *
 * The mark lives in the mission's spawn source (`source_meta`), written by the
 * daemon's plugin host, and is read at EVERY turn (`spawnTurn`): a resume, a
 * relaunch after a permission answer or a quota fallback to another backend
 * stays read-only. A plugin forging the field only bounds its own mission.
 *
 * What a turn of such a mission gets:
 *  - the permission mode `plan` (Claude Code's plan mode, Codex's read-only
 *    sandbox), whatever the agent, the mission row or a person set;
 *  - no MCP server (Timon's own included: its tools write through the API), no
 *    account connector, no computer use, no pre-allowed tool;
 *  - a backend that can guarantee it, or a refusal. Never a writable fallback.
 */
import { getBackend } from './backends/index.js';
import { isProductBackend } from './backends/registry.js';
import { supportedPermissionModesOf } from './backends/catalog.js';
import type { PermissionModel } from './backends/types.js';

/** Key of the mark in a mission's source meta. */
export const READ_ONLY_META_KEY = 'timon_read_only';

/** The permission mode a read-only mission runs in: the one that writes nothing. */
export const READ_ONLY_PERMISSION_MODE = 'plan';

/**
 * Permission models whose `plan` the product can vouch for: the CLI is told the
 * mode at launch (`mcp-bridge`) or its sandbox is frozen read-only at launch
 * (`sandbox`). A `protocol` agent decides its own modes and `none` runs every
 * tool unguarded.
 */
const GUARANTEED_MODELS: ReadonlySet<PermissionModel> = new Set<PermissionModel>(['mcp-bridge', 'sandbox']);

/** The source meta of a read-only mission: the caller's, with the mark on top. */
export function readOnlySourceMeta(meta: unknown): Record<string, unknown> {
  const base = meta !== null && typeof meta === 'object' && !Array.isArray(meta) ? meta as Record<string, unknown> : meta === undefined ? {} : { value: meta };
  return { ...base, [READ_ONLY_META_KEY]: true };
}

/** Whether a mission's source meta carries the read-only mark. Malformed JSON carries none. */
export function isReadOnlySource(sourceMeta: string | null | undefined): boolean {
  if (!sourceMeta) return false;
  try {
    const meta = JSON.parse(sourceMeta) as Record<string, unknown> | null;
    return meta !== null && typeof meta === 'object' && meta[READ_ONLY_META_KEY] === true;
  } catch {
    return false;
  }
}

/**
 * Why backend `id` cannot run a read-only mission, or null when it can. Fail
 * closed: an unknown backend, a third-party dialect, a remote agent, a
 * permission model the product cannot vouch for, or a provider whose declared
 * modes leave `plan` out.
 */
export function readOnlyBackendRefusal(id: string): string | null {
  let backend: ReturnType<typeof getBackend>;
  try {
    backend = getBackend(id);
  } catch {
    return `backend ${id} is not available`;
  }
  const name = backend.name;
  if (backend.openRemoteSession) return `backend ${name} runs its agent elsewhere: Timon cannot keep it read-only`;
  if (!isProductBackend(name)) return `backend ${name} is not one the product answers for: Timon cannot vouch it stays read-only`;
  if (!GUARANTEED_MODELS.has(backend.permissionModel)) {
    return `backend ${name} cannot guarantee a read-only run (permission model ${backend.permissionModel})`;
  }
  const supported = supportedPermissionModesOf(name);
  if (supported && !supported.includes(READ_ONLY_PERMISSION_MODE)) return `backend ${name} has no read-only mode`;
  return null;
}
