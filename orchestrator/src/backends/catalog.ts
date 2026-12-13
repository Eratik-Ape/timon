/**
 * Catalogue of the LLM backends and their models, DERIVED from the active profiles.
 *
 * The data itself lives in the registered profiles (a profile = "which
 * binary, which env, which models"); this module only keeps the
 * "display + resolution" view of it. Direct consequence: a profile disabled for lack
 * of credentials appears nowhere, without conditional code on the UI side.
 *
 * It is the single view for "which backends exist, which
 * models they serve, how they are displayed". It feeds:
 *   - `backendForModel()` (the dispatcher's anti-mismatch guard) through an exact
 *     lookup of the slug — no more regex guessing on the shape of the slug;
 *   - the `GET /api/backends/catalog` API, which the UI consumes at runtime to
 *     build its menus (the UI no longer redeclares the list at build time).
 *
 * Adding a model = adding an entry in the matching profile, and nothing
 * else: it appears in the UI's menus AND becomes resolvable by the
 * dispatcher.
 *
 * A backend of the catalogue is not necessarily served by a first-party CLI: a
 * custom provider profile declares its models with `custom: true`, or
 * declares none (`models: []`) when the upstream list is not known. The UI must
 * tolerate an empty list.
 */

import { modelPreferences, mergeModelPreferences } from './model-preferences.js';
import { activeProfiles, dialectDeclarations, getDialect, installedProfiles, onBackendsChanged } from './registry.js';
import { isSecretRef } from './credentials.js';
import { discoveredModels, onModelsDiscovered, refreshAll, type DiscoverySource } from './model-discovery.js';
import { profileBaseUrl, resolveModelReasoning, type DeclaredReasoningControl, type ModelReasoning, type ReasoningControl } from './reasoning.js';
import type { ProviderModelCache, UnverifiedSubject } from './provider-declarations.js';
import { BUILTIN_DECLARATIONS, signInLine } from './builtin-declarations.js';
import { baseBackendId } from './instance-id.js';
import { resolveCapabilities } from './capabilities.js';
import { AUTO_MODE_FALLBACK, PERMISSION_MODES, resolveSupportedPermissionMode, type PermissionMode } from './permission-models.js';
import { missionFenceApplies } from '../resources.js';
import { isRemoteDialect, type BackendCapabilities, type BackendProfile, type PermissionModel, type RateLimitReporting } from './types.js';

export type { CatalogModel } from './catalog-model.js';
import type { CatalogModel } from './catalog-model.js';

