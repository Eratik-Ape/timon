// Provider contract of `@timon-ai/sdk/provider` (MIT): the daemon's module of the same path, as
// types and the contract's constants. Functions and classes are declared, not implemented: their
// behaviour reaches a plugin through `ctx.provider.runtime`. A daemon test holds this copy equal to
// its original (`sdk-provider-mirror.test.ts`): change both together.
/**
 * The models an ACP agent says it can run, asked of the agent itself.
 *
 * Which models opencode or Hermes offer depends on the account and on what the
 * user configured (opencode reaches every provider it holds a key for; Hermes
 * listed 83 on the tested install), so a list written in the product is right
 * for nobody. `session/new` returns it — opencode as a `model` config option,
 * Hermes as `models.availableModels` (`modelIdsFromSessionNew` reads both).
 *
 * Same bargain as the Copilot provider's probe, and the same wart:
 * opening a session leaves an EMPTY one in the agent's own history, in the
 * user's `opencode` / `hermes` session list. No prompt is sent, so nothing is
 * spent, but the history is visible — hence a long cache, and a probe that
 * starts in TIMON's home rather than in a project the user would find it in.
 * The process is bounded in time and always stopped.
 *
 * The thinking levels are per model (opencode offers an `effort` option only
 * for a model that has variants, and its values differ from one to the next),
 * so after the list the probe selects each model of the throwaway session and
 * reads the options that come back. Best effort: an agent that cannot do that
 * (Hermes) or runs out of the time given to it yields models with no level,
 * never a failed probe.
 *
 * The process is the daemon's, opened for the provider (`ctx.provider.binary.converse`):
 * the program is one the manifest declared, its environment is the system whitelist
 * plus the profile's own, never the daemon's (the probe runs a third-party program,
 * and the daemon's environment holds the secrets of every connector), and it starts
 * in the daemon's home, not in a project the user would find the empty session in.
 *
 * A leaf, handed to providers as `runtime.acp.discoverModels`: it reaches no
 * process of its own, so a provider cannot use it to start a program the operator
 * did not authorize.
 */
import type { AcpConversation } from './conversation-transport.js';
import type { DiscoveredModel } from '../types.js';
import type { AcpSignIn } from './auth.js';
/** Most ids handed to the catalogue: a guard against an absurd list, not a
 *  menu size (an agent listed 83, and the picker has a search field). A cut is
 *  logged. Ids the profile itself names are never cut. */
export declare const MAX_DISCOVERED_MODELS = 1000;
export type AcpProbeOptions = {
    /**
     * Opens the agent in ACP mode, through the daemon: `() => ctx.provider.binary.converse(name, args, { env })`.
     * Rejects when the program is not declared or not installed.
     */
    open(): Promise<AcpConversation>;
    /** The program, as the user knows it: the messages name it, and with `profileId` it is the cache key. */
    command: string;
    /** Profile id, the cache key. */
    profileId: string;
    /** The agent's sign-in advice, when its provider declared one. */
    signIn?: AcpSignIn;
    /** The auth method to try once on `auth_required` (`AcpAgentSpec.authenticateWith`). */
    authenticateWith?: string;
    /** Ids the answer must keep when it is cut (the profile's own models, plus
     *  the agent's current one). */
    keep?: readonly string[];
    now?: number;
    timeoutMs?: number;
    levelsBudgetMs?: number;
};
/**
 * Deduplicated, sorted, and bounded to `max`. Sorted with a plain code-point
 * comparison: the list must not reorder itself with the machine's locale. When
 * the agent lists more than `max`, ids in `keep` survive first, the rest fill
 * up in that same order.
 */
export declare function selectModels(ids: readonly unknown[], keep?: readonly string[], max?: number): string[];
/**
 * Models of the agent, with the thinking levels each declares, from the cache
 * when it is fresh. Rejects — with a
 * message a human can act on — when the binary is missing, the agent wants a
 * sign-in, refuses the session, or answers nothing in time. The catalogue then
 * keeps the profile's own list.
 */
export declare function discoverAcpModels(opts: AcpProbeOptions): Promise<DiscoveredModel[]>;
/** Forgets what was learned. For tests and for a user who just signed in. */
export declare function forgetAcpModels(): void;
