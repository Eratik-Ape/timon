// @ts-check
/**
 * The ACP agents Timon ships, as DATA (`docs/PROVIDERS-SDK.md` § 7.1, § 10.2): what used to be
 * a closed table in the core (`AGENTS` in `dialects/acp.ts`, `ADVICE` in `acp/auth.ts`) is a row
 * per agent here. The protocol — transport, session driver, event mapper, permissions through the
 * Allow/Deny card and the classifier, the model probe — is the daemon's, supplied through
 * `ctx.provider.runtime.acp`; an agent's quirk is a field of its row, never a branch.
 *
 * One provider per agent, and its id is the profile's: the folders an agent signs in to and the
 * program it runs are declared by that provider, so two agents on one dialect would share one
 * declaration of them. The profiles themselves (`opencode`, `hermes`, `antigravity`: models,
 * `requiredBinary`, `envFrom`) are in `profiles.js`. Pi left this table for its own plugin (`provider-pi`, driven
 * over Pi's RPC mode, no `pi-acp` adapter). Each agent's `binary` and `credentialDirs` are its
 * entry of the manifest's `timon.provider.backends` (`manifest.js`), the one place they are
 * written: the daemon reads it before this plugin runs (the doctor, the binary search, the mission
 * mask), and why its values are what they are is in `profiles.js`.
 *
 * @typedef {import('@timon-ai/sdk/provider').AcpAgentSpec} AcpAgentSpec
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { manifestBackend } from './manifest.js';
import { oneShotOverlay } from './opencode-config.js';
import { agyDataDir, createAntigravityUsage } from './antigravity-usage.js';

const OPENCODE = manifestBackend('opencode');
const HERMES = manifestBackend('hermes');
const ANTIGRAVITY = manifestBackend('antigravity');

/** Said after Hermes' sign-in command: `hermes-acp` is not a way to sign in. */
const HERMES_ACP_NOTE = 'do not start `hermes-acp` yourself: Timon starts it, and run by hand it opens nothing and only waits';

/**
 * The sign-in Timon runs Antigravity on: a personal Google account (`oauth-personal`, the Free, Pro
 * and Ultra plans). The other methods `agy` announces are billed by the token (`gemini-api-key`,
 * `agent-platform`) or tie it to an organisation's project (`oauth-business`), and Timon runs CLI
 * subscriptions only.
 */
/**
 * Where `agy` reads its sign-in when Timon starts it. `agy` keeps it in the system keychain, the one a person
 * signs in to by running `agy` once in a terminal, and reads its own folder too
 * (`~/.gemini/antigravity-cli/antigravity-oauth-token`, mode 0600, written when the keychain cannot be reached;
 * its log says `ChainedAuth`, verified on 1.5.25). So a launch inherits the session bus, and `agy` finds the
 * sign-in the person already has. On Linux the keychain is the Secret Service, reached over the D-Bus session
 * bus, a Unix socket: when THIS launch's fence refuses Unix sockets (`spawn.unixSocketsDenied`), the bus is out
 * of reach, and `agy` is pointed at none (`disabled:` is no transport D-Bus knows) so that it goes straight to
 * its folder, which this provider declares (`credentialDirs`): writable by an Antigravity mission, masked from the
 * others. The provider page's `systemKeychain` switch has the fence open Unix sockets to Antigravity's launches
 * (`index.js`), which then keep the bus. macOS keeps the keychain, which its fence leaves reachable; Windows has
 * no such bus.
 *
 * @param {NodeJS.Platform} platform
 * @param {boolean} unixSocketsDenied
 */
export function antigravityKeychainEnv(platform, unixSocketsDenied) {
  return platform === 'linux' && unixSocketsDenied ? { DBUS_SESSION_BUS_ADDRESS: 'disabled:' } : {};
}

/**
 * How a person signs `agy` in: run it once in a terminal and follow its sign-in. `agy acp --login`, which its
 * help lists, is not offered: on 1.5.25 it was seen starting the ACP server instead of signing in.
 */
export const ANTIGRAVITY_SIGN_IN = 'run `agy` once in a terminal on this machine and sign in with your personal Google account, then retry';