export type CatalogBackend = {
  /** Backend identifier = REGISTRY key for a native backend. */
  id: string;
  /** Label of the backend in the selectors. */
  label: string;
  /** Provider name (left column of the LLM selector). Absent →
   *  the UI falls back on `label`. */
  vendor?: string;
  /** Logo key resolved on the UI side (see `BackendProfile.brand`). */
  brand?: string;
  /** Pictogram chosen by the user (see `BackendProfile.icon`). Wins over
   *  `brand`: it is a human's explicit choice against a default. Failing that,
   *  the logo the provider declared (C9, `declares.brand`): a
   *  `data:image/svg+xml;base64,…` the UI shows as an image, never
   *  injected into the page. */
  icon?: string;
  models: CatalogModel[];
  /** Model preselected on backend switch. `null` if the backend has
   *  no known list (blank custom profile) — the UI then leaves the field
   *  free. */
  defaultModel: string | null;
  /** Backend served by a custom provider profile rather than by a first-party
   *  CLI. Informative for the UI (badge), without effect on resolution. */
  custom?: boolean;
  /** Net AFTER the exact lookup, for the full versioned slugs the
   *  catalogue does not list (`claude-sonnet-4-6` vs the alias `sonnet`). List
   *  of literal prefixes, not a pattern: a backend that declares none
   *  claims ONLY its exact slugs. */
  slugPrefixes?: string[];
  /* ── Capabilities of the dialect, carried up to the UI ────────────────
     So that the UI adapts its wording (permissions, quota gauges) without
     ever comparing `backend.id` to a literal name. */
  /** How the CLI arbitrates tool uses (see `PermissionModel`). */
  permissionModel: PermissionModel;
  /** What its stream says about a usage limit (see `RateLimitReporting`). */
  rateLimitReporting: RateLimitReporting;
  /** Can the backend report the ACCOUNT's usage? False → the UI
   *  shows no quota gauge rather than a gauge at zero. */
  accountUsage: boolean;
  /** Does the session survive the death of the process (see `Backend.sessionResumable`)?
   *  False → cutting a turn is a HARD stop: the UI must warn before
   *  offering it, instead of promising a resume the CLI will refuse. */
  sessionResumable: boolean;
  /** The agent arbitrates its tools itself and never asks Timon (opencode):
   *  the UI says "permissions managed by the agent" instead of waiting for a card
   *  that will not come. Derived from the dialect (`Dialect.permissionsByAgent`),
   *  present only when true. */
  selfManagedPermissions?: boolean;
  /** The provider applies the agent's permission mode itself before it asks
   *  (Pi's gate, `PermissionStrategy.appliesMode`): the UI says the mode holds.
   *  Present only when true. */
  permissionModeApplied?: boolean;
  /** The only permission modes the provider honours (`PermissionStrategy.supportedModes`):
   *  the selectors offer only these, `auto` left out (or an unset mode) runs in
 *  `acceptEdits` when listed, and any other mode runs in `plan`.
   *  Absent = every mode is honoured. Where Timon's fence applies, the modes the
   *  provider honours only unfenced (`PermissionStrategy.unfencedOnlyModes`) are
   *  already left out, and named in `modeUnavailable`. */
  supportedPermissionModes?: string[];
  /** Modes this machine leaves out of `supportedPermissionModes`, and why: `fenced`
   *  = the fence turns off the CLI's own sandbox, where their judge lives. The
   *  screens say so instead of offering the mode. Present only when one is. */
  modeUnavailable?: { [mode: string]: 'fenced' };
  /** The agent is served by a remote session: Timon starts no process on this
   *  machine for it (`isRemoteDialect`). Present only when true. What it does
   *  runs on someone else's host, so it cannot widen what a mission may do HERE
   *  — the reason a non-admin may select it (cf. `backendRefusal`). */
  remote?: boolean;
  /** What the backend declared it can do (cf. `BackendCapabilities`), resolved
   *  from dialect and profile. Always present and complete: the UI disables an
   *  attachment button or shows a "remote" badge from it, never from an id. */
  capabilities: BackendCapabilities;
  /** The agent compacts its own session (`SessionStrategy.compact`): a
   *  compaction stays in the mission instead of forking. Present only when
   *  true (`POST /api/missions/:id/compact`, docs/MISSION-COMPACT.md). */
  nativeCompact?: boolean;
  /** Billing/auth wording specific to the provider (see `BackendProfile`). */
  subscription?: { note: string; planMaxToggle?: boolean };
  /** Set on a subscription account instance (`claude@<id>`): the backend it
   *  belongs to, and the account's display name. Never a path or a secret. */
  instanceOf?: string;
  account?: { id: string; name: string };
  /** Kinds of thinking control the dialect can send for this custom provider
   *  (cf. `Dialect.thinkingControls`). Absent = levels only: the UI must not
   *  offer a budget or a switch the dialect would pass on as a level. */
  thinkingControls?: ReasoningControl['type'][];
  /** What a person types in a terminal to sign in to this provider's CLI (`grok login`),
   *  so the screens that say "not signed in" can name it. Only the product's own providers
   *  declare one. */
  signInCommand?: string;
  /** What to do once that command runs, when the CLI does not sign in by itself. */
  signInThen?: string;
  /** What the provider says it has not seen work on the real program (`declares.unverified`):
   *  the screens show it with the backend. Present only when it lists something. */
  unverified?: { subject: UnverifiedSubject; note: string }[];
};

/**
 * Current view of the catalogue.
 *
 * Recomputed on each call rather than frozen when the module loads: the
 * models of a provider that exposes an enumeration endpoint are discovered at
 * runtime (see `model-discovery.ts`), and a constant evaluated once would have
 * frozen them at the start state. The cost is that of a `map` over a
 * handful of profiles — negligible next to the HTTP call it serves.
 *
 * Deliberate side effect: each read re-primes a refresh if the TTL
 * has elapsed. It is asynchronous, the current call returns the previous state.
 */
export function backendCatalog(): CatalogBackend[] {
  refreshAll(profiles());
  const backends = currentBackends();
  noteModelLists(backends);
  return backends;
}

/** Primes the discovery at start, so that the first read of the catalogue
 *  already has the up-to-date list. No await: the boot does not depend on the network. */
export function primeModelDiscovery(): void {
  // The baseline is the startup list: a discovery that lands after the UI read it must be announced.
  checkCatalogModels();
  refreshAll(profiles(), true);
}

/* ── Live model lists ──────────────────────────────────────────────────────
   The UI keeps the catalogue per tab and re-reads it only on `backends_changed`.
   The registry announces its own moves; the model list also moves without it — a
   discovery that lands, an account cache the CLI rewrote — so the catalogue watches
   what it serves: one fingerprint per backend (its slugs in order, and its default),
   and one announcement when one of them differs from the last it saw. */

