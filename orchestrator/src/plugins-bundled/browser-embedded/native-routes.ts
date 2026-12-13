import { scopedDb } from '../../users/scoped-db.js';
import type { Request, Router } from 'express';
import { z } from 'zod';
import { dbApi, type DbViewer } from '../../db.js';
import { loadConfig } from '../../agent-config.js';
import { isValidAgentName, normalizeAgentName } from '../../agent-name.js';
import { resolveBrowserProject } from '../../browser-project.js';
import { createBrowserProfile, getBrowserProfile, listBrowserProfiles, resolveBrowserProfile, resolveMissionBrowserProfile, type BrowserProfile } from '../../browser-profiles.js';
import { requireAuth, viewerFromRequest, isPersonAuth } from '../../users/identity.js';
import { browserErrorBody, callNativeBrowser, chromeMissingError, nativeBrowserCapabilities, NativeBrowserError } from '../../native-browser-provider.js';
import { detectChromeBinary, type ChromeDetection } from '../../host/chrome-binary.js';
import { settingStr } from '../../settings.js';
import { browserControls, type BrowserActor } from '../../native-browser-control.js';
import { fillBrowserCredential, fillRequestedCredential, isRequestedCredentialId, listBrowserCredentials, listRequestedCredentials,
  saveBrowserCredentialFromPage } from '../../browser-credentials.js';
import { registerBrowserCredentialRoutes } from './credential-routes.js';
import { conversionBrowserCommand, conversionBrowserRefusal, conversionMissionOf } from '../../users/conversion-mission.js';
import { noteCollectedBrowserRecording, saveBrowserRecording, stopBrowserRecording, type BrowserRecordingMetadata, type BrowserRecordingOrigin } from '../../browser-recordings.js';
import { annotationStateOf, picksOf, saveBrowserAnnotations, type BrowserAnnotationOrigin } from '../../browser-annotations.js';
import { apiError, type ApiErrorBody } from '../../api-error.js';
import { browserUnavailableRefusal } from '../../built-in-browser.js';
import { browserLaneMode, browserMaxLanes, MAIN_BROWSER_LANE, missionLaneId, missionLanes, type BrowserLaneMode } from '../../native-browser-lanes.js';
import { bus, type BusEvent } from '../../bus.js';

// `annotateHighlight` shows a stored selector again: a rectangle comes back, never the page's words.
// `annotateUnpin` drops the desktop bubble's pins of annotations sent or deleted elsewhere (TODO #481).
// `annotatePins` reports where the PWA's pins' elements are now (TODO #491): rectangles, never words.
const annotationCommands = ['annotateStart', 'annotateStop', 'annotatePick', 'annotateCollect', 'annotateHighlight', 'annotateUnpin', 'annotatePins'] as const;
const commands = new Set(['start', 'status', 'stop', 'navigate', 'back', 'forward', 'reload', 'resize', 'input',
  'screenshot', 'newTab', 'activateTab', 'closeTab', 'evaluate', 'presentation', 'claimControl', 'releaseControl',
  'dialogRespond', 'permissionRespond', 'audio', 'clipboardRead', 'clipboardPaste', 'contextMenuDismiss',
  'fileUploadBegin', 'fileUploadChunk', 'fileUploadCommit', 'fileUploadCancel',
  'downloadRead', 'downloadCancel', 'downloadDelete', 'listCredentials', 'fillCredential', 'saveCredentialFromPage',
  'mediaStart', 'mediaOffer', 'mediaRead', 'mediaStop', 'mediaRenew',
  'consoleList', 'consoleGet', 'networkList', 'networkGet', 'emulate', 'performanceStart', 'performanceStop',
  'chromeSigninStart', 'chromeSigninStatus', 'chromeSigninFinish', 'chromeSigninCancel',
  'recordStart', 'recordStop', 'recordStatus', ...annotationCommands]);