/**
 * Said instead when the launch's fence refused Unix sockets on Linux: signing in again would not help, since
 * `agy` keeps the sign-in in the keychain this launch cannot reach. It names the switch of the provider page
 * (`systemKeychain`) and the mode that lifts the refusal, as the screens show them.
 */
export const ANTIGRAVITY_SIGN_IN_SOCKETS_DENIED = 'Timon\'s file protection keeps Antigravity from reading your sign-in in the system keychain: '
  + 'turn on "Let Antigravity use the system keychain" on the Antigravity page (Settings → AI models → Providers), '
  + 'or run the agent in Bypass permissions, then retry. If you never signed in, run `agy` once in a terminal on this machine first';

/**
 * Emptied in the agent's environment, over the vault and the daemon's own (`secrets.inheritEnv`):
 * the two switches that move `agy` off the Google sign-in onto per-token billing. Verified on 1.5.9:
 * `AGY_ADC_AUTH=1` makes it sign in with Application Default Credentials (Agent Platform), and an
 * empty value keeps the Google sign-in; `GEMINI_API_KEY` is read once its own settings select the
 * API key, and an empty one falls back to the saved sign-in (its 1.5.9 release notes).
 */
const ANTIGRAVITY_BILLED_SWITCHES = Object.freeze({ AGY_ADC_AUTH: '', GEMINI_API_KEY: '' });

/**
 * What an `agy` Timon starts gets: the billing switches emptied and, when its launch's fence refuses Unix
 * sockets, the keychain's bus switched off. The quota reading runs unfenced (`antigravity-usage.js`).
 *
 * @param {boolean} unixSocketsDenied
 */
function antigravityEnv(unixSocketsDenied) {
  return { ...ANTIGRAVITY_BILLED_SWITCHES, ...antigravityKeychainEnv(process.platform, unixSocketsDenied) };
}

/**
 * What opencode may do in a daemon one-shot (summary, title, memory pass): it decides its tool uses
 * alone, so the one-shot's refusal of every permission request never reaches it. Everything is
 * denied, then the read-only trio re-allowed: a list of denials let through every tool it did not
 * name, the MCP servers of the project's `opencode.json` first (verified on 1.18.33 with a real
 * session: `<server>_<tool>` was offered to the model). opencode keeps the LAST rule that matches,
 * so `*` comes first. `read` keeps opencode's own `.env` guard, made a refusal; `invalid` is where
 * opencode routes a malformed call, it runs nothing.
 */
const OPENCODE_ONE_SHOT_PERMISSION = Object.freeze({
  '*': 'deny',
  invalid: 'allow',
  read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.env.example': 'allow' },
  glob: 'allow',
  grep: 'allow',
});

/**
 * Our agent's name is drawn at load. `OPENCODE_CONFIG_CONTENT` is merged over the user's own
 * opencode files (the project's were read too until TODO #587), and an agent's `permission` in
 * such a file wins over the top level (verified on 1.18.33, `opencode debug agent build`): hence an
 * agent of our own, made the default one, the ACP session starting in the default agent's mode.
 * Under a fixed name, a project file declaring the same agent kept its keys ahead of ours in the
 * merge, and a `"*": "allow"` there reopened `bash` (verified with a real session). A file cannot
 * name an agent it cannot predict.
 */
const OPENCODE_ONE_SHOT_AGENT = `timon-one-shot-${randomBytes(6).toString('hex')}`;

/**
 * Built at each one-shot launch: the project's files are not read (`OPENCODE_DISABLE_PROJECT_CONFIG`),
 * so what they said about the model is put back here, with the user's global MCP servers switched off
 * (`opencode-config.js`). The confinement comes last: nothing carried can name its keys.
 * @param {string} cwd
 */
function opencodeOneShotConfig(cwd) {
  return JSON.stringify({
    ...oneShotOverlay(cwd),
    permission: OPENCODE_ONE_SHOT_PERMISSION,
    default_agent: OPENCODE_ONE_SHOT_AGENT,
    agent: {
      [OPENCODE_ONE_SHOT_AGENT]: {
        mode: 'primary',
        description: 'Timon one-shot prompt: answers from the prompt alone, runs nothing.',
        permission: OPENCODE_ONE_SHOT_PERMISSION,
      },
    },
  });
}