/** How often the account caches are looked at when nothing reads the catalogue: a
 *  `stat` per cache file and a settings row per backend. */
export const CATALOG_MODELS_CHECK_MS = 60_000;

const modelListeners = new Set<() => void>();
let fingerprints: Map<string, string> | null = null;
/** Something else announced `backends_changed`: the UI re-reads anyway, so the
 *  next look takes the new lists as its baseline instead of announcing them twice. */
let alreadyAnnounced = false;

onBackendsChanged(() => { alreadyAnnounced = true; });
onModelsDiscovered(() => { checkCatalogModels(); });

/** Called once per change of a backend's model list or default, never for a read that finds the same lists. */
export function onCatalogModelsChanged(listener: () => void): () => void {
  modelListeners.add(listener);
  return () => { modelListeners.delete(listener); };
}

function noteModelLists(backends: readonly CatalogBackend[]): boolean {
  const next = new Map(backends.map((b) => [b.id, JSON.stringify([b.models.map((model) => model.slug), b.defaultModel])]));
  const previous = fingerprints;
  const silent = alreadyAnnounced || previous === null;
  fingerprints = next;
  alreadyAnnounced = false;
  if (silent) return false;
  const changed = next.size !== previous.size || [...next].some(([id, print]) => previous.get(id) !== print);
  if (!changed) return false;
  for (const listener of modelListeners) {
    try { listener(); } catch (err) { console.warn(`[catalog] change listener failed: ${(err as Error).message}`); }
  }
  return true;
}

/** Re-reads the lists (the account caches included) and announces a change. Never throws: it runs on a timer. */
export function checkCatalogModels(): boolean {
  let backends: CatalogBackend[];
  try { backends = currentBackends(); } catch (err) {
    console.warn(`[catalog] model lists not checked: ${(err as Error).message}`);
    return false;
  }
  return noteModelLists(backends);
}

/** The bounded look at the account caches, for the daemon's `@timon/backends` module. Returns its stop. */
export function startCatalogModelsWatch(intervalMs = CATALOG_MODELS_CHECK_MS): () => void {
  const timer = setInterval(() => { checkCatalogModels(); }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

function profiles(): DiscoverySource[] {
  // An account instance lists its backend's models: probing it again would
  // only repeat its backend's request.
  return activeProfiles().filter((entry) => !entry.account).map(({ profile, dialect }) => {
    const probe = dialect.discoverModels;
    if (!probe) return { profile };
    // A discovery probe opens no mission, so it has no credential to resolve.
    const cmd = isRemoteDialect(dialect) ? '' : profile.cmd ?? dialect.defaultCmd;
    // What a probe may know of the profile: its non-secret environment (where the
    // CLI keeps its login) and the models the profile itself lists.
    const runtime = { id: profile.id, cmd, env: probeEnv(profile), knownModels: profile.models.map((m) => m.slug) };
    return { profile, discover: () => probe.call(dialect, runtime) };
  });
}

/** The `envFrom` of a profile that is not a credential: a vault reference of
 *  the same name means a secret, which no probe receives. */
function probeEnv(profile: BackendProfile): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [child, source] of Object.entries(profile.envFrom ?? {})) {
    if (isSecretRef(profile.env?.[child])) continue;
    const value = process.env[source];
    if (value) env[child] = value;
  }
  return env;
}

/**
 * Merge slugs from the account cache that are not already in the profile
 * list. New entries carry a minimal shape: label = slug, no invented metadata.
 * The path of a provider whose cache only gives slugs (`ProviderModelCache.models` absent).
 */
function withCacheSlugs(profileModels: CatalogModel[], cacheSlugs: readonly string[]): CatalogModel[] {
  const known = new Set(profileModels.map((m) => m.slug));
  const extra: CatalogModel[] = cacheSlugs
    .filter((slug) => !known.has(slug))
    .map((slug) => ({ slug, label: slug }));
  return extra.length ? [...profileModels, ...extra] : profileModels;
}

type AccountModel = { slug: string; label?: string; contextWindow?: number; isDefault?: boolean };

/**
 * The account's own model list (C11 `models()`), checked and in the CLI's order: lowest `rank` first,
 * unranked entries after, in list order. Null when the provider does not describe its models, has no
 * usable cache, or lists none — an empty list would leave the backend with no model at all, so the
 * profile serves instead. The reader is a plugin's code on the dispatch path: a throw is no cache.
 */