const reads = new Set(['start', 'status', 'screenshot', 'listCredentials', 'downloadRead',
  'consoleList', 'consoleGet', 'networkList', 'networkGet', 'chromeSigninStatus', 'recordStatus']);
const mediaCommands = new Set(['mediaStart', 'mediaOffer', 'mediaRead', 'mediaStop', 'mediaRenew']);
// Signing in is the user's act: an agent is never handed the window where a password is typed.
const humanOnly = new Set(['presentation', 'claimControl', 'releaseControl', 'permissionRespond', 'audio', 'saveCredentialFromPage',
  'chromeSigninStart', 'chromeSigninStatus', 'chromeSigninFinish', 'chromeSigninCancel', ...mediaCommands,
  // Recording is the user showing a flow: an agent neither starts it nor collects what was typed.
  'recordStart', 'recordStop',
  // Annotating is the user pointing at the page: an agent's input would make a pick they never made (TODO #468).
  ...annotationCommands]);
// What the profile's owner alone may do, like its saved passwords.
const ownerOnly = new Set(['listCredentials', 'fillCredential', 'saveCredentialFromPage', 'recordStart', 'recordStop', ...annotationCommands]);
/**
 * What the profile's owner may do in a mission's lane from the panel: watch it and lend a hand.
 * The rest (starting the profile, passwords, recording, annotating, streaming) stays on `main`.
 * `app/src/lib/native-browser.ts` repeats this list.
 */
const ownerLaneCommands = new Set(['status', 'screenshot', 'presentation', 'claimControl', 'releaseControl',
  'navigate', 'back', 'forward', 'reload', 'resize', 'input', 'newTab', 'activateTab', 'closeTab',
  'dialogRespond', 'permissionRespond', 'contextMenuDismiss', 'clipboardRead', 'clipboardPaste', 'audio',
  'fileUploadBegin', 'fileUploadChunk', 'fileUploadCommit', 'fileUploadCancel']);
/** The lanes a person may name: the main lane, or one the daemon derived for a mission. */
const ownerLaneId = /^(?:main|m-[a-f0-9]{32})$/;

/**
 * Who the desktop sees behind a command. It trusts `commandActor: 'human'` to let a command
 * through while the user records (TODO #461), so the value is the daemon's, from the
 * authentication, never the caller's: a person's session is human, anything else is an agent.
 */
export function commandActorOf(req: Request): 'human' | 'agent' {
  return isPersonAuth(req.auth) ? 'human' : 'agent';
}

export function recordingOriginOf(req: Request): BrowserRecordingOrigin {
  if (isPersonAuth(req.auth)) return { kind: 'user', id: req.auth.user?.id ?? null };
  if (req.auth?.missionId) return { kind: 'agent', id: scopedDb(viewerFromRequest(req)).getMission(req.auth.missionId)?.agent_name ?? null };
  return { kind: 'system', id: null };
}

/** For the parity test with the desktop's recording rules. */
/** The page a Chrome sign-in window opens on: it becomes a command-line argument of the launched browser. */
const chromeSigninUrl = z.string().max(16_384).refine((value) => {
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
}).optional();

export const NATIVE_COMMAND_SETS = Object.freeze({ commands, reads, humanOnly, ownerOnly, ownerLaneCommands });

function operatorOnly(req: Request): void {
  if (!req.auth || req.auth.kind === 'api-token') throw new NativeBrowserError(apiError('browser_sign_in_required', 'This operation requires a signed-in user.'), 403);
}