/**
 * The method `agy` announces for a personal Google account: it only names the sign-in sentence.
 *
 * Never sent as `authenticate`. `agy` loads a saved sign-in by itself at start (its log:
 * `ChainedAuth: authenticated via keyring`), so `session/new` succeeds without it; `authenticate
 * oauth-personal` is reached only when nothing is saved, and then it opens the Google sign-in page in the
 * person's browser and listens on a local port for the redirect (`Opening browser for ACP sign-in`,
 * verified on 1.5.9). A process Timon starts is stopped long before anyone finishes that page: the
 * redirect then lands on a closed port, and the quota gauge, retrying, opened a new page every minute.
 * Signing in stays the person's gesture, from a terminal (`ANTIGRAVITY_SIGN_IN`).
 */
const ANTIGRAVITY_AUTH_METHOD = 'oauth-personal';

/**
 * The weekly quota of each of the account's model groups, asked of `agy` itself
 * (`antigravity-usage.js`). `AcpAgentSpec` carries no usage hook, so the plugin adds this strategy to
 * the definition the runtime built for the row (`index.js`): the definition is the SDK's contract, the
 * row is only a shorthand for most of it.
 *
 * `gaugeOn`: the plugin's `quotaGauge` setting, switched from the Antigravity provider page. The
 * reading goes through an internal interface of `agy`, not one Google documents, so a person may turn
 * it off; then no `agy` is started for it and the gauge reads as a provider that reports no quota
 * (`null`), never as an error.
 *
 * @param {Pick<import('@timon-ai/sdk/provider').ProviderServices, 'binary' | 'runtime'>} services
 * @param {() => boolean} [gaugeOn]
 * @returns {import('@timon-ai/sdk/provider').UsageStrategy}
 */
export function antigravityUsage(services, gaugeOn = () => true) {
  return antigravityReadings(services, gaugeOn).usage;
}

/** The file `agy` keeps its sign-in in when it cannot reach the system keychain (`antigravityKeychainEnv`). */
export const ANTIGRAVITY_TOKEN_FILE = 'antigravity-oauth-token';

/**
 * Whether the person is signed in to `agy`, for the provider page and the backend picker
 * (`ProviderDeclarations.authStatus`). The token file answers at once when it exists, on any system. Where
 * there is none, `agy` keeps the sign-in in the system keychain (Windows' Credential Manager, macOS' keychain,
 * the Secret Service on Linux), which only `agy` reads: the quota reading then answers, since it opens a session
 * with the saved sign-in and meets `auth_required` without one. It shares the gauge's cache (one `agy` every 15
 * minutes at most) and its switch: with the gauge off no `agy` is started for this, and only an earlier reading
 * can tell. Unknown is a rejection, which the daemon reads as "cannot tell", never as signed out; it is marked
 * handled here, since a caller that only wants an immediate answer (the doctor) drops the promise.
 *
 * @param {{
 *   signedIn: (profile: undefined, options: { read: boolean }) => Promise<boolean | null>;
 *   readAllowed: () => boolean;
 *   platform?: NodeJS.Platform;
 *   exists?: (path: string) => boolean;
 * }} deps
 * @returns {(env: Readonly<Record<string, string>>) => import('@timon-ai/sdk/provider').ProviderAuthStatus | Promise<import('@timon-ai/sdk/provider').ProviderAuthStatus>}
 */
export function antigravityAuthStatus(deps) {
  const platform = deps.platform ?? process.platform;
  const exists = deps.exists ?? existsSync;
  const paths = platform === 'win32' ? win32 : posix;
  return (env) => {
    const path = paths.join(agyDataDir(env, platform), ANTIGRAVITY_TOKEN_FILE);
    if (exists(path)) return { ok: true, detail: 'agy keeps its sign-in in its own folder', signInCommand: null, path, source: 'file' };
    const answer = deps.signedIn(undefined, { read: deps.readAllowed() }).then((verdict) => {
      if (verdict === null) throw new Error('Antigravity sign-in unknown: no agy reading answered yet');
      return verdict
        ? { ok: true, detail: 'agy opened a session with the sign-in saved in the system keychain', signInCommand: null, path, source: null }
        : { ok: false, detail: 'agy has no saved sign-in', signInCommand: 'agy', path, source: null };
    });
    answer.catch(() => undefined);
    return answer;
  };
}