function accountModels(cache: ProviderModelCache | undefined): { models: AccountModel[]; defaultSlug: string | null } | null {
  let raw: unknown;
  try { raw = cache?.models?.() ?? null; } catch { return null; }
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const ranked: { model: AccountModel; rank: number; index: number }[] = [];
  raw.forEach((entry: unknown, index) => {
    if (!entry || typeof entry !== 'object') return;
    const { slug, label, rank, contextWindow, isDefault } = entry as Record<string, unknown>;
    if (typeof slug !== 'string' || slug.trim() === '' || slug.length > 200 || seen.has(slug)) return;
    seen.add(slug);
    ranked.push({
      model: {
        slug,
        ...(typeof label === 'string' && label.trim() !== '' && label.length <= 200 ? { label } : {}),
        ...(typeof contextWindow === 'number' && Number.isInteger(contextWindow) && contextWindow > 0 ? { contextWindow } : {}),
        ...(isDefault === true ? { isDefault: true } : {}),
      },
      rank: typeof rank === 'number' && Number.isFinite(rank) ? rank : Number.POSITIVE_INFINITY,
      index,
    });
  });
  if (!ranked.length) return null;
  const models = ranked.sort((a, b) => (a.rank - b.rank) || (a.index - b.index)).map(({ model }) => model);
  return { models, defaultSlug: models.find((model) => model.isDefault)?.slug ?? models[0]!.slug };
}

/**
 * The account's list as the catalogue's base: it decides which models exist, their order, label and
 * context window. What Timon adds to a model of its own (tier, preset label, thinking levels and control)
 * is grafted by slug from the profile. A model the user added by hand (`addedAt`) is kept even when the
 * account does not list it.
 */
function withAccountModels(profileModels: CatalogModel[], account: readonly AccountModel[]): CatalogModel[] {
  const profile = new Map(profileModels.map((model) => [model.slug, model]));
  const listed = account.map(({ slug, label, contextWindow }): CatalogModel => {
    const own = profile.get(slug);
    return { ...own, slug, label: label ?? own?.label ?? slug, ...(contextWindow ? { contextWindow } : {}) };
  });
  const slugs = new Set(account.map((model) => model.slug));
  return [...listed, ...profileModels.filter((model) => model.addedAt !== undefined && !slugs.has(model.slug))];
}

/** Slugs the account's cache of `backend` lists (`models()`, else `slugs()`), or null without a usable cache.
 *  A model the cache lists is the account's, not one the user added by hand (`saveBackendOverlay`). */
export function accountCacheSlugs(backend: string): ReadonlySet<string> | null {
  staticCatalogEntries();
  const cache = modelCaches.get(backend) ?? modelCaches.get(baseBackendId(backend));
  const account = accountModels(cache);
  if (account) return new Set(account.models.map((model) => model.slug));
  const slugs = cache?.slugs();
  return slugs ? new Set(slugs) : null;
}

/** Catalogue with the discovered models substituted, WITHOUT side effects: it is
 *  the view the resolutions read (`catalogBackend`, `catalogClaimsModel`,
 *  `backendIdForModel`), which must stay purely local and synchronous —
 *  they are on the dispatch path. */
function currentBackends(): CatalogBackend[] {
  return staticCatalogEntries().map((b) => {
    // An account instance lists its backend's models: discovery, preferences and the CLI's cache
    // are all read under the backend's id.
    const source = b.instanceOf ?? b.id;
    // Discovered if it exists, static otherwise: an unreachable endpoint returns the
    // repo's list, never an empty list.
    let found = discoveredModels(source);
    const preferences = modelPreferences(source);
    let local = preferences?.models;
    let fallbackDefault = b.defaultModel;
    let base: CatalogModel[];
    // For a CLI that lists the account's models itself (Codex), its cache. Cache absent → the
    // profile's list. The cache file's mtime guards staleness (the provider's reader).
    const cache = modelCaches.get(source) ?? modelCaches.get(b.id);
    const account = accountModels(cache);
    if (account) {
      // The account's list is the truth: it replaces the profile's, and discovery has no say.
      base = withAccountModels(b.models, account.models);
      found = null;
      // The user's saved list names every model they saw: one the account dropped goes, unless
      // they added it by hand. Their order, labels, removals and default still win below.
      const present = new Set(base.map((model) => model.slug));
      local = local?.filter((model) => model.addedAt !== undefined || present.has(model.slug));
      fallbackDefault = account.defaultSlug;
    } else {
      const cacheSlugs = cache?.slugs();
      base = cacheSlugs ? withCacheSlugs(b.models, cacheSlugs) : b.models;
    }
    const all = mergeModelPreferences(base, found, local, preferences?.removed);
    // A provider the user added declares its windows in its own file: every
    // figure there was typed by them.
    const marked = b.custom
      ? all.map((model) => (model.contextWindow ? { ...model, contextWindowDeclared: true } : model))
      : all;
    const models = withReasoning(b, marked.filter((model) => !model.hidden));
    const visible = (slug: string | null | undefined): slug is string => !!slug && models.some((model) => model.slug === slug);
    const selected = preferences?.defaultModel === undefined ? fallbackDefault : preferences.defaultModel;
    // A chosen default the account no longer offers falls back on the account's own.
    const defaultModel = [selected, account?.defaultSlug].find(visible) ?? models[0]?.slug ?? null;
    return { ...b, models, defaultModel, ...fencedModes(b) };
  });
}

