/**
 * Where a plugin stands for starting missions, BEFORE it runs: the install
 * sheet's "Start missions" box and `timon plugin add --approve-spawn` read it
 * for a package that is not mounted yet, so its trust comes from the caller.
 * Once installed, its sheet reads the same standing from its rights
 * (`policy-rights.ts`). Writing it is `policy-grants.ts`, the one writer of the
 * operator's plugin grants.
 *
 * Starting missions spends the machine's AI subscriptions, so an unsigned plugin
 * declaring `missions:spawn` is refused until its id is in
 * `pluginPolicy.spawn.approved` (`policy.ts`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { CONFIG_FILE, config } from '../config/load.js';
import type { PluginManifest } from './manifest.js';

export const SPAWN_PERMISSION = 'missions:spawn';

/**
 * - `approved`: listed in `pluginPolicy.spawn.approved`; withdrawable;
 * - `signed`: signed or built in, and `autoApproveSigned` lets the signature stand for the consent;
 * - `denied`: listed in `pluginPolicy.spawn.denied`, which only an edit of the file lifts;
 * - `none`: refused until someone allows it.
 */
export type SpawnApprovalState = 'approved' | 'signed' | 'denied' | 'none';

export type SpawnApprovalView = {
  state: SpawnApprovalState;
  /** Missions one plugin may start per window, the same for every plugin (`pluginPolicy.spawn.max`). */
  max: number;
  windowMs: number;
};

export type PluginTrust = 'builtin' | 'signed' | 'unsigned';

export function declaresSpawn(manifest: Pick<PluginManifest, 'permissions'>): boolean {
  return manifest.permissions.includes(SPAWN_PERMISSION);
}

type Json = Record<string, unknown>;

function obj(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

/** Listed in `spawn.denied` in this process or in the operator's file: either refusal stands. */
function deniedAnywhere(pluginId: string, file: string): boolean {
  if (config().pluginPolicy.spawn.denied.includes(pluginId)) return true;
  try {
    if (!existsSync(file)) return false;
    return stringList(obj(obj(obj(JSON.parse(readFileSync(file, 'utf8'))).pluginPolicy).spawn).denied).includes(pluginId);
  } catch {
    // An unreadable file cannot be written either: the grant says why.
    return false;
  }
}

/**
 * Where a plugin stands, as the policy decides a spawn now. `takenOver`: the
 * package takes the id from another one, whose approval goes before it runs
 * (`package-binding.ts`), so it reads as not approved.
 */
export function spawnApprovalView(
  pluginId: string,
  trust: PluginTrust,
  opts: { takenOver?: boolean; file?: string } = {},
): SpawnApprovalView {
  const policy = config().pluginPolicy.spawn;
  const state: SpawnApprovalState = deniedAnywhere(pluginId, opts.file ?? CONFIG_FILE) ? 'denied'
    : policy.approved.includes(pluginId) && !opts.takenOver ? 'approved'
      : policy.autoApproveSigned && trust !== 'unsigned' ? 'signed'
        : 'none';
  return { state, max: policy.max, windowMs: policy.windowMs };
}