/**
 * The quota gauge and the sign-in check of Antigravity, over ONE quota reading: its cache spaces the `agy`
 * processes whoever asks.
 *
 * @param {Pick<import('@timon-ai/sdk/provider').ProviderServices, 'binary' | 'runtime'>} services
 * @param {() => boolean} [gaugeOn]
 */
export function antigravityReadings(services, gaugeOn = () => true) {
  const { getUsage, signedIn } = createAntigravityUsage({
    services,
    names: ANTIGRAVITY.binary?.names ?? [],
    env: antigravityEnv(false),
    signIn: ANTIGRAVITY_SIGN_IN,
  });
  /** @type {import('@timon-ai/sdk/provider').UsageStrategy} */
  const usage = {
    // `options.force`: a person's ↻, already spaced by the daemon's floor.
    probe: (profile, options) => (gaugeOn() ? getUsage(profile, { force: options?.force === true }) : Promise.resolve(null)),
  };
  return { usage, authStatus: antigravityAuthStatus({ signedIn, readAllowed: gaugeOn }) };
}

/**
 * The session mode each agent is switched to from the mission's permission mode (`AcpAgentSpec.sessionModes`),
 * by the ids it announces in `session/new`. A mode left out keeps the one the agent opened the session in, and
 * whatever the agent still asks about reaches the daemon's permission gate, which settles it by the mission's
 * mode. `dontAsk` is never mapped: its refusals are the gate's, an agent mode would only approve more.
 *
 * agy 1.5.21 announces `default` (asks before edits and commands), `accept-edits` (approves edits in the
 * workspace), `auto` (approves edits and safe commands, asks before irreversible actions) and `plan`, both as
 * `modes` and as a `mode` config option. It has no session mode that approves everything.
 *
 * `bypassPermissions` runs in `accept-edits`, with no process flag (decision of 06/12/2026, measured on agy
 * 1.5.25 the same day). agy's terminal sandbox only holds the commands agy approves on its own, which `auto`
 * does: there a DNS lookup answers `EAI_AGAIN` and `git commit` meets a read-only `.git`. In `default` and
 * `accept-edits`, every command, and every write outside the workspace (the home folder, `~/.gemini`), comes
 * up as `session/request_permission`, then runs outside that sandbox once approved (`git commit`, `curl`,
 * `git push` all went through). Reads and writes in the workspace never ask. So the gate sees every command:
 * in bypass it allows them without a card, and refuses what the agent's own `disallowed_tools` names
 * (`agentRulesVerdict`), as claude's `--disallowedTools` does. `--dangerously-skip-permissions` approved
 * everything inside agy, out of the gate's sight: it is passed only behind the provider page's `skipPermissions`
 * switch (`antigravityLaunchArgs`), off by default. A refusal ends agy's turn.
 *
 * No `auto` entry, and Timon's Auto is not offered for agy (`ACP_SUPPORTED_MODES`). Timon's Auto is the CLI's
 * own judge, and agy's review is not one Timon can stand behind: measured on agy 1.5.25 (05/12/2026, session
 * `auto`, no Timon fence), it let through on its own a write outside the workspace (a sibling folder and the
 * home folder, through its file tool), a push and a force-push to a local bare repository, `rm -rf` of a
 * sibling folder and a GET rerun outside its terminal sandbox, and sent up only a POST of a project file. What
 * it lets through never reaches the gate. An agent left on `auto` runs in `acceptEdits` (the core's
 * `AUTO_MODE_FALLBACK`), so every such action comes to the gate again.
 */
const ANTIGRAVITY_SESSION_MODES = Object.freeze({
  plan: 'plan',
  default: 'default',
  acceptEdits: 'accept-edits',
  bypassPermissions: 'accept-edits',
});