function missionProfile(req: Request): BrowserProfile {
  if (req.auth?.kind !== 'api-token' || !req.auth.missionId) {
    throw new NativeBrowserError(apiError('browser_mission_token_required', 'A mission-bound token is required to use the agent browser.'), 403);
  }
  const mission = scopedDb(viewerFromRequest(req)).getMission(req.auth.missionId);
  if (!mission || !mission.browser_profile_resolved || !mission.browser_profile_id) {
    throw new NativeBrowserError(apiError('browser_mission_no_profile', 'No browser profile is authorized for this mission.'), 403);
  }
  const profile = getBrowserProfile(mission.browser_profile_id);
  if (!profile || profile.owner_user_id !== mission.owner_user_id) throw new NativeBrowserError(apiError('browser_profile_unavailable', 'Browser profile is unavailable.'), 403);
  const run = mission.workflow_run_id ? dbApi.getWorkflowRun(mission.workflow_run_id) : undefined;
  const workflowSlug = run ? dbApi.getWorkflow(run.workflow_id)?.slug : undefined;
  const authorized = resolveMissionBrowserProfile(mission, { workflowSlug });
  if (!authorized) throw new NativeBrowserError(apiError('browser_access_disabled', 'Browser access is disabled.'), 403);
  return authorized;
}

/** Whose sign-ins a profile holds, as the panel names it: a superadmin lists every account's profiles. */
export type BrowserProfileOwner = { kind: 'you' | 'user' | 'plugin' | 'system'; name: string | null };

export function browserProfileOwner(profile: BrowserProfile, viewer: DbViewer | null): BrowserProfileOwner {
  const owner = profile.owner_user_id;
  if (owner === (viewer?.id ?? null)) return { kind: 'you', name: null };
  if (owner === null) return { kind: 'system', name: null };
  if (owner.startsWith('plugin:')) return { kind: 'plugin', name: owner.slice('plugin:'.length) || null };
  return { kind: 'user', name: dbApi.getUserById(owner)?.name ?? null };
}

function withOwner(profile: BrowserProfile, viewer: DbViewer | null): BrowserProfile & { owner: BrowserProfileOwner } {
  return { ...profile, owner: browserProfileOwner(profile, viewer) };
}

/** The viewer's own profile for an agent (its project, or the one asked), as the agent's next mission gets it. */
function agentProfile(req: Request, agentQuery: string | undefined): BrowserProfile | null {
  const agentName = agentQuery !== undefined ? normalizeAgentName(agentQuery) : undefined;
  if (agentName && !isValidAgentName(agentName)) throw new NativeBrowserError(apiError('browser_agent_invalid', 'Invalid agent.'));
  const cfg = agentName ? loadConfig(agentName) : undefined;
  const project = resolveBrowserProject({ agentProject: cfg?.project, agentCwd: cfg?.cwd,
    requested: typeof req.query.project === 'string' ? req.query.project : null });
  return resolveBrowserProfile({ ownerUserId: viewerFromRequest(req)?.id ?? null, agentName, project });
}

export type NativeBrowserRoutes = {
  /** Closes the browser lane a finished mission opened, if any. Never rejects. */
  endMission(missionId: string): Promise<void>;
};

/** A finished mission's tabs go with it: its lane is closed on `mission_complete`. */
export function watchMissionBrowserLanes(routes: NativeBrowserRoutes): () => void {
  const onEvent = (ev: BusEvent): void => {
    if (ev.kind === 'mission_complete') void routes.endMission(ev.missionId);
  };
  bus.on('event', onEvent);
  return () => { bus.off('event', onEvent); };
}