/** The modes `b` loses where the fence applies, taken out of its list and named with their reason. */
function fencedModes(b: CatalogBackend): Pick<CatalogBackend, 'supportedPermissionModes' | 'modeUnavailable'> {
  const lost = unfencedOnly.get(b.id) ?? [];
  if (!lost.length || !fenceAppliesNow()) return {};
  return {
    supportedPermissionModes: [...withoutUnfencedOnly(b.supportedPermissionModes, lost)],
    modeUnavailable: Object.fromEntries(lost.map((mode) => [mode, 'fenced' as const])),
  };
}

/**
 * Each model with its resolved thinking controls. Provenance comes from where
 * the levels sit: on the profile's own entry they were declared, present only
 * after the merge they came from the agent (discovery), and the levels the
 * endpoint's listing reported (`reportedReasoningLevels`) count as the agent's. The catalogue answers
 * for custom providers only — a first-party CLI's list is the vendor's own.
 *
 * The Codex account is the exception to "declared wins": its levels in
 * its profile are a frozen fallback, and the CLI's own cache of the account
 * (`models-cache.js` of the `provider-codex` plugin) replaces them for every model it lists — in
 * `supportedReasoningLevels` too, since that is what the agent editor offers
 * and the dialect sends.
 */
function withReasoning(b: CatalogBackend, models: CatalogModel[]): CatalogModel[] {
  const declared = new Map(b.models.map((model) => [model.slug, model.supportedReasoningLevels]));
  const declaredControls = new Map(b.models.map((model) => [model.slug, model.reasoningControl]));
  const catalog = b.custom ? { baseUrl: baseUrls.get(b.id) ?? null } : undefined;
  const account = (modelCaches.get(b.instanceOf ?? b.id) ?? modelCaches.get(b.id))?.levels() ?? null;
  return models.map((model) => {
    const accountLevels = account?.get(model.slug);
    const declaredLevels = accountLevels ? undefined : declared.get(model.slug);
    // A profile's empty list is still the profile's own (discovery never fills
    // over it), not something the agent reported.
    const discovered = declaredLevels === undefined ? model.supportedReasoningLevels : undefined;
    const reasoning = resolveModelReasoning({
      slug: model.slug,
      declaredLevels,
      declaredControl: accountLevels ? undefined : declaredControls.get(model.slug),
      agentLevels: accountLevels ?? (declaredLevels?.length ? undefined : discovered ?? model.reportedReasoningLevels),
      ...(catalog ? { catalog } : {}),
    });
    // Whatever a profile wrote in this output field is not a source.
    const { reasoning: _written, ...rest } = model;
    const levels = accountLevels ? { supportedReasoningLevels: [...accountLevels] } : {};
    return reasoning ? { ...rest, ...levels, reasoning } : { ...rest, ...levels };
  });
}

/**
 * View derived from the profiles alone, before any discovery. Memoised rather than
 * constant: the registry lives (a provider plugin installs hot), so
 * the view is thrown away when it moves, not recomputed on each read — it is
 * on the dispatch path.
 */
let staticCatalog: CatalogBackend[] | null = null;
let staticCatalogSource: ReturnType<typeof activeProfiles> | null = null;
/** Base URL of each custom profile, kept beside the static view rather than in
 *  it: `CatalogBackend` is served as is to the UI, and an address has no
 *  business there. */
let baseUrls = new Map<string, string | null>();
/** Profiles that run a product CLI's own account — its dialect with no provider
 *  block (Codex lists its models in a cache of its own). A custom
 *  `openai-responses` provider speaks the same dialect but has nothing to do
 *  with the account's model cache. */
let modelCaches = new Map<string, ProviderModelCache>();
/** The modes each profile honours only outside the fence (`Dialect.unfencedOnlyModes`,
 *  among its supported ones). Kept beside the static view, not in it: whether they
 *  are withdrawn depends on this machine's fence, read again on every view. */
let unfencedOnly = new Map<string, readonly string[]>();

/**
 * How long a fence answer stands for the screens. The probe runs a launcher on
 * Linux, and the catalogue is read many times a second; a launch asks for its
 * own answer and hands it here (`noteMissionFenceAnswer`), so what the screens
 * show follows the last launch.
 */