/**
 * The flag `agy acp --help` lists to approve every tool permission request without prompting (agy 1.5.25). Passed
 * only behind the provider page's `skipPermissions` switch, and only in `bypassPermissions`: agy then answers
 * its own requests, so Timon's gate no longer sees the commands and the agent's denied tools stop applying. The
 * mission fence (the OS-level isolation around the process) stays whatever this flag does.
 */
export const ANTIGRAVITY_SKIP_PERMISSIONS_FLAG = '--dangerously-skip-permissions';

/**
 * The arguments added to `agy acp` for one launch: the approve-everything flag when a person switched it on
 * and the agent is in Bypass permissions; nothing otherwise, a daemon one-shot included (it never approves its
 * own tools).
 *
 * @param {{ oneShot?: boolean, cfg: { permission_mode?: string } }} spawn
 * @param {boolean} skipOn the `skipPermissions` setting
 * @returns {string[]}
 */
export function antigravityLaunchArgs(spawn, skipOn) {
  return skipOn && spawn.oneShot !== true && spawn.cfg.permission_mode === 'bypassPermissions'
    ? [ANTIGRAVITY_SKIP_PERMISSIONS_FLAG]
    : [];
}

/**
 * The only permission modes each agent is run in (`PermissionStrategy.supportedModes`), added to its definition
 * by the plugin (`index.js`): an ACP row has no field for it. `auto` is listed only for an agent whose own judge
 * Timon puts behind it, and none here has one: an agent left on `auto` runs in `acceptEdits`, an unset mode
 * resolves the same way, and `dontAsk`, which none of them honours differently from `default`, runs in `plan`.
 *
 * @type {Readonly<Record<string, readonly import('@timon-ai/sdk/provider').PermissionMode[]>>}
 */
export const ACP_SUPPORTED_MODES = Object.freeze({
  antigravity: Object.freeze(['plan', 'default', 'acceptEdits', 'bypassPermissions']),
  hermes: Object.freeze(['plan', 'default', 'acceptEdits', 'bypassPermissions']),
  // opencode arbitrates its own tool uses, whatever the mode: none of them changes what it does, and Auto would
  // promise a judge it does not have. The rest stays, as the level the ceiling judges and the default lands on.
  opencode: Object.freeze(['plan', 'default', 'acceptEdits', 'bypassPermissions']),
});

/**
 * hermes-agent 0.22.5 announces edit modes only: `default` (asks before edits), `accept_edits` (approves
 * edits in the workspace and the temporary folder) and `dont_ask` (approves edits anywhere for the session);
 * sensitive paths always ask, commands are not covered. No plan mode: `plan` keeps `default`, and the gate
 * refuses what a plan must not do.
 *
 * No `auto` (`ACP_SUPPORTED_MODES`): Hermes' own guard (`approvals.mode: smart`) only judges dangerous
 * commands, never edits, and lives in the person's `~/.hermes/config.yaml`, not in a session mode Timon can
 * select. An agent left on `auto` runs in `acceptEdits`.
 *
 * Hermes keeps a session's mode across `session/resume`, so every mode Timon can resolve to is mapped: an agent
 * taken out of Accept edits or Bypass goes back to `default` instead of editing unasked in each mission that
 * reopens its session. `dontAsk` is NOT `dont_ask`: Timon's refuses what was not pre-approved, Hermes' allows
 * file edits; only Bypass, which allows everything, selects it.
 */
const HERMES_SESSION_MODES = Object.freeze({
  plan: 'default',
  default: 'default',
  dontAsk: 'default',
  acceptEdits: 'accept_edits',
  bypassPermissions: 'dont_ask',
});

