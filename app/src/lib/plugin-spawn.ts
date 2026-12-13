/**
 * Whether a plugin may start missions (`pluginPolicy.spawn.approved`), as the
 * install sheet reads it before the plugin runs (`plugins/spawn-approval.ts`).
 * Once installed, the plugin's sheet reads it from its rights
 * (`plugin-permission-requests.ts`), and every write goes through the daemon's
 * policy grants, for a superadmin signed in to the app only.
 */

/**
 * - `approved`: allowed from the app or the configuration; withdrawable;
 * - `signed`: its publisher's signature stands for the consent;
 * - `denied`: refused in `timon.config.json`, which only an edit lifts;
 * - `none`: its missions are refused until someone allows it.
 */
export type SpawnApprovalState = 'approved' | 'signed' | 'denied' | 'none';

export type SpawnApproval = { state: SpawnApprovalState; max: number; windowMs: number };

/** The quota's window in whole minutes, as the daemon's cards say it. */
export function spawnWindowMinutes(approval: Pick<SpawnApproval, 'windowMs'>): number {
  return Math.max(1, Math.round(approval.windowMs / 60_000));
}

/** Only a plugin no one has decided about yet gets the box. */
export function spawnTickable(approval: SpawnApproval | null | undefined): boolean {
  return approval?.state === 'none';
}