const FENCE_ANSWER_TTL_MS = 15_000;
let fenceAnswer: { applies: boolean; at: number } | null = null;
let fenceProbe: () => boolean = () => missionFenceApplies();

function fenceAppliesNow(): boolean {
  const now = Date.now();
  if (fenceAnswer && now - fenceAnswer.at < FENCE_ANSWER_TTL_MS) return fenceAnswer.applies;
  let applies = false;
  try {
    applies = fenceProbe();
  } catch (err) {
    console.warn(`[catalog] the mission fence could not be probed: ${(err as Error).message}`);
  }
  fenceAnswer = { applies, at: now };
  return applies;
}

/** The fence answer a launch was given, kept for the screens: the mode they show is the one it ran. */
export function noteMissionFenceAnswer(applies: boolean): void {
  fenceAnswer = { applies, at: Date.now() };
}

/** Replaces the fence probe; `null` puts the real one back. Either way the kept answer is dropped. */
export function setMissionFenceProbeForTest(probe: (() => boolean) | null): void {
  fenceProbe = probe ?? (() => missionFenceApplies());
  fenceAnswer = null;
}

function staticCatalogEntries(): CatalogBackend[] {
  // Keyed on the identity of the registry's answer: visibility is re-evaluated
  // on every read there, and the array only changes when something moved.
  const source = activeProfiles();
  if (staticCatalog && staticCatalogSource === source) return staticCatalog;
  staticCatalogSource = source;
  baseUrls = new Map(source.filter(({ profile }) => profile.custom).map(({ profile }) => [profile.id, profileBaseUrl(profile)]));
  modelCaches = new Map(source.flatMap(({ profile }) => {
    const cache = !profile.custom && !profile.providerConfig
      ? dialectDeclarations(profile.dialect)?.modelCache
      : undefined;
    return cache ? [[profile.id, cache] as const] : [];
  }));
  unfencedOnly = new Map(source.flatMap(({ profile, dialect }) => {
    const lost = unfencedOnlyOf(profileSupportedModes(profile, dialect), dialect.unfencedOnlyModes);
    return lost.length ? [[profile.id, lost] as const] : [];
  }));
  staticCatalog = source.map(({ profile, dialect, account }): CatalogBackend => ({
    id: profile.id,
    ...(account ? { instanceOf: account.backend, account: { id: account.id, name: account.name } } : {}),
    label: profile.label,
    models: profile.models,
    defaultModel: profile.defaultModel,
    permissionModel: dialect.permissionModel,
    rateLimitReporting: dialect.rateLimitReporting,
    sessionResumable: dialect.sessionResumable,
    capabilities: resolveCapabilities(dialect, profile),
    ...(dialect.nativeCompact ? { nativeCompact: true } : {}),
    // `custom` = profile redirected to a third-party endpoint: the dialect's probe
    // may exist, but it measures the first-party account (see
    // `claudeDialect.accountUsage`, which returns null in that case). So it is announced
    // as absent instead of promising a gauge that will stay empty.
    accountUsage: !!dialect.accountUsage && !profile.custom,
    ...(dialect.permissionsByAgent?.(profile.id) ? { selfManagedPermissions: true } : {}),
    ...(dialect.appliesPermissionMode ? { permissionModeApplied: true } : {}),
    ...withSupportedModes(profileSupportedModes(profile, dialect)),
    ...(isRemoteDialect(dialect) ? { remote: true } : {}),
    ...(profile.custom && dialect.thinkingControls ? { thinkingControls: [...dialect.thinkingControls] } : {}),
    ...(profile.vendor ? { vendor: profile.vendor } : {}),
    ...(profile.brand ? { brand: profile.brand } : {}),
    ...((profile.icon ?? providerBrandIcon(profile)) ? { icon: (profile.icon ?? providerBrandIcon(profile))! } : {}),
    ...(profile.custom ? { custom: true } : {}),
    ...(profile.subscription ? { subscription: profile.subscription } : {}),
    ...(profile.slugPrefixes ? { slugPrefixes: profile.slugPrefixes } : {}),
    ...unverifiedOf(profile.dialect),
    ...productHints(profile.id),
  }));
  return staticCatalog;
}

/** What the provider of `dialect` marked as unverified, copied: the catalogue is served as is. */
function unverifiedOf(dialect: string): Pick<CatalogBackend, 'unverified'> {
  const claims = dialectDeclarations(dialect)?.unverified;
  return claims?.length ? { unverified: claims.map(({ subject, note }) => ({ subject, note })) } : {};
}