/** @type {readonly AcpAgentSpec[]} */
export const ACP_AGENTS = Object.freeze([
  {
    // opencode 1.18.33 verified against the real agent.
    id: 'opencode',
    // A whole CLI whose `acp` subcommand speaks the protocol.
    args: ['acp'],
    // It refuses a write outside its working directory without asking: the agent arbitrates its own tool uses.
    permissionsByAgent: true,
    // A one-shot reads no file of the project: its MCP servers were started, its `.opencode/` plugins run (TODO #587).
    oneShotEnv: { OPENCODE_DISABLE_PROJECT_CONFIG: '1' },
    env: (spawn) => (spawn.oneShot ? { OPENCODE_CONFIG_CONTENT: opencodeOneShotConfig(spawn.cfg.cwd ?? process.cwd()) } : {}),
    // No `sessionModes`. opencode 1.19.5 announces a `mode` option, `build` and `plan`, which pick one of its
    // agents: switching would leave the agent a one-shot is confined to (a one-shot runs in `plan`), and
    // `build` may not be the person's `default_agent`. It arbitrates its own tool uses all the same.
    modelProbe: 'session-new',
    signIn: {
      byMethod: { 'opencode-login': 'run `opencode auth login` in a terminal on this machine, then retry' },
      fallback: 'run `opencode auth login` in a terminal on this machine, then retry',
    },
    binary: OPENCODE.binary,
    declares: { credentialDirs: OPENCODE.credentialDirs },
  },
  {
    // hermes-agent 0.21.0 verified against the real agent.
    id: 'hermes',
    // `hermes-acp` speaks the protocol as launched.
    args: [],
    permissionsByAgent: false,
    sessionModes: HERMES_SESSION_MODES,
    modelProbe: 'session-new',
    // `hermes-acp` is the stdio server Timon starts: run by hand it opens nothing and waits, which a
    // tester took for a sign-in stuck on a browser (TIM-0153). The sentence names the command that does sign in.
    signIn: {
      byMethod: {
        nous: `sign in to Nous with \`hermes portal\` in a terminal on this machine, then retry the mission (${HERMES_ACP_NOTE})`,
        'hermes-setup': `run \`hermes setup\` in a terminal on this machine, then retry the mission (${HERMES_ACP_NOTE})`,
      },
      fallback: `run \`hermes setup\` in a terminal on this machine, then retry the mission (${HERMES_ACP_NOTE})`,
    },
    // `hermes-acp` announces no `mcpCapabilities`, yet takes an `McpServerHttp` and connects with its headers
    // (hermes-agent 0.22.5, verified against a loopback HTTP server): it gets the user's remote servers.
    mcpHttp: 'always',
    binary: HERMES.binary,
    declares: { credentialDirs: HERMES.credentialDirs },
  },
  {
    // Google Antigravity CLI (`agy`) 1.5.9 verified against the real agent: a stdio MCP server handed in
    // `session/new` is started and its tool called; a session is found again by `session/resume` and by
    // `session/load` after the process died.
    id: 'antigravity',
    // A whole CLI whose `acp` subcommand speaks the protocol, in every mode: the mission's mode picks one of
    // agy's session modes (`ANTIGRAVITY_SESSION_MODES`), never a process flag.
    args: ['acp'],
    permissionsByAgent: false,
    sessionModes: ANTIGRAVITY_SESSION_MODES,
    env: (spawn) => antigravityEnv(spawn.unixSocketsDenied === true),
    modelProbe: 'session-new',
    // No `authenticateWith` (`ANTIGRAVITY_AUTH_METHOD`): it would open a browser page nobody can finish.
    signIn: {
      byMethod: { [ANTIGRAVITY_AUTH_METHOD]: ANTIGRAVITY_SIGN_IN },
      fallback: ANTIGRAVITY_SIGN_IN,
      // Only a Linux launch ever has the bus switched off (`antigravityKeychainEnv`).
      ...(process.platform === 'linux' ? { socketsDenied: ANTIGRAVITY_SIGN_IN_SOCKETS_DENIED } : {}),
    },
    // Like Hermes, `agy` announces no `mcpCapabilities` yet takes an `McpServerHttp` with its headers.
    mcpHttp: 'always',
    // agy 1.5.25 declares about 57 KB of MCP tool schemas to its model, for all servers together and smallest
    // first, and no dispatcher for the rest when the servers come through `session/new`: past the budget a tool
    // cannot be called. Timon's full catalogue weighs about 160 KB, its compact one under 50 KB.
    mcpCatalog: 'compact',
    binary: ANTIGRAVITY.binary,
    declares: { credentialDirs: ANTIGRAVITY.credentialDirs },
  },
]);
