import { createHash } from 'node:crypto';
import { z } from 'zod';
import { settingInt, settingStr } from './settings.js';

/**
 * Browser lanes: several missions on one profile share its session (sign-ins, site data)
 * but each drives its own tabs, active tab and command queue on the desktop. The lane a
 * mission uses is derived here, from the mission behind its token, and never read from a
 * request: a caller that could name a lane could drive another mission's tabs.
 */
export type BrowserLaneMode = 'per-mission' | 'shared';

export const BROWSER_LANES_SETTING = 'TIMON_BROWSER_LANES';
/** The lane of the user's panel, and of every mission in `shared` mode. */
export const MAIN_BROWSER_LANE = 'main';

const laneModeSchema = z.enum(['per-mission', 'shared']);

export function browserLaneMode(): BrowserLaneMode {
  const parsed = laneModeSchema.safeParse(settingStr(BROWSER_LANES_SETTING));
  return parsed.success ? parsed.data : 'per-mission';
}

export const BROWSER_MAX_LANES_SETTING = 'TIMON_BROWSER_MAX_LANES';

/** How many lanes one profile may hold, the panel's included. The desktop enforces it and bounds it again. */
export function browserMaxLanes(): number {
  return settingInt(BROWSER_MAX_LANES_SETTING);
}

/**
 * Hashed so the value always fits the desktop's lane format (lower-case, at most 128
 * characters) whatever a mission id looks like, and can never collide with `main`.
 */
export function missionLaneId(missionId: string): string {
  return `m-${createHash('sha256').update(`mission:${missionId}`).digest('hex').slice(0, 32)}`;
}

export type OpenLane = { profileId: string; laneId: string };

/** The lanes this daemon opened, by mission, so a finished mission's lane is closed with it. */
export function missionLanes() {
  const open = new Map<string, OpenLane>();
  return {
    get: (missionId: string): OpenLane | undefined => open.get(missionId),
    remember: (missionId: string, lane: OpenLane): void => { open.set(missionId, lane); },
    forget: (missionId: string): OpenLane | undefined => {
      const lane = open.get(missionId);
      open.delete(missionId);
      return lane;
    },
    /** The mission behind a lane, to name its agent in the owner's panel. */
    missionOf: (profileId: string, laneId: string): string | undefined => {
      for (const [missionId, lane] of open) if (lane.profileId === profileId && lane.laneId === laneId) return missionId;
      return undefined;
    },
  };
}