/** What the product's own providers add for the screens (`builtin-declarations.ts`); an account instance reads its backend's. */
function productHints(id: string): Pick<CatalogBackend, 'signInCommand' | 'signInThen'> {
  const declared = BUILTIN_DECLARATIONS[baseBackendId(id)];
  return {
    ...(declared?.signInCommand ? { signInCommand: signInLine(declared.signInCommand, declared.signInEnv, process.platform) } : {}),
    ...(declared?.signInThen ? { signInThen: declared.signInThen } : {}),
  };
}

/**
 * C9 — the logo a provider declared, as a data URL. The SVG was checked at
 * registration (`brandProblems`: no script, no handler, no external reference) and
 * is shown through an image, where a script would not run anyway. A choice of the
 * user (`profile.icon`) always wins over it.
 */
function providerBrandIcon(profile: BackendProfile): string | undefined {
  const svg = dialectDeclarations(profile.dialect)?.brand?.svg;
  return svg ? `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}` : undefined;
}

/** Catalogue entry for `id`, or undefined. */
export function catalogBackend(id: string | null | undefined): CatalogBackend | undefined {
  if (!id) return undefined;
  return currentBackends().find((b) => b.id === id);
}

/**
 * The only permission modes `backend` honours (its profile's
 * `supportedPermissionModes`, else its dialect's `PermissionStrategy.supportedModes`),
 * or undefined when it honours every one. The catalogue lists active profiles
 * only, so an installed profile that is inactive right now (its CLI not found,
 * disabled in settings, no credentials) is read from its declarations: the guards
 * judge an agent stored on it by what it runs there once it is back, and the
 * declaration belongs to the provider, not to the binary being on this machine.
 *
 * Where Timon's fence applies, the modes the provider honours only unfenced
 * (`PermissionStrategy.unfencedOnlyModes`) are left out. `fenced` is the answer
 * of a launch that already asked (`spawnTurn`); without it, this machine's
 * current answer, probed only for a provider that declares such modes.
 */
export function supportedPermissionModesOf(backend: string | null | undefined, fenced?: boolean): readonly string[] | undefined {
  const declared = declaredPermissionModesOf(backend);
  if (!declared?.unfencedOnly.length || !(fenced ?? fenceAppliesNow())) return declared?.supported;
  return withoutUnfencedOnly(declared.supported, declared.unfencedOnly);
}

/** Whether `backend` honours a mode only outside the fence: a launch on it must know its fence before its mode. */
export function losesModesUnderFence(backend: string | null | undefined): boolean {
  return (declaredPermissionModesOf(backend)?.unfencedOnly.length ?? 0) > 0;
}

/** What the provider of `backend` declares, before this machine's fence is asked. */
function declaredPermissionModesOf(backend: string | null | undefined): { supported: readonly string[] | undefined; unfencedOnly: readonly string[] } | undefined {
  if (!backend) return undefined;
  const entry = staticCatalogEntries().find((b) => b.id === backend);
  if (entry) return { supported: entry.supportedPermissionModes, unfencedOnly: unfencedOnly.get(entry.id) ?? [] };
  const base = baseBackendId(backend);
  const profile = installedProfiles().find((p) => p.id === base);
  if (!profile) return undefined;
  const dialect = getDialect(profile.dialect);
  const supported = profileSupportedModes(profile, dialect);
  return { supported, unfencedOnly: unfencedOnlyOf(supported, dialect?.unfencedOnlyModes) };
}

/** The declared unfenced-only modes the profile still supports: one it narrowed away is not lost to the fence. */
function unfencedOnlyOf(supported: readonly string[] | undefined, declared: readonly string[] | undefined): readonly string[] {
  if (!declared?.length) return [];
  return supported ? declared.filter((mode) => supported.includes(mode)) : declared;
}

/** `supported` (every mode when absent) without the modes lost to the fence. */
function withoutUnfencedOnly(supported: readonly string[] | undefined, lost: readonly string[]): readonly string[] {
  return (supported ?? PERMISSION_MODES).filter((mode) => !lost.includes(mode));
}

/**
 * The modes `profile` honours: its own list (`BackendProfile.supportedPermissionModes`)
 * before its dialect's, and never wider. A mode the dialect leaves out stays out,
 * so a profile cannot hand its agents a mode the CLI behind it does not run.
 * Undefined when neither declares one: every mode is honoured.
 */
function profileSupportedModes(
  profile: Pick<BackendProfile, 'supportedPermissionModes'>,
  dialect: { readonly supportedPermissionModes?: readonly string[] } | undefined,
): readonly string[] | undefined {
  const own = profile.supportedPermissionModes;
  const inherited = dialect?.supportedPermissionModes;
  if (!own) return inherited;
  return inherited ? own.filter((mode) => inherited.includes(mode)) : own;
}

function withSupportedModes(modes: readonly string[] | undefined): Pick<CatalogBackend, 'supportedPermissionModes'> {
  return modes ? { supportedPermissionModes: [...modes] } : {};
}