/** Dependencies are injected in HTTP tests; production never accepts a caller-selected endpoint. */
export function registerNativeBrowserRoutes(app: Router, deps: {
  call?: typeof callNativeBrowser;
  capabilities?: typeof nativeBrowserCapabilities;
  detectChrome?: () => ChromeDetection;
  /** Why no provider answers, coded: the server's browser host, or the desktop app (`built-in-browser.ts`). */
  unavailable?: () => Promise<ApiErrorBody>;
  /** The TIMON_BROWSER_LANES setting by default. */
  laneMode?: () => BrowserLaneMode;
  /** The TIMON_BROWSER_MAX_LANES setting by default. */
  maxLanes?: () => number;
} = {}): NativeBrowserRoutes {
  const call = deps.call ?? callNativeBrowser;
  const laneMode = deps.laneMode ?? browserLaneMode;
  const maxLanes = deps.maxLanes ?? browserMaxLanes;
  const unavailable = deps.unavailable ?? (() => browserUnavailableRefusal());
  // The provider layer only knows that nobody answered; this one says who should have, and how to repair it.
  const explained = async (body: ApiErrorBody): Promise<ApiErrorBody> => (body.code === 'browser_desktop_unavailable' ? unavailable() : body);
  // The TIMON_CHROME_PATH setting (environment first, then the settings table) pins the browser.
  const detectChrome = deps.detectChrome ?? (() => detectChromeBinary({ env: { ...process.env, TIMON_CHROME_PATH: settingStr('TIMON_CHROME_PATH') } }));
  const controls = browserControls();
  const profileForRequest = (req: Request, profileId: string): BrowserProfile => {
    const profile = req.auth?.kind === 'api-token' ? missionProfile(req) : getBrowserProfile(profileId, viewerFromRequest(req));
    if (!profile || profile.id !== profileId) throw new NativeBrowserError(apiError('browser_profile_not_found', 'Browser profile not found.'), 404);
    return profile;
  };
  registerBrowserCredentialRoutes(app, { profileForRequest });
  // Keyed by `profile:lane`: a slow page in one mission's lane does not hold up another's.
  const queues = new Map<string, Promise<unknown>>();
  const serial = async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const pending = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    queues.set(key, pending);
    try { return await pending; } finally { if (queues.get(key) === pending) queues.delete(key); }
  };
  const lanes = missionLanes();
  const opening = new Map<string, Promise<unknown>>();
  /** The lane of the mission behind the token; null for a person, or for every mission in `shared` mode. */
  const laneOf = (req: Request): string | null => (req.auth?.kind === 'api-token' && req.auth.missionId && laneMode() === 'per-mission'
    ? missionLaneId(req.auth.missionId) : null);
  /**
   * Opens the mission's lane, starting the profile first (a no-op when it runs). Sent again
   * on every `start`: the desktop answers an open lane with its status, and reopens one it
   * reclaimed after inactivity or lost when the profile stopped.
   */
  const openLane = (profile: BrowserProfile, missionId: string, laneId: string): Promise<unknown> => {
    const pending = opening.get(missionId);
    if (pending) return pending;
    const work = (async () => {
      await call(profile.id, { action: 'start', commandActor: 'agent' });
      const result = await call(profile.id, { action: 'laneOpen', laneId, maxLanes: maxLanes(), commandActor: 'agent' });
      lanes.remember(missionId, { profileId: profile.id, laneId });
      return result;
    })();
    opening.set(missionId, work);
    void work.finally(() => { if (opening.get(missionId) === work) opening.delete(missionId); }).catch(() => {});
    return work;
  };
  const endMission = async (missionId: string): Promise<void> => {
    await opening.get(missionId)?.catch(() => {});
    const lane = lanes.forget(missionId);
    if (!lane) return;
    // Not queued: the desktop closes a lane at once and refuses the commands still waiting in it.
    await call(lane.profileId, { action: 'laneClose', laneId: lane.laneId, commandActor: 'agent' }).catch((error: unknown) => {
      console.warn(`[browser] the browser lane of mission ${missionId.slice(0, 8)} was not closed: ${browserErrorBody(error).error}`);
    });
  };
  const actorOf = (req: Request): BrowserActor => {
    if (req.auth?.missionId) return { id: `mission:${req.auth.missionId}`, kind: 'agent' };
    const clientId = req.body?.clientId;
    if (typeof clientId !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(clientId)) {
      throw new NativeBrowserError(apiError('browser_client_id_required', 'A browser client identifier is required for control.'));
    }
    return { id: `user:${viewerFromRequest(req)?.id ?? 'operator'}:${clientId}`, kind: 'human' };
  };
  const isOwner = (req: Request, profile: BrowserProfile): boolean =>
    isPersonAuth(req.auth) && profile.owner_user_id === (req.auth.user?.id ?? null);
  /**
   * The lane a person's panel watches: `null` for the main lane. Only the profile's owner may
   * name another, and only one the daemon derived for a mission. A token's value is never read:
   * a mission's lane comes from the token alone.
   */
  const watchedLane = (req: Request, profile: BrowserProfile, action: string): string | null => {
    const requested: unknown = req.body?.laneId;
    if (requested === undefined || requested === null || requested === MAIN_BROWSER_LANE || !isPersonAuth(req.auth)) return null;
    if (!isOwner(req, profile)) throw new NativeBrowserError(apiError('browser_lane_owner_only', 'Only the owner of this browser profile can watch an agent\'s tabs.'), 403);
    if (typeof requested !== 'string' || !ownerLaneId.test(requested)) throw new NativeBrowserError(apiError('browser_lane_invalid', 'Invalid browser lane.'));
    if (!ownerLaneCommands.has(action)) throw new NativeBrowserError(apiError('browser_lane_main_only', 'This browser operation is only available on your own tabs.'));
    return requested;
  };
  /**
   * Names the agent behind each lane for the profile's owner, and drops the list for anyone else:
   * a mission never learns which sites the others have open.
   */
  const shapeLanes = (req: Request, profile: BrowserProfile, result: unknown): unknown => {
    if (!result || typeof result !== 'object' || !('lanes' in result)) return result;
    const { lanes: listed, ...rest } = result as Record<string, unknown>;
    if (!isOwner(req, profile) || !Array.isArray(listed)) return rest;
    const db = scopedDb(viewerFromRequest(req));
    return { ...rest, lanes: listed.flatMap((lane: unknown) => {
      if (!lane || typeof lane !== 'object') return [];
      const { id, tabCount, origins } = lane as Record<string, unknown>;
      if (typeof id !== 'string') return [];
      const missionId = id === MAIN_BROWSER_LANE ? undefined : lanes.missionOf(profile.id, id);
      const agent = missionId ? db.getMission(missionId)?.agent_name ?? null : null;
      return [{ id, tabCount: typeof tabCount === 'number' ? tabCount : 0,
        origins: Array.isArray(origins) ? origins.filter((origin): origin is string => typeof origin === 'string') : [], agent }];
    }) };
  };
  const runCommand = async (req: Request, profile: BrowserProfile): Promise<unknown> => shapeLanes(req, profile, await runLaneCommand(req, profile));
  const runLaneCommand = async (req: Request, profile: BrowserProfile): Promise<unknown> => {
    const action = req.body?.action;
    if (typeof action !== 'string' || !commands.has(action)) throw new NativeBrowserError(apiError('browser_command_unknown', 'Unknown browser command.'));
    if (req.auth?.kind === 'api-token' && humanOnly.has(action)) {
      throw new NativeBrowserError(apiError('browser_command_user_only', 'This browser operation is reserved for the user.'), 403);
    }
    if (ownerOnly.has(action)
      && req.auth?.kind !== 'api-token' && (!isPersonAuth(req.auth) || profile.owner_user_id !== req.auth.user?.id)) {
      throw new NativeBrowserError(apiError('browser_profile_not_found', 'Browser profile not found.'), 404);
    }
    // A mission also sees the values its own user typed for a page (`secret_request`); a human never does.
    if (action === 'listCredentials') {
      const requested = req.auth?.kind === 'api-token' ? listRequestedCredentials(req.auth.missionId) : [];
      return { credentials: [...listBrowserCredentials(profile), ...requested] };
    }
    let actor: BrowserActor | null = null;
    if (!reads.has(action) || req.auth?.missionId || req.body?.clientId) actor = actorOf(req);
    const command = { ...req.body, action } as Record<string, unknown>;
    delete command.clientId;
    delete command.profileId;
    delete command.mediaActor;
    command.commandActor = commandActorOf(req);
    // The binary the desktop launches is named here, by the daemon, and by nobody else.
    delete command.executable;
    if (action === 'chromeSigninStart') {
      if (!chromeSigninUrl.safeParse(command.url).success) throw new NativeBrowserError(apiError('browser_signin_url_invalid', 'The sign-in page must be an http or https address.'), 400);
      const detection = detectChrome();
      if (!detection.found) throw new NativeBrowserError(chromeMissingError(detection.reason), 409);
      command.executable = detection.binary.path;
    }
    // The lane is the daemon's, from the token, like the profile: a caller's value is never read.
    delete command.laneId;
    const lane = laneOf(req);
    const watched = lane ? null : watchedLane(req, profile, action);
    if (watched) command.laneId = watched;
    const target = lane ?? watched ?? MAIN_BROWSER_LANE;
    const queue = `${profile.id}:${target}`;
    // One human controller per lane: watching an agent's tabs leaves the user's own to their other device.
    const lease = `${profile.id}:${target}`;
    const revokeTarget = target === MAIN_BROWSER_LANE ? {} : { laneId: target };
    if (lane) {
      const missionId = req.auth!.missionId!;
      // `start` and `stop` act on the profile's main lane: for a mission, they open and close its own.
      if (action === 'start') {
        const opened = await openLane(profile, missionId, lane);
        return { ...(opened as Record<string, unknown>), control: controls.status(lease, actor) };
      }
      if (action === 'stop') {
        lanes.forget(missionId);
        const closed = await call(profile.id, { action: 'laneClose', laneId: lane, commandActor: 'agent' });
        return { ...(closed as Record<string, unknown>), control: controls.status(lease, actor) };
      }
      // The recording belongs to the profile, on the main lane; everything else to the mission's.
      if (action !== 'recordStatus') {
        if (lanes.get(missionId)?.profileId !== profile.id) await openLane(profile, missionId, lane);
        command.laneId = lane;
      }
    }
    // The credential helpers send their own commands (the page check, the fill): into the same lane.
    const laneCall: typeof call = (id, sent, options) => call(id, command.laneId ? { ...sent, laneId: command.laneId } : sent, options);
    if (mediaCommands.has(action)) {
      return call(profile.id, { ...command, mediaActor: actor!.id });
    }
    // Agents never take the control lease: the user and the agent drive the same
    // browser together, each command going through the per-profile queue. The lease
    // only arbitrates between several human clients (a desktop and a phone).
    const human = actor?.kind === 'human';
    // A page can be waiting inside another command for its dialog answer.
    // The established controller must be able to respond without waiting for that queue.
    if (['dialogRespond', 'permissionRespond'].includes(action) && (!human || controls.status(lease, actor).holder === 'you')) {
      if (human) controls.renew(lease, actor!);
      const result = await call(profile.id, command);
      return result && typeof result === 'object' && 'running' in result
        ? { ...result, control: controls.status(lease, actor) } : result;
    }
    if (reads.has(action)) {
      if (human) controls.renew(lease, actor!);
      const result = await call(profile.id, command);
      if (action === 'status' || action === 'start') return { ...(result as Record<string, unknown>), control: controls.status(lease, actor) };
      return result;
    }
    return serial(queue, async () => {
      if (action === 'releaseControl') {
        controls.release(lease, actor!);
        await call(profile.id, { action: 'revokePresentation', ...revokeTarget });
        return { control: controls.status(lease, actor) };
      }
      if (human) {
        const changed = controls.acquire(lease, actor!, action === 'claimControl');
        if (changed) await call(profile.id, { action: 'revokePresentation', ...revokeTarget });
      }
      if (action === 'claimControl') return { control: controls.status(lease, actor) };
      // Plaintext is read only inside these helpers. Caller-provided secrets or
      // scripts never cross this public command boundary into the provider.
      if (action === 'fillCredential' && isRequestedCredentialId(req.body?.credentialId)) {
        // Bound to the mission behind the token: a person's session has no such value.
        if (req.auth?.kind !== 'api-token') throw new NativeBrowserError(apiError('browser_credential_not_found', 'Browser credential not found.'), 404);
        return fillRequestedCredential(profile, req.auth.missionId, req.body?.credentialId, laneCall);
      }
      if (action === 'fillCredential') return fillBrowserCredential(profile, req.body?.credentialId, laneCall, commandActorOf(req));
      if (action === 'saveCredentialFromPage') return saveBrowserCredentialFromPage(profile, req.body?.label, laneCall, commandActorOf(req));
      // What was recorded leaves the desktop for the sealed store only, never in a response.
      if (action === 'recordStop') return stopBrowserRecording(profile, () => call(profile.id, command), recordingOriginOf(req));
      // What was pointed at leaves the desktop for the sealed store only, like a recording.
      if (action === 'annotateStop' || action === 'annotateCollect' || action === 'annotatePick') {
        const result = await call(profile.id, command);
        if (action === 'annotatePick' && command.preview === true) return { hover: (result as { hover?: unknown } | null)?.hover ?? null };
        const saved = saveBrowserAnnotations(profile, picksOf(result), recordingOriginOf(req));
        const answer = { annotations: saved.annotations, refused: saved.refused, thumbnailsDropped: saved.thumbnailsDropped };
        if (action === 'annotatePick') return answer;
        const { annotation: _annotation, ...rest } = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
        return { ...rest, annotation: annotationStateOf(result), ...answer,
          ...('running' in rest ? { control: controls.status(lease, actor) } : {}) };
      }
      if (action === 'stop') await collectPendingAnnotations(profile);
      if (action === 'stop' && command.commandActor !== 'human') await collectFinishedRecording(profile, req);
      const result = await call(profile.id, command);
      if (action === 'stop' && result && typeof result === 'object' && 'recordingResult' in result) {
        const { recordingResult, ...rest } = result as Record<string, unknown>;
        const saved = recordingResult ? saveBrowserRecording(profile, recordingResult, recordingOriginOf(req)) : null;
        return { ...rest, ...(saved ? { recordingSaved: { id: saved.id } } : {}), control: controls.status(lease, actor) };
      }
      return result && typeof result === 'object' && 'running' in result
        ? { ...result, control: controls.status(lease, actor) } : result;
    });
  };
  /**
   * An agent stopping the browser after the recording ended on its own (idle, step limit): the
   * desktop only hands the steps to a human command, so the daemon collects them first, into the
   * sealed store. The agent gets nothing of them.
   */
  const collectFinishedRecording = async (profile: BrowserProfile, req: Request): Promise<BrowserRecordingMetadata | null> => {
    const state = await call(profile.id, { action: 'recordStatus', commandActor: 'agent' }).catch(() => null) as { recording?: { active?: unknown; stoppedReason?: unknown } } | null;
    if (!state?.recording || state.recording.active !== false || !state.recording.stoppedReason) return null;
    const stopped = await call(profile.id, { action: 'recordStop', commandActor: 'human' }).catch(() => null) as { recording?: unknown } | null;
    if (!stopped?.recording) return null;
    const saved = saveBrowserRecording(profile, stopped.recording, recordingOriginOf(req));
    noteCollectedBrowserRecording(saved);
    return saved;
  };
  /**
   * Stopping the browser drops the picks still waiting on the desktop (the user's, or an agent's
   * stop after the annotate mode ended on its own): the daemon collects them first, into the
   * owner's sealed store. Whoever asked for the stop gets nothing of them.
   */
  const collectPendingAnnotations = async (profile: BrowserProfile): Promise<void> => {
    const collected = await call(profile.id, { action: 'annotateCollect', commandActor: 'human' }).catch(() => null);
    const picks = picksOf(collected);
    if (!picks.length) return;
    const origin: BrowserAnnotationOrigin = { kind: 'user', id: profile.owner_user_id };
    saveBrowserAnnotations(profile, picks, origin);
  };
  const handle = (operation: (req: Request) => unknown | Promise<unknown>) => async (req: Request, res: import('express').Response) => {
    if (!requireAuth(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await operation(req)); }
    catch (error) {
      res.status(error instanceof NativeBrowserError ? error.status : 400).json(await explained(browserErrorBody(error)));
    }
  };
  app.get('/api/native-browser/capabilities', handle(async () => {
    const capabilities = await (deps.capabilities ?? nativeBrowserCapabilities)(detectChrome);
    if (capabilities.available || !capabilities.refusal) return capabilities;
    const refusal = await explained(capabilities.refusal);
    return { ...capabilities, reason: refusal.error, refusal };
  }));
  app.get('/api/native-browser/profiles', handle((req) => {
    if (req.auth?.kind === 'api-token') return { profiles: [missionProfile(req)] };
    const viewer = viewerFromRequest(req);
    return { profiles: listBrowserProfiles(viewer).map((profile) => withOwner(profile, viewer)) };
  }));
  app.post('/api/native-browser/profiles', handle((req) => {
    operatorOnly(req);
    const { name, scope_kind, scope_ref, grants } = req.body ?? {};
    return { profile: createBrowserProfile({ name, scope_kind, scope_ref, grants }, viewerFromRequest(req)) };
  }));
  app.get('/api/native-browser/resolve', handle((req) => {
    if (req.auth?.kind === 'api-token') return { profile: missionProfile(req) };
    const viewer = viewerFromRequest(req);
    let agentQuery = typeof req.query.agent === 'string' ? req.query.agent : undefined;
    if (typeof req.query.mission === 'string') {
      const mission = scopedDb(viewer).getMission(req.query.mission);
      if (!mission) throw new NativeBrowserError(apiError('mission_not_found', 'Mission not found.'), 404);
      // A superadmin reads every mission, a plugin's included, but its profile holds that owner's
      // sign-ins: the panel never binds to it in silence. It shows the viewer's own profile for the
      // same agent, and says why (TODO #1321).
      if (mission.owner_user_id === (viewer?.id ?? null)) {
        if (!mission.browser_profile_resolved || !mission.browser_profile_id) return { profile: null };
        const profile = getBrowserProfile(mission.browser_profile_id, viewer);
        if (!profile || profile.owner_user_id !== mission.owner_user_id) throw new NativeBrowserError(apiError('browser_profile_unavailable', 'Browser profile unavailable.'), 403);
        return { profile: withOwner(profile, viewer) };
      }
      agentQuery ??= mission.agent_name;
      const profile = agentProfile(req, agentQuery);
      return { profile: profile ? withOwner(profile, viewer) : null, missionForeign: true };
    }
    const profile = agentProfile(req, agentQuery);
    return { profile: profile ? withOwner(profile, viewer) : null };
  }));
  app.post('/api/native-browser/mission/command', handle(async (req) => {
    const profile = missionProfile(req);
    const conversion = conversionMissionOf(req);
    const refusal = conversion ? conversionBrowserRefusal(conversion, req.body) : null;
    if (refusal) throw new NativeBrowserError(refusal, 403);
    if (conversion) req.body = conversionBrowserCommand(req.body);
    return { result: await runCommand(req, profile) };
  }));
  app.post('/api/native-browser/:profileId/command', handle(async (req) => {
    const profileId = String(req.params.profileId);
    const profile = profileForRequest(req, profileId);
    return { result: await runCommand(req, profile) };
  }));
  return { endMission };
}
