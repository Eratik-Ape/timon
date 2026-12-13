// @ts-check
/**
 * opencode, Hermes and Antigravity as one official provider plugin, written against `ctx.provider` and
 * nothing else (`docs/PROVIDERS-SDK.md` § 11.1, § 12.1). It ships in the release, is loaded the
 * way a third party's plugin is, and its files are vouched for by the signed inventory.
 *
 * Each agent is a row of data (`agents.js`) handed to the daemon's own ACP runtime, so what the
 * plugin brings is the declaration, not a copy of the protocol: a fix to the session driver or to
 * the model probe reaches every agent with the daemon. The profile ids and the id of each
 * provider are the product's own (`opencode`, `hermes`, `antigravity`); the
 * profiles themselves are in `profiles.js`. Pi has a plugin of its own (`provider-pi`).
 */
import { join } from 'node:path'
import { ACP_AGENTS, ACP_SUPPORTED_MODES, antigravityLaunchArgs, antigravityReadings } from './agents.js'
import { ANTIGRAVITY_PROFILE, HERMES_PROFILE, OPENCODE_PROFILE } from './profiles.js'

export const name = 'provider-acp'

/** The XDG folders opencode keeps its cache and its state in, moved into the profile's own folder. */
const OPENCODE_STATE_VARS = Object.freeze({ XDG_CACHE_HOME: 'cache', XDG_STATE_HOME: 'state' })

/**
 * opencode keeps its cache (the models list, the npm packages of its providers, the tools it
 * downloads) under XDG_CACHE_HOME, and its state (the locks around its sign-in file and around the
 * models refresh, recent models, prompt history) under XDG_STATE_HOME: both in the user's home,
 * which the mission fence keeps read-only. Traced under the fence (opencode 1.19.5): every lock
 * fails, so the CLI reads its sign-in without one and skips the models refresh, and a provider
 * whose package it has not cached yet cannot be installed. Both move to the profile's own folder,
 * which the fence grants to that profile's missions. Its configuration and its sign-in
 * (XDG_CONFIG_HOME, XDG_DATA_HOME) stay where the user's own opencode reads them, and so do its
 * sessions, which a later mission resumes. Declaring the two folders instead is not possible: the
 * manifest already lists the four credential folders a provider plugin may declare.
 *
 * A variable the profile sets itself is kept. A launch on an account gets no profile folder
 * (`scratch.profile` refuses it): it keeps the CLI's defaults.
 *
 * @param {import('@timon-ai/sdk/provider').NativeProviderDefinition} definition
 * @param {import('@timon-ai/sdk/provider').ProviderServices['scratch']} scratch
 * @returns {import('@timon-ai/sdk/provider').NativeProviderDefinition}
 */
export function withOpencodeStateFolders(definition, scratch) {
  return {
    ...definition,
    async launch(spawn, profile) {
      const launch = await definition.launch(spawn, profile)
      let folder
      try {
        folder = scratch.profile(profile).path
      } catch {
        return launch
      }
      const own = profile.env ?? {}
      const moved = Object.fromEntries(Object.entries(OPENCODE_STATE_VARS)
        .filter(([variable]) => !Object.hasOwn(own, variable))
        .map(([variable, sub]) => [variable, join(folder, sub)]))
      return { ...launch, env: { ...launch.env, ...moved } }
    },
  }
}

/**
 * The `quotaGauge` setting, read at each reading so that the switch on the provider page acts at once.
 * Anything but an explicit `false` keeps the gauge on, its declared default.
 *
 * @param {import('@timon-ai/sdk/provider').ProviderPluginContext} ctx
 */
export function quotaGaugeOn(ctx) {
  return ctx.settings.get('quotaGauge') !== false
}

/**
 * The `systemKeychain` setting, off unless a person turned it on from the Antigravity provider page, read at
 * each launch. On Linux only: there `agy` keeps its sign-in in the Secret Service, behind the D-Bus session
 * bus, a Unix socket the mission fence refuses by default. macOS keeps the keychain reachable, Windows has no
 * such bus, so nothing is opened there.
 *
 * @param {import('@timon-ai/sdk/provider').ProviderPluginContext} ctx
 * @param {NodeJS.Platform} [platform]
 */
export function systemKeychainOpen(ctx, platform = process.platform) {
  return platform === 'linux' && ctx.settings.get('systemKeychain') === true
}

/**
 * The `skipPermissions` setting, off unless a person turned it on from the Antigravity provider page, read at
 * each launch. Anything but an explicit `true` is off.
 *
 * @param {import('@timon-ai/sdk/provider').ProviderPluginContext} ctx
 */
export function skipPermissionsOn(ctx) {
  return ctx.settings.get('skipPermissions') === true
}

/**
 * Antigravity's definition: its quota reading and its sign-in check, which share that reading
 * (`antigravityReadings`), and the fence opening Unix sockets to its launches once a person allowed the
 * keychain (`PermissionStrategy.fenceUnixSockets`). The core then tells the row that nothing refuses them
 * (`BuildSpawnOpts.unixSocketsDenied` unset), and `agy` keeps the session bus.
 *
 * @param {import('@timon-ai/sdk/provider').ProviderPluginContext} ctx
 * @param {import('@timon-ai/sdk/provider').NativeProviderDefinition} definition
 * @returns {import('@timon-ai/sdk/provider').NativeProviderDefinition}
 */
export function withAntigravityKeychain(ctx, definition) {
  const { usage, authStatus } = antigravityReadings(ctx.provider, () => quotaGaugeOn(ctx))
  return {
    ...definition,
    permission: { ...definition.permission, fenceUnixSockets: () => systemKeychainOpen(ctx) },
    usage,
    declares: { ...definition.declares, authStatus },
  }
}

/**
 * The agent's definition with the only permission modes it is run in (`ACP_SUPPORTED_MODES`), which an ACP row
 * cannot carry. An agent with no entry is left as defined: every mode is honoured.
 *
 * @template {import('@timon-ai/sdk/provider').ProviderDefinition} D
 * @param {D} definition
 * @returns {D}
 */
export function withSupportedModes(definition) {
  const modes = Object.hasOwn(ACP_SUPPORTED_MODES, definition.id) ? ACP_SUPPORTED_MODES[definition.id] : undefined
  return modes ? { ...definition, permission: { ...definition.permission, supportedModes: [...modes] } } : definition
}

/** @param {import('@timon-ai/sdk/provider').ProviderPluginContext} ctx */
export function apply(ctx) {
  const { acp } = ctx.provider.runtime
  for (const agent of ACP_AGENTS) {
    const spec = agent.id === 'antigravity'
      ? { ...agent, launchArgs: (spawn) => antigravityLaunchArgs(spawn, skipPermissionsOn(ctx)) }
      : agent
    const definition = withSupportedModes(acp.defineProvider(ctx.provider, spec))
    // Only Antigravity reports a quota; the row has no field for it (`agents.js`).
    if (agent.id === 'antigravity') ctx.provider.registerProvider(withAntigravityKeychain(ctx, definition))
    else if (agent.id === 'opencode') ctx.provider.registerProvider(withOpencodeStateFolders(definition, ctx.provider.scratch))
    else ctx.provider.registerProvider(definition)
  }
  for (const profile of [OPENCODE_PROFILE, HERMES_PROFILE, ANTIGRAVITY_PROFILE]) ctx.provider.registerProductProfile(profile)
}