/**
 * The permission mode an agent asking for `mode` really runs in on `backend`:
 * on a provider that declares the only modes it honours
 * (`PermissionStrategy.supportedModes`), `auto` it leaves out is `acceptEdits`
 * and any other mode is `plan` (`resolveSupportedPermissionMode`). Untouched on
 * a backend that honours every mode, and on one no installed provider knows.
 * Under the fence, a mode the provider honours only unfenced resolves the same
 * way (`auto` → `acceptEdits`); `fenced` as in `supportedPermissionModesOf`.
 */
export function resolvedPermissionModeFor(backend: string | null | undefined, mode: string | null | undefined, fenced?: boolean): string | undefined {
  return resolveSupportedPermissionMode(mode, supportedPermissionModesOf(backend, fenced));
}

/**
 * The mode the daemon gives an agent it creates on `backend` without being told
 * one: `auto` where the provider has a judge behind it (it lists `auto`, or
 * lists nothing, as claude), else `acceptEdits`. Never `plan`: an agent seeded
 * on a provider without a judge must still be able to work in its project.
 * The fence is not asked: the mode is stored, and an `auto` the fence withdraws
 * runs as `acceptEdits` only while the fence applies.
 */
export function defaultPermissionModeFor(backend: string | null | undefined): PermissionMode {
  const supported = supportedPermissionModesOf(backend, false);
  return !supported || supported.includes('auto') ? 'auto' : AUTO_MODE_FALLBACK;
}

/**
 * Backend that serves `model`, or null if nobody claims it.
 *
 * Resolution in two steps, both explicit:
 *   1. EXACT lookup of the slug in the catalogue;
 *   2. failing that, a literal prefix declared by a backend (`slugPrefixes`),
 *      to cover the full versioned IDs missing from the catalogue.
 *
 * Documented fallback: a slug that neither step resolves returns
 * `null`, that is "unknown model, let it through as is". The
 * dispatcher then triggers no guard and the target CLI decides.
 * Intended consequence: adding a provider whose models are not catalogued
 * yet degrades into "no check", never into "attributed to the
 * wrong backend".
 */
/**
 * Does `backendId` itself serve `model`?
 *
 * An indispensable complement of `backendIdForModel` since several profiles
 * may serve the SAME model: aggregator providers (Ollama Cloud…)
 * expose open weights their publisher also serves directly. The lookup
 * returns a single winner, which would wrongly conclude "incompatible
 * model" for the other backend that does serve it. The dispatcher's
 * anti-mismatch guard must therefore query THIS predicate, not compare
 * names for equality.
 */
export function catalogClaimsModel(
  backendId: string | null | undefined,
  model: string | null | undefined,
): boolean {
  if (!backendId || !model) return false;
  const b = catalogBackend(backendId);
  if (!b) return false;
  if (modelIsHidden(backendId, model)) return false;
  if (b.models.some((m) => m.slug === model)) return true;
  return !!b.slugPrefixes?.some((p) => model.startsWith(p));
}

/**
 * Is the model list of `backendId` read from the agent itself (an ACP agent
 * that announces its models)? Such a list is only what ONE profile of the agent
 * announced at probe time, so it can be partial or belong to another profile:
 * absence from it proves nothing. A session protocol (`openSession`) plus a
 * probe (`discoverModels`) is the test, never a backend name.
 */
export function catalogListIsDiscovered(backendId: string | null | undefined): boolean {
  if (!backendId) return false;
  const entry = activeProfiles().find((e) => e.profile.id === backendId);
  return !!entry && typeof entry.dialect.discoverModels === 'function' && typeof entry.dialect.openSession === 'function';
}

/** A model id that could be a slug: bounded, no whitespace or control characters. */
export function isPlausibleModelId(model: string): boolean {
  // eslint-disable-next-line no-control-regex
  return model.length > 0 && model.length <= 200 && !/[\u0000-\u0020\u007f]/.test(model);
}

export function backendIdForModel(model: string | null | undefined): string | null {
  if (!model) return null;
  const backends = currentBackends();
  for (const b of backends) {
    if (b.models.some((m) => m.slug === model)) return b.id;
  }
  for (const b of backends) {
    if (modelIsHidden(b.id, model)) continue;
    if (b.slugPrefixes?.some((p) => model.startsWith(p))) return b.id;
  }
  return null;
}

export function modelIsHidden(id: string, slug: string): boolean {
  const local = modelPreferences(id)?.models.find((entry) => entry.slug === slug);
  if (local) return !!local.hidden;
  return !!activeProfiles().find((entry) => entry.profile.id === id)?.profile.models.find((entry) => entry.slug === slug)?.hidden;
}
