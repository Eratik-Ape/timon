/**
 * Manifest of a third-party plugin — the field its `package.json` carries, and nothing
 * else (§10.3 of the plan).
 *
 * This file is the product's ENTRY DOOR: everything a third party declares about
 * itself goes through here before a single line of its code is imported. Two
 * consequences on the way it is written:
 *
 *  - it reads nothing on disk and imports nothing from the plugin. It validates
 *    data already read, which lets the loader (P.3) refuse a package
 *    BEFORE running it — a manifest must never be validated by the code
 *    it is supposed to frame;
 *  - it does not throw. An invalid plugin is not a daemon outage: it is
 *    a `skipped:<code>` entry in the report. Hence the result as a discriminated
 *    union, whose `code`s are exactly the suffixes of the
 *    `skipped:` states of §10.5.
 *
 * The field's key comes from `BRAND.manifestKey` and is never hard-coded:
 * it is a public contract frozen with Phase P, and it has a single source.
 */
import { isIP } from 'node:net';
import { z } from 'zod';
import { binaryIdentityProblem, credentialDirProblem } from '../backends/provider-declarations.js';
import { BACKEND_HOME_DIRS, providerBackendsProblems } from '../backends/builtin-declarations.js';
import { BRAND } from '../brand.js';
import { WEBHOOK_FORMAT_IDS, WEBHOOK_FORMATS_API_VERSION } from './webhook-format-ids.js';
import { PLUGIN_HOOK_NAME_RE, RESERVED_PLUGIN_ID } from './webhook-path.js';
import { SECRET_NAME_RE } from '../secrets/resolve.js';
import { reservedRouteSegment } from './reserved-routes.js';
import { parseIntegrationId } from './integration-primitives.js';
import {
  STANDALONE_MIN_SIZE, STANDALONE_PERMISSIONS, STANDALONE_ROUTE_RE, standaloneAppNameProblem,
} from '../standalone-apps/format.js';
import { classifyAddress } from './net-guard.js';

/**
 * Version of the `PluginContext` contract (§10.4) this daemon implements.
 *
 * ADDITIVE policy (§10.15): a plugin declares the MINIMAL version it
 * needs, and this daemon accepts everything that is `<= PLUGIN_API_VERSION`. A
 * plugin written for contract 1 therefore keeps running on a daemon that has
 * widened its surface — that is what makes open-core sustainable: adding a
 * capability to the SDK does not break the installed ecosystem.
 *
 * What this number guarantees the other way round: a plugin that declares 3 will
 * never be loaded by a daemon 2, so it does not discover a missing facade
 * at runtime. A new capability announces itself through its PERMISSION and is tested with
 * `ctx.can()`; only a break of shape (member removed or signature
 * changed) justifies a new major, and the surface snapshot
 * (`contract-surface.test.ts`) is there to make it impossible by accident.
 *
 * 11 — provider authors' kit: `@timon-ai/sdk/provider` (code) and
 * `@timon-ai/sdk/testing` (conformance bench). No new permission: a
 * plugin that declares 11 only commits to its dialect not
 * contradicting itself, which `registerDialect` now refuses (docs/SDK-COMPAT.md §23).
 *
 * 12 — `ctx.provider`: the runtime of a provider (codecs, limit
 * detector, session drivers, ACP client) provided by the daemon rather than copied
 * into each plugin, and the services that require a daemon privilege. Under
 * `backends:register`; a member refuses a plugin that declares less than 12
 * (docs/SDK-COMPAT.md §34).
 *
 * 13 — `@timon/ui` exports `useBrowserChrome`: the built-in browser a
 * `browser.toolbar` / `browser.drawer` occupant is painted in. No member of
 * `PluginContext` changes (docs/SDK-COMPAT.md §37). Its `command()` needs the
 * new `browser:control` permission, enforced by the browser half.
 *
 * 14 — `kind: dictation` (TODO #484): a speech-to-text engine in the
 * `dictation.engine` slot, its `dictation` manifest block (where the voice
 * goes, said at install), the sensitive `dictation:engine` permission and the
 * `DictationEngine` types of `@timon-ai/sdk`. No member of `PluginContext`
 * changes (docs/SDK-COMPAT.md §44).
 *
 * 15 — `@timon/ui` exports `useDirectoryBrowser`: the folder request a
 * `directory.picker` occupant is painted for (TIM-0136). API 14 shipped in
 * 0.1.6, so a new export opens a new wave. No member of `PluginContext`
 * changes (docs/SDK-COMPAT.md §71). Same wave, still unpublished: `confirmAction`
 * and `useConfirmDialog`, the confirmation a `confirm.dialog` occupant is
 * painted for (TODO #781, §72); and the deprecated `codexAuth` field leaves
 * the report of `ctx.system.doctor()`, announced at API 12 — read `auth[]`
 * (TODO #555, §73). Same wave: `ctx.agents` writes an agent's skills, MCP
 * servers and team (`skills`, `mcpServers`, `team` of `create` / `update`)
 * and reaches the teams of bots (`ctx.agents.teams.list` / `create`), §74.
 * Same wave: `ctx.agents.export` reads an agent's portable definition under
 * the sensitive `agents:export` permission (agent import, volet 9), §79.
 * Same wave: `createTranslator` of `@timon/ui` reads any language with ICU
 * messages (plurals), and `getLocale` returns any BCP 47 tag, §82.
 * Same wave: `ctx.kanban.todos.attachments` (`list`, `add`, `remove`, `read`)
 * and `PluginTodo.attachment_count`, the files of an idea (TODO #837), §86.
 * Same wave: `ctx.sql`, a plugin's own SQLite database, migrated by the core
 * from the manifest's `migrations` folder before `apply`, under the ordinary
 * permission `storage:sql` (docs/SDK-COMPAT.md §102).
 *
 * 16 — `@timon/ui` exports `useProviderPage`: the provider a
 * `settings.provider.section` occupant is painted for, on the page of one
 * provider in Settings › AI models › Providers. API 15 shipped in 0.1.7, so a
 * new export opens a new wave. No member of `PluginContext` changes
 * (docs/SDK-COMPAT.md §112).
 *
 * 17 — the bottom-left notice cards, in the browser only: `ctx.notices`
 * (`push`, `remove`), the `notices` and `notices.card` slots, `useNotices`
 * and `useNotice` (docs/SDK-COMPAT.md §114). API 16 shipped in 0.1.8, so a
 * new export opens a new wave. Same wave: `updates.banner` and
 * `useUpdateStatus` deprecated (§115); the `updates.dialog` slot and
 * `useUpdateDialog`, the update window (§116). A manifest naming one of the
 * new slots must declare 17 (`SLOT_API_VERSIONS`). No member of the host's
 * `PluginContext` changes.
 *
 * 18 — `ctx.provider.scratch.profile(profile)`: the private folder a provider
 * keeps for one profile it launches, across its missions (the CLI's sessions
 * and settings), which only that profile's missions reach through the fence.
 * API 17 shipped in 0.1.9, so a new member opens a new wave
 * (docs/SDK-COMPAT.md §121).
 *
 * 19 — the Kanban to pull request wave. The `kanban.todo.landing` slot: the
 * badge that says where the branch of a TO DO idea's jobs stands (pull
 * request not created, open, merged, closed), read from
 * `useTodoItem().landing`; `PluginTodo.landing` and the `landing` filter of
 * `ctx.kanban.todos.list`. The `kanban.job.dialog` slot (a job's window,
 * `useJobDialog`) and the `forge.publish.dialog` slot (the "Publish on
 * GitHub" window, `usePublishDialog`, whose gestures go through the
 * signed-in person's session). `ctx.forge`, the GitHub repository of a
 * project whose integration opens pull requests, for a plugin that has
 * neither `gh` nor the project's account: `forge:read` reads its issues, open
 * pull requests and checks; `forge:propose` stores a proposed comment that a
 * signed-in person publishes or discards in the "Publish on GitHub" window,
 * never a write. Both sensitive. A manifest declaring either must declare 19.
 * The same wave opens the `project.settings` slot (a plugin's row in a
 * project's settings, `useProjectSettings`), gives a widget of the "Git"
 * stack its project (`useGitStackProject`) and the way to a TO DO idea
 * (`useTodoOpener`), which the browser half of the built-in `github-issues`
 * plugin reads, and a stacked widget its tab name, count, dot and menu.
 * These were numbered 18 and 19 while unreleased; `main` took 18 for the
 * provider profile folder first, so they all moved to 19
 * (docs/SDK-COMPAT.md §118-§120, §129).
 *
 * 20 — the platform `react` module re-exports React 19's named APIs (`use`,
 * `useActionState`, `useOptimistic`, `useTransition`, `useDeferredValue`,
 * `startTransition`, `forwardRef`, `useImperativeHandle`, `Children`,
 * `isValidElement`), in the browser only. API 19 shipped in 0.1.10, so a new
 * export opens a new wave: a plugin importing one of them declares 20, and a
 * host 19 refuses it instead of loading a browser half that dies on the
 * missing import (docs/SDK-COMPAT.md §131). The same wave adds
 * `ctx.fetchPublicImage`, an image from any public host for a plugin that
 * cannot know its hosts in advance (a mail's images and avatars), under the
 * sensitive `http:public-images` permission and the operator's
 * `pluginPolicy.publicImages`; a manifest declaring the permission must
 * declare 20. It also opens the `agent.folders` slot, an agent's or a
 * project's extra folders (`useAgentFolders`, docs/SDK-COMPAT.md §139): a
 * manifest naming it must declare 20. And a provider manifest may list up to
 * 16 `provider.credentialDirs` instead of 4; more than 4 must declare 20
 * (docs/SDK-COMPAT.md §140). The `kanban.pull.dialog` slot, a pull request's
 * detail window (`usePullRequestDialog`, docs/SDK-COMPAT.md §141), joins it:
 * a manifest naming it must declare 20.
 *
 * 21 — the `team` kind: a package that ships a team of agents as a
 * `timon-agent-import` document (`timon.team.manifest`), created through the
 * agent import, with no new member of the host's `PluginContext`. API 20
 * shipped in 0.1.12, so a new kind opens a new wave: a manifest declaring
 * `team` must declare 21, so a host 20 refuses it instead of installing a
 * plugin that does nothing.
 *
 * 22 — business events between plugins: `ctx.businessEvents.on` with the
 * sensitive `events:listen` permission and the manifest's `listens` list, and
 * the `ownerUserId` option of `ctx.businessEvents.publish` under the sensitive
 * `events:publish:users` permission. API 21 shipped in 0.1.13 knowing none of
 * them, and such a host refuses these permissions as unknown, which hides the
 * cause: a manifest using any of them must declare 22 so the refusal names it.
 * The same unreleased wave opens `ctx.google` (sensitive `google:use`, the
 * manifest's `google.scopes`): Gmail, Calendar and Drive through Google's
 * remote MCP servers, the token kept in the daemon. A manifest using either
 * must declare 22.
 * Also the `plugin` transport of `ctx.mcpServers.put`: an MCP server that is a
 * route of the plugin's own, reached by agents with their mission's identity.
 * Not a manifest field: `put` refuses it for a plugin declaring less.
 *
 * 23 — the Agents page redesign, in the browser only. A view of the Agents
 * page says how the page's view selector lists it (`view` of
 * `slots.register`, for `agents.view`) and reads the page with
 * `useAgentsView`. `agents.view` itself predates the wave and stays out of
 * `SLOT_API_VERSIONS`: a view written before it keeps loading. The canvas
 * styles use the same selector metadata and the new `agents.canvas.style`
 * slot and `useAgentsCanvasStyle` hook. The canvas's workspace selector is
 * the `agents.workspace.selector` slot, read with
 * `useAgentsWorkspaceSelector`, and a workspace's own menu on the canvas takes
 * entries through `agents.workspace.menu`, read with `useAgentsWorkspaceMenu`.
 * The page's help popup takes a line from a plugin through the
 * `agents.help.item` slot. These were numbered 18 on their branch, written
 * before `main` shipped 18 to 21, so they moved to 22, then to 23 once `main`
 * shipped 22 (docs/SDK-COMPAT.md §122-§126, §147).
 *
 * 24 — the state lines of a project, in the browser only. The
 * `project.signal` slot: one line per occupant on a project's card and in its
 * panel (git, containers, a CI, an index…), read with `useProjectSignal`,
 * painted with `ProjectSignalLine` and `ProjectSignalAction`, and the
 * problems a line reports for the project's health, its main action and the
 * Projects view's "To do" band. A manifest naming the slot must declare 24:
 * a host 23 has neither the slot nor the hook (docs/SDK-COMPAT.md §148).
 *
 * 26 — the host half can ask the operator for approval of mission spawning
 * or a declared HTTP host with `ctx.permissions.request`, and a manifest can
 * declare the remote MCP servers it may ask to attach (`mcpServers`).
 *
 * 27 — a model's context window in what a provider discovers. An entry of
 * `ModelsStrategy.discover` / `Dialect.discoverModels` may carry
 * `contextWindow` (tokens): a positive integer reaches the catalogue for a
 * model the profile gives no window, below the profile's own figure and the
 * one the user typed. Additive and not gated: an older Timon drops the field,
 * so a provider that needs the gauge filled declares 27. 25 and 26 are taken
 * by two waves not on `main` yet (docs/SDK-COMPAT.md §156, §157, §158).
 *
 * 28 — a plugin's profile on the official Responses provider. A profile
 * registered with `ctx.backends.registerProfile` on a provider the release
 * ships that serves the OpenAI Responses API (`codex`), with no command of its
 * own, a `providerConfig` whose `wireApi` is `'responses'` and an `env`
 * function that returns only the variable `providerConfig.envKey` names,
 * launches as that provider's own profile: the provider keeps the launch line,
 * the program and its identity check; the plugin only supplies the token, at
 * every launch. Everything else stays third party (no mission token, no vault,
 * no sign-in folder, `host:exec` unchanged). A profile that would run a program
 * no plugin may run (`claude`, `codex`) and does not qualify is refused at
 * registration from 28 on, and kept inactive with its reason before
 * (docs/SDK-COMPAT.md §160).
 *
 * 30 — the `standalone` block of a `page` plugin: its page installed as an app
 * of the system, with a window of its own, a name and an icon (Dock, taskbar,
 * launcher). The block is strict, unlike the manifest around it: it names what
 * the desktop writes on the system, so a misspelt key is refused rather than
 * ignored. A manifest carrying it must declare 30. 29 is taken by the
 * marketplace wave, not on `main` yet (docs/SDK-COMPAT.md §164).
 *
 * 31 — a read-only mission (`missions.spawn({ readOnly: true })`: the `plan`
 * mode at every turn, no MCP server, no pre-allow, a backend that cannot
 * guarantee it refused) and a plugin's own sealed secrets
 * (`ctx.storage.secrets`), docs/SDK-COMPAT.md §165.
 */
export const PLUGIN_API_VERSION = 31;

/** First contract that knows the `standalone` block of a `page` plugin. */
export const STANDALONE_API_VERSION = 30;

/** First contract whose `registerProfile` refuses, rather than keeps inactive, a profile that could never launch. */
export const PROFILE_LAUNCH_DIAGNOSTIC_API_VERSION = 28;

/** First contract that knows `ctx.fetchPublicImage` and the `http:public-images` permission. */
export const PUBLIC_IMAGES_API_VERSION = 20;

/** First contract that knows `ctx.businessEvents.on`, `listens` and `events:publish:users`. */
export const EVENTS_LISTEN_API_VERSION = 22;

/** First contract that knows `ctx.google`, the `google:use` permission and the `google` block. */
export const GOOGLE_API_VERSION = 22;

/** First contract whose `ctx.mcpServers.put` takes a `plugin` transport (a route of the plugin's own). */
export const MCP_PLUGIN_ROUTE_API_VERSION = 22;

/** First contract that knows the `team` kind and the `timon.team` block. */
export const TEAM_API_VERSION = 21;

/** First contract that knows `ctx.forge` and the `forge:read` / `forge:propose` permissions. */
export const FORGE_API_VERSION = 19;

/**
 * Bound on a provider manifest's `provider.credentialDirs`, for the WHOLE plugin. Every folder listed is
 * linked, writable, into the missions of the plugin's backends and is shown to the operator on the install
 * screen: the bound keeps that list short enough to be read before accepting it. 16 is four backends with
 * the four folders the product grants one of its own (`backends/builtin-declarations.ts`): a plugin
 * launches at most four programs (`provider.binaries`). The former bound, 4 for the whole plugin, stopped
 * a multi-backend plugin at its first folders (`provider-acp`, TODO #1164); a manifest listing more than
 * {@link PROVIDER_CREDENTIAL_DIRS_LEGACY_MAX} declares {@link PROVIDER_CREDENTIAL_DIRS_API_VERSION}.
 */
export const PROVIDER_CREDENTIAL_DIRS_MAX = 16;

/** What a manifest could list before {@link PROVIDER_CREDENTIAL_DIRS_API_VERSION}; an older daemon refuses more. */
export const PROVIDER_CREDENTIAL_DIRS_LEGACY_MAX = 4;

/** First contract that admits more than {@link PROVIDER_CREDENTIAL_DIRS_LEGACY_MAX} `provider.credentialDirs`. */
export const PROVIDER_CREDENTIAL_DIRS_API_VERSION = 20;

/** First contract that knows `kind: dictation` and its manifest block. */
export const DICTATION_API_VERSION = 14;

/** First contract that knows the `mascot` block and the `mascot.parts` slot (docs/AGENT-LOOK.md). */
export const MASCOT_PACK_API_VERSION = 15;

/** The slot a mascot pack's browser half registers the drawing of each part in. */
export const MASCOT_PARTS_SLOT = 'mascot.parts';

/**
 * Slots younger than the first contract, with the contract that opened them.
 * The browser half of a plugin that names one reads hooks an older client does
 * not export: declaring less would let a host that predates the slot load the
 * plugin, then its bundle dies on a missing import nobody sees.
 */
export const SLOT_API_VERSIONS: Readonly<Record<string, number>> = Object.freeze({
  notices: 17,
  'notices.card': 17,
  'updates.dialog': 17,
  'kanban.todo.landing': 19,
  'kanban.job.dialog': 19,
  'forge.publish.dialog': 19,
  'project.settings': 19,
  'chat.fence': 19,
  'agent.folders': 20,
  'kanban.pull.dialog': 20,
  'agents.canvas.style': 23,
  'agents.action.menu': 23,
  'agents.action': 23,
  'agents.node.card': 23,
  'agents.workspace.selector': 23,
  'agents.workspace.menu': 23,
  'agents.help.item': 23,
  'project.signal': 24,
});

/** A public path relative to the plugin prefix: lowercase segments or `:name` parameters, never a wildcard. */
export const PLUGIN_PUBLIC_PATH_RE = /^(\/([a-z0-9][a-z0-9-]{0,62}|:[a-zA-Z][a-zA-Z0-9]{0,30})){1,6}\/?$/;

/**
 * Cordis services a third-party plugin has the right to name in its `inject`
 * (§10.2). Everything else — `db`, `bus`, `dispatcher`… — would give direct
 * access to the core, bypassing the facades and their permission
 * checks. It is the list that closes the product.
 */
export const ALLOWED_INJECT = Object.freeze([
  'kanban',
  'missions',
  'notify',
  'storage',
  'settings',
  'events',
  'http',
  'host',
]) as readonly string[];

/** Declarable permissions (§10.3). Each opens a facade of the `PluginContext`. */
export const PLUGIN_PERMISSIONS = [
  'missions:spawn',
  'missions:read',
  'missions:control',
  'missions:transcript',
  'kanban:write',
  'kanban:read',
  'kanban:read:project',
  'kanban:delete',
  'todos:write',
  'todos:read',
  'triggers:disable',
  'triggers:read',
  'triggers:write',
  'triggers:execute',
  'routines:read',
  'routines:write',
  'pipelines:read',
  'pipelines:write',
  'pipelines:run',
  'notify',
  'storage',
  // API 15 — the plugin's own SQLite database (`ctx.sql`, manifest `migrations`).
  'storage:sql',
  'settings',
  'secrets:read',
  // API 10 — administration and system. All sensitive but `docs:read` (see the two lists below).
  'secrets:list',
  'secrets:manage',
  'secrets:broker',
  'accounts:read',
  'accounts:manage',
  // API 15 — the account provider (`ctx.accountProvider`), sensitive, signed plugins only.
  'accounts:provision',
  // API 15 — the source of the accounts' rights (`ctx.permissionSource`), sensitive, signed plugins only.
  'accounts:permissions-source',
  // API 15 — anonymous routes under the plugin's own prefix (manifest `routes.publicPaths`), sensitive.
  'http:public',
  'plugins:read',
  'plugins:manage',
  'system:read',
  'system:logs',
  'backup:read',
  'backup:manage',
  'browser:read',
  'browser:manage',
  // API 13 — recordings of the built-in browser (TODO #461). Both sensitive.
  'browser:recordings:read',
  'browser:recordings:write',
  // API 13 — the `command()` of `useBrowserChrome()` (browser half only, TODO #461).
  'browser:control',
  // API 13 — annotations of the built-in browser (TODO #468). Both sensitive.
  'browser:annotations:read',
  'browser:annotations:write',
  'docs:read',
  'license:read',
  'users:read',
  'http:outbound',
  'host:exec',
  'events:subscribe',
  'realtime:publish',
  'usage:read',
  'usage:collect',
  'backends:register',
  'events:register',
  'events:publish',
  'events:publish:users',
  // Receives the business events of another plugin, named in the manifest's `listens`. Sensitive.
  'events:listen',
  'workflows:read',
  'workflows:run',
  'workflows:triggers:register',
  'workflows:executors:register',
  'transports:register',
  'connections:read',
  'connections:write',
  'connections:register',
  'connections:users:read',
  'webhooks:receive',
  'agents:read',
  'agents:manage',
  // API 10 — identity docs, inbox, skills, MCP servers, catalogue. Sensitive
  // (SENSITIVE_PLUGIN_PERMISSIONS): `agents:docs:*` (an agent's instructions),
  // `messages:read` (private conversations), `skills:write` and
  // `mcp-servers:write` (what agents load).
  'agents:docs:read',
  'agents:docs:write',
  // API 15 — an agent's portable definition (`ctx.agents.export`). Sensitive.
  'agents:export',
  'messages:send',
  'messages:read',
  'skills:read',
  'skills:write',
  'mcp-servers:read',
  'mcp-servers:write',
  'backends:read',
  'mcp:issue',
  'ui-documents:read',
  'ui-documents:write',
  'questions:read',
  'questions:answer',
  'notifications:read',
  'notifications:write',
  'memory:read',
  'memory:write',
  'projects:read',
  'projects:manage',
  'series:read',
  'series:manage',
  'worktrees:read',
  'worktrees:manage',
  'layout:read',
  'layout:propose',
  'layout:presets',
  'chat:media',
  'chat:command',
  'onboarding:read',
  // API 14 — a dictation engine hears the user's voice (TODO #484). Sensitive.
  'dictation:engine',
  // API 19 — the GitHub repository of a project (`ctx.forge`). Both sensitive.
  'forge:read',
  'forge:propose',
  // API 20 — images from any public host (`ctx.fetchPublicImage`). Sensitive.
  'http:public-images',
  // API 22 — Gmail, Calendar and Drive of the Google accounts granted to the plugin (`ctx.google`). Sensitive.
  'google:use',
  // API 26 — asks a person to attach a server of `mcpServers` to an agent. Sensitive.
  'mcp:attach',
] as const;
export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

/**
 * Permissions that change what Timon does on the machine, act on other people's
 * work, validate an action, or hand out a secret or what an agent said, not
 * just read the plugin's own surface. Shown apart when a plugin is installed
 * (`timon plugin add`), so a plugin asking for one is read twice.
 *
 * Together with `ORDINARY_PLUGIN_PERMISSIONS` this list is EXHAUSTIVE over
 * `PLUGIN_PERMISSIONS` (`manifest.test.ts` fails on a permission in neither):
 * a new permission is classified when it is added, with its reason on its line.
 */
export const SENSITIVE_PLUGIN_PERMISSIONS = Object.freeze([
  'accounts:provision', // adds accounts to the install and opens their sessions: who holds it decides who gets in
  'accounts:permissions-source', // answers which rights every account holds
  'http:public', // opens routes to anyone, without a session
  // Work of other people
  'missions:control', // kills, forks and sends into running missions
  'missions:transcript', // reads what the agents said: prompts, summaries, message bodies, spans
  'kanban:delete', // deletes tasks
  'kanban:read:project', // reads the whole board of a granted project, not only the plugin's own tasks
  'triggers:write', // creates and edits schedules, webhooks and event rules that start agents
  'triggers:execute', // fires a trigger now
  'routines:write', // creates and edits recurring missions
  'pipelines:write', // edits pipelines that chain agents
  'pipelines:run', // starts a pipeline: agents run with their tools
  'workflows:run', // starts a workflow
  'memory:read', // what agents remember, which can hold private facts
  'memory:write', // rewrites what every agent remembers
  'agents:manage', // creates, edits and deletes agents, their tools and instructions
  'messages:send', // writes into an agent's inbox as if the owner had
  'projects:manage', // creates, edits and deletes projects
  'series:manage', // drives a series of tasks
  'worktrees:manage', // creates and removes worktrees on disk
  'skills:write', // what agents load
  'mcp-servers:write', // the tools agents load
  // What the owner trusted Timon with
  'questions:answer', // validates dangerous tool requests on the owner's behalf
  'chat:media', // puts a picture or video in the owner's conversation; an https source makes the daemon fetch it
  'chat:command', // proposes a command the owner may paste into their terminal
  'agents:docs:read', // an agent's instructions
  'agents:docs:write', // rewrites an agent's instructions
  'agents:export', // the whole definition of any agent the account may read: instructions, documents, routines
  'messages:read', // private conversations between agents
  // Secrets and access
  'secrets:read', // reads the secret values granted to the plugin
  'secrets:list', // names and grants of the vault
  'secrets:manage', // writes the vault and its grants
  'secrets:broker', // calls an API or fetches a git credential under a brokered identity
  'mcp:issue', // issues bearer tokens for the remote MCP
  'connections:users:read', // other accounts' connections and their secrets
  'events:listen', // receives the payloads another plugin publishes: reading that plugin's data
  'events:publish:users', // publishes events under another account's identity, so that account's workflows run
  'accounts:read', // lists accounts
  'accounts:manage', // disables accounts, shares subscription accounts
  'plugins:read', // which plugins and modules are installed, and in what state
  'plugins:manage', // enables and disables other plugins
  // The machine
  'host:exec', // runs binaries on the host (still behind the operator's allowlist)
  'transports:register', // a transport carries agents' replies out and outside messages in, which start missions
  'backends:register', // a backend receives the prompts routed to it, and its binary runs on the host
  'system:read', // the daemon's health and the machine report of `doctor`
  'system:logs', // daemon logs
  'backup:read', // whether and where backups run
  'backup:manage', // turns backups on
  'browser:read', // the project browsers and their state: they hold sign-ins
  'browser:manage', // starts and stops browsers
  'browser:recordings:read', // what the user did and typed in their browser, ready to become a skill
  'browser:recordings:write', // edits and deletes those recordings, masks included
  'browser:control', // drives a signed-in browsing session and can fill saved credentials
  'browser:annotations:read', // what the user pointed at in their browser, what they said about it and what the page showed
  'browser:annotations:write', // resolves, links and deletes those annotations
  'dictation:engine', // hears the user's voice and turns it into text, which may leave the window
  'forge:read', // a project's issues and pull requests, read with the project's GitHub account, private repositories included
  'forge:propose', // puts a public comment, to be published under the project's GitHub account, before a person
  'http:public-images', // GETs any public host with no allowlist: the URL it asks for is seen by that host
  'google:use', // reads, and within its scopes writes, the mail, calendar and files of the Google accounts granted to it
  'mcp:attach', // asks to give an agent the tools of a remote MCP server; each attachment waits for a person's consent
] as const satisfies readonly PluginPermission[]);

/**
 * Permissions that read or use only what the plugin, or the account it serves,
 * already owns, or that cannot do harm on their own. The counterpart of
 * `SENSITIVE_PLUGIN_PERMISSIONS`; a permission belongs to exactly one of the two.
 */
export const ORDINARY_PLUGIN_PERMISSIONS = Object.freeze([
  'missions:spawn', // the caller's own missions, bounded by the operator's `pluginPolicy.spawn`
  'missions:read', // the caller's missions and their skeleton, no content
  'kanban:write', // creates and updates tasks on the caller's own board
  'kanban:read', // the caller's own tasks
  'todos:write', // the caller's to-do notebook
  'todos:read', // the caller's to-do notebook
  'triggers:disable', // can only stop a trigger, never start or change one
  'triggers:read', // existence and shape of the caller's triggers
  'routines:read', // existence and shape of the caller's routines
  'pipelines:read', // existence and shape of the caller's pipelines
  'notify', // posts a notification to the caller
  'storage', // the plugin's own key-value store
  'storage:sql', // the plugin's own SQLite file under its data folder, never the daemon's database
  'settings', // the plugin's own declared settings
  'http:outbound', // network egress, behind the operator's `pluginPolicy.http` allowlist
  'events:subscribe', // events scoped to what the caller may see
  'realtime:publish', // pushes to the plugin's own topics
  'usage:read', // aggregated usage figures
  'usage:collect', // reports usage for a backend
  'events:register', // declares events in the plugin's own namespace
  'events:publish', // publishes events in the plugin's own namespace
  'workflows:read', // existence and shape of the caller's workflows
  'workflows:triggers:register', // adds a trigger type; nothing runs until a person wires it
  'workflows:executors:register', // adds a node type; it runs only in workflows a person started
  'connections:read', // the plugin's own connections, secrets stay in the vault
  'connections:write', // the plugin's own connections
  'connections:register', // declares a connection type
  'webhooks:receive', // inbound routes the manifest declares, signed by the plugin
  'agents:read', // agent configuration, scoped to what the caller sees
  'skills:read', // reads skills
  'mcp-servers:read', // reads MCP server declarations, secrets masked
  'backends:read', // the backend catalogue
  'ui-documents:read', // the plugin's own cards
  'ui-documents:write', // cards shown in an isolated frame
  'questions:read', // the caller's pending questions
  'notifications:read', // the caller's notifications
  'notifications:write', // dismisses the caller's notifications
  'projects:read', // the projects the caller sees
  'series:read', // the series the caller sees
  'worktrees:read', // information about a worktree
  'layout:read', // the caller's layout
  'layout:propose', // proposals the owner applies or ignores
  'layout:presets', // saves a layout preset
  'onboarding:read', // the caller's onboarding profile
  'docs:read', // the public documentation, which anyone reads on docs.timon-ai.com
  'license:read', // the edition, `lite` or `expert`, and nothing of the licence itself
  'users:read', // lets the plugin check the caller's `users:read` right; it reads nothing itself
] as const satisfies readonly PluginPermission[]);

export function isPluginPermission(value: string): value is PluginPermission {
  return (PLUGIN_PERMISSIONS as readonly string[]).includes(value);
}

/**
 * UI slot name. Deliberately a SHAPE, not a closed list: the layout
 * itself is a plugin (§10.8), so a third-party layout declares its own
 * slots. Freezing the eight v1 slots here would forbid what §10.8 explicitly
 * allows.
 */
const SlotNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)*$/, 'invalid slot name (expected: `nav.item`, `cockpit.widget`…)');

/**
 * What a plugin IS (plan §10.12). The manifest says its nature; the slots say
 * where it plugs in. Both are needed: a `widget` and an `overlay` can ship in
 * the same package, and the gallery has to name each surface it installs.
 *
 * `provider` is a plugin that brings an LLM backend (`ctx.backends.registerDialect`
 * / `registerProfile`). It occupies no slot; what it needs from the machine is
 * the `provider.binaries` it declares, which the operator authorizes at install
 * (`docs/PROVIDERS-SDK.md` §12.4).
 *
 * `dictation` (API 14) is a speech-to-text engine registered in
 * `dictation.engine`; its `dictation` block says where the voice goes, which
 * the install sheet shows (`docs/DICTATION.md`).
 *
 * `bundle` is the odd one out — it occupies nothing and installs `contains`.
 * `island` (client API 8) is a content type of the island workspace, opened
 * in a tab or a split by the user or an agent (`docs/ISLAND-WORKSPACE.md` §5).
 * `team` (API 21) occupies nothing either: it ships a team of agents as data
 * (`timon.team`), and combines with any other kind but `bundle`.
 */
export const PLUGIN_KINDS = [
  'widget',
  'page',
  'island',
  'overlay',
  'theme',
  'composer',
  'layout',
  'behavior',
  'provider',
  'dictation',
  'bundle',
  'team',
] as const;
export type PluginKind = (typeof PLUGIN_KINDS)[number];

/**
 * The slot a kind must declare to be admitted. Written here rather than in the
 * client so that a manifest whose `kind` and `client.slots` disagree is refused
 * at the door, with a message naming both — not silently loaded and then
 * rejected in the browser where nobody reads the console.
 *
 * `widget` maps to no single name: any `*.widget` zone counts, which is exactly
 * what makes a widget movable (see `slot-compat.ts`). Hence the `null` and the
 * suffix test below.
 */
const KIND_SLOT: Readonly<Record<PluginKind, string | null>> = Object.freeze({
  widget: null,
  page: 'page',
  island: 'island.content',
  overlay: 'overlay',
  theme: 'theme',
  composer: 'chat.composer',
  layout: 'root',
  behavior: null,
  provider: null,
  dictation: 'dictation.engine',
  bundle: null,
  team: null,
});

/**
 * A string kind is sugar for a one-element list. Storing the normalised list
 * means every reader — gallery, loader, tests — sees one shape.
 */
const KindSchema = z
  .union([z.enum(PLUGIN_KINDS), z.array(z.enum(PLUGIN_KINDS)).min(1)])
  .transform((k) => (Array.isArray(k) ? [...new Set(k)] : [k]));

/** Route of a `page` plugin. Absolute, lowercase, no query and no traversal. */
const RouteSchema = z
  .string()
  .regex(/^\/[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/, 'invalid route (expected: `/acme`)');

/**
 * Cover art shipped INSIDE the package, resolved against its `package.json`.
 * Never a URL: the gallery must render offline, and a remote cover would let a
 * manifest phone home the moment a list is displayed.
 */
const CoverSchema = z
  .string()
  .regex(
    /^(?!\/)(?!.*\.\.)[\w./-]+\.(png|webp|jpg|jpeg|svg)$/,
    'invalid cover (expected: a file of the package, e.g. `cover.png`)',
  );

/**
 * Gallery picto: an SVG of the package, same containment rules as `cover`.
 * SVG only, because it is painted as a MASK in the theme's text colour — only
 * its shape counts, so it follows light/dark and the accent on its own.
 */
const IconSchema = z
  .string()
  .regex(
    /^(?!\/)(?!.*\.\.)[\w./-]+\.svg$/,
    'invalid icon (expected: an SVG of the package, e.g. `icon.svg`)',
  );

/**
 * The `team` block of a team pack: its `timon-agent-import` document, a JSON
 * file of the package with the containment of `cover` (no absolute or drive
 * path, no `..`).
 */
const TeamSchema = z.object({
  manifest: z
    .string()
    .regex(
      /^(?!\/)(?!.*\.\.)[\w./-]+\.json$/,
      'invalid team manifest (expected: a JSON file of the package, e.g. `team.json`)',
    ),
});

/**
 * The `standalone` block of a `page` plugin (API 30): its page installed as an
 * app of the system. `z.strictObject`, unlike the manifest: every key ends up
 * written on the system by the desktop (a launcher's name, its icon, what its
 * window may do), so an unknown one is a mistake to name, not a future field
 * to ignore. Formats in `standalone-apps/format.ts`, contract in docs/PLUGINS.md.
 */
const PluginStandaloneSchema = z.strictObject({
  enabled: z.boolean().default(true),
  route: z.string()
    .regex(STANDALONE_ROUTE_RE, 'invalid `standalone.route` (expected a path relative to the plugin\'s `route`: `\'\'` for the page itself, or lowercase segments such as `inbox` — no leading `/`, host, scheme, query, `..`, space or control character)')
    .default(''),
  defaultName: z.string().superRefine((name, ctx) => {
    const why = standaloneAppNameProblem(name);
    if (why) ctx.addIssue({ code: 'custom', message: `invalid \`standalone.defaultName\`: ${why}` });
  }),
  icon: z.string().regex(
    /^(?!\/)(?!.*\.\.)[\w./-]+\.(svg|png)$/,
    'invalid `standalone.icon` (expected an SVG or PNG of the package, e.g. `app-icon.svg`)',
  ),
  minSize: z.strictObject({
    width: z.number().int().min(STANDALONE_MIN_SIZE.width.min).max(STANDALONE_MIN_SIZE.width.max),
    height: z.number().int().min(STANDALONE_MIN_SIZE.height.min).max(STANDALONE_MIN_SIZE.height.max),
  }).optional(),
  permissions: z.array(z.enum(STANDALONE_PERMISSIONS, {
    error: `unknown \`standalone.permissions\` entry (expected one of: ${STANDALONE_PERMISSIONS.join(', ')})`,
  })).max(STANDALONE_PERMISSIONS.length)
    .refine((list) => new Set(list).size === list.length, 'duplicate `standalone.permissions` entry')
    .default([]),
});
export type PluginStandaloneDecl = z.infer<typeof PluginStandaloneSchema>;

const PluginSettingSchema = z.object({
  key: z.string().min(1),
  type: z.enum(['string', 'number', 'boolean', 'secret']),
  label: z.string().min(1),
  /** Value offered in `/settings` as long as the user has typed nothing. */
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
});
export type PluginSetting = z.infer<typeof PluginSettingSchema>;

/**
 * An incoming webhook the plugin receives (`ctx.webhooks.on`). `auth` names
 * the signature format the HOST verifies before the handler runs: one of the
 * formats shipped in `webhook-formats.ts` (`standard` by default, `github`,
 * `stripe`…). A plugin never brings its own verification code.
 */
const PluginWebhookSchema = z.object({
  name: z.string().regex(PLUGIN_HOOK_NAME_RE, 'invalid webhook name (expected a slug: `issues`, `github-events`)'),
  auth: z.enum(WEBHOOK_FORMAT_IDS, {
    error: `unknown webhook \`auth\` (expected one of: ${WEBHOOK_FORMAT_IDS.join(', ')})`,
  }).default('standard'),
});
export type PluginWebhookDecl = z.infer<typeof PluginWebhookSchema>;

/** A bare executable name: no separator, no drive, no leading dash. */
const BINARY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

/**
 * What a `provider` plugin asks of the machine. Names only, never a path: the
 * daemon resolves them on the host's own search path and shows the operator the
 * RESOLVED path to accept (`plugins/exec-grants.ts`). The first name is the
 * binary the provider launches; the others are aliases the same program goes
 * by (`cursor-agent` / `agent`). `identity` mirrors `declares.binary.identity`
 * here because the plugin's code is not loaded yet when the operator clicks: it
 * is what the daemon holds the accepted program to before writing the allowlist.
 */
const PluginProviderSchema = z.object({
  binaries: z.array(z.object({
    name: z.string().regex(BINARY_NAME_RE, 'invalid binary name (expected a bare executable name: `cursor-agent`)'),
    aliases: z.array(z.string().regex(BINARY_NAME_RE, 'invalid binary alias')).max(4).default([]),
    identity: z.object({
      pattern: z.string(),
      args: z.array(z.string()).optional(),
      expected: z.string().optional(),
    }).superRefine((identity, ctx) => {
      const why = binaryIdentityProblem(identity, 'provider.binaries[].identity');
      if (why) ctx.addIssue({ code: 'custom', message: why });
    }).optional(),
  })).max(4).default([]),
  /**
   * Entries of the OS credential store the provider reads (`ctx.provider.osCredentials`,
   * macOS login keychain): where its CLI keeps the sign-in a file cannot show. Declared
   * so the install screen can SAY it; nothing else is readable.
   */
  osCredentials: z.array(z.object({
    service: z.string().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]+$/, 'invalid credential service'),
    account: z.string().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]+$/, 'invalid credential account').optional(),
  })).max(4).default([]),
  /**
   * Folders of the home the provider's CLI keeps its sign-in in (`declares.credentialDirs`,
   * what `ctx.provider.scratch.link` reads from). The operator sees them on the install
   * screen, and the provider can declare no others. Never the user's own key stores.
   */
  credentialDirs: z.array(z.string().superRefine((dir, ctx) => {
    // The manifest does not know which backend ids the plugin will register, so "the folder of ANOTHER
    // backend" cannot be judged here: it is judged where the folder is claimed — `registerProvider` (the
    // dialect's id) and `registerProfile` (the profile's id) — with the ids that claimant answers for.
    // Everything else (shape, the user's own key stores, a bare container) is refused at install.
    const why = credentialDirProblem(dir, Object.keys(BACKEND_HOME_DIRS));
    if (why) ctx.addIssue({ code: 'custom', message: why });
  })).max(PROVIDER_CREDENTIAL_DIRS_MAX, `at most ${PROVIDER_CREDENTIAL_DIRS_MAX} credential folders per plugin: the operator reads each one before accepting it`).default([]),
  /**
   * The backend ids a provider SHIPPED IN THE RELEASE brings, and what the product reads of each
   * before the plugin runs: the binary to look for, its sign-in folders, the first-run card, the
   * sign-in hint, the logo fragments, its place in the product's order
   * (`backends/builtin-declarations.ts`). Checked here for every manifest; read only from a
   * built-in plugin the release vouches for — a third party's is ignored, since a field of it can
   * run an installer or reserve an id.
   */
  backends: z.array(z.unknown()).max(8).optional(),
}).superRefine((provider, ctx) => {
  for (const message of providerBackendsProblems(provider)) ctx.addIssue({ code: 'custom', message, path: ['backends'] });
});
export type PluginProviderDecl = z.infer<typeof PluginProviderSchema>;

/** Slug of a dictation engine, unique within the plugin. */
const DICTATION_ENGINE_ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;

/**
 * A host a plugin reaches (a dictation engine's `egress`, an entry of `http.hosts`),
 * in the form `pluginPolicy.http.allow` takes: a bare lowercase hostname, or
 * `*.example.com` for its subdomains. Never a URL, a port or a path: the
 * operator reads it as a destination.
 */
export const POLICY_HOST_RE = /^(\*\.)?(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const DictationEngineDeclSchema = z.object({
  id: z.string().regex(DICTATION_ENGINE_ID_RE, 'invalid engine id (expected a slug: `acme-whisper`)'),
  /**
   * `page`: the engine runs in the plugin's browser half. `daemon`: the browser
   * half sends blocks of audio to the plugin's host half through `ctx.api`.
   * The desktop's native engine is the built-in occupant's alone.
   */
  runtime: z.enum(['page', 'daemon']),
  /**
   * Where the voice goes: `none` (stays in the window), `daemon` (the daemon of
   * the active machine), or the hosts it is sent to. Shown at install.
   */
  egress: z.union([
    z.enum(['none', 'daemon']),
    z.array(z.string().regex(POLICY_HOST_RE, 'invalid egress host (expected a hostname: `api.acme.com`)'))
      .min(1).max(8)
      .refine((hosts) => new Set(hosts).size === hosts.length, 'duplicate egress host'),
  ]),
});
export type PluginDictationEngineDecl = z.infer<typeof DictationEngineDeclSchema>;

/**
 * What a `dictation` plugin says of itself (API 14). `models` is a pack of
 * models for the built-in native engine: a JSON file INSIDE the package, same
 * containment as `cover` (no absolute path, no `..`); the install preview also
 * refuses one that a link takes out of the package.
 */
const PluginDictationSchema = z.object({
  engines: z.array(DictationEngineDeclSchema).max(8).default([])
    .refine((list) => new Set(list.map((e) => e.id)).size === list.length, 'duplicate engine id'),
  models: z.string()
    .regex(/^(?!\/)(?!.*\.\.)[\w./-]+\.json$/, 'invalid `models` (expected a JSON file of the package: `dictation-models.json`)')
    .optional(),
});
export type PluginDictationDecl = z.infer<typeof PluginDictationSchema>;

/** A part's slug, prefixed by the plugin id to make the id an agent's look stores (`acme-pack:cap`). */
const MascotPartSlugSchema = z.string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'invalid mascot part (expected 1 to 40 characters among a-z, 0-9 and `-`, not starting with `-`)');
const MascotPartListSchema = z.array(MascotPartSlugSchema).max(32)
  .refine((list) => new Set(list).size === list.length, 'duplicate mascot part');

/**
 * The parts a mascot pack adds (API 15), by look field: the daemon accepts
 * `<pluginId>:<part>` in an agent's `look` while the plugin is installed and
 * enabled. Ids only: the drawing is the browser half's (`mascot.parts`).
 */
const PluginMascotSchema = z.object({
  shape: MascotPartListSchema.optional(),
  color: MascotPartListSchema.optional(),
  eyes: MascotPartListSchema.optional(),
  acc: MascotPartListSchema.optional(),
}).refine((block) => Object.values(block).some((list) => list && list.length > 0), 'a `mascot` block declares at least one part');
export type PluginMascotDecl = z.infer<typeof PluginMascotSchema>;

/**
 * Why the plugin asks, shown as written on the install sheet and by
 * `timon plugin add`. One line: a line break or a control character would let
 * the plugin draw lines of its own on a sheet the operator trusts.
 */
const DeclReasonSchema = z.string().min(1).max(200)
  .regex(/^[^\u0000-\u001f\u007f]+$/, 'invalid `why` (expected one line of text, no control character)');

/**
 * A vault entry the plugin will ask for, by name (TODO #599). `read`:
 * `ctx.secrets.get` (permission `secrets:read`); `broker`: `ctx.secrets.httpCall`
 * or a git credential, the value never reaching the plugin (`secrets:broker`).
 * A declaration, not a grant: the operator still grants it, and an entry
 * missing from the vault stays to be created.
 */
const PluginSecretDeclSchema = z.object({
  name: z.string().regex(SECRET_NAME_RE, 'invalid secret name (expected an environment variable name: `ACME_TOKEN`)'),
  mode: z.enum(['read', 'broker']),
  why: DeclReasonSchema.optional(),
});
export type PluginSecretDecl = z.infer<typeof PluginSecretDeclSchema>;

/** A host the plugin's `ctx.fetch` (permission `http:outbound`) will reach (TODO #599). */
const PluginHttpHostDeclSchema = z.object({
  host: z.string().regex(POLICY_HOST_RE, 'invalid host (expected a hostname: `api.acme.com` or `*.acme.com`)'),
  why: DeclReasonSchema.optional(),
});
export type PluginHttpHostDecl = z.infer<typeof PluginHttpHostDeclSchema>;

const PluginHttpDeclSchema = z.object({
  hosts: z.array(PluginHttpHostDeclSchema).min(1).max(20)
    .refine((list) => new Set(list.map((h) => h.host)).size === list.length, 'duplicate host'),
});
export type PluginHttpDecl = z.infer<typeof PluginHttpDeclSchema>;

/** First contract whose manifest declares `mcpServers` and the `mcp:attach` permission. */
export const MCP_ATTACH_API_VERSION = 26;

/** The id of a server in `mcpServers`: a slug, unique within the manifest. */
export const PLUGIN_MCP_SERVER_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * The URL of a declared MCP server, as far as reading it can tell: `http(s)`, a
 * and no credentials, query or fragment. The address is checked again when a
 * person approves and at each launch (`mcp-url-guard.ts`).
 */
function mcpServerUrlRefusal(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return 'invalid url'; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'the url must be http or https';
  if (url.username || url.password) return 'the url must not carry credentials';
  if (/[?#]/.test(url.href)) return 'the url must not carry a query or a fragment';
  const host = url.hostname.replace(/^\[|\]$|\.$/g, '').toLowerCase();
  if (isIP(host)) return classifyAddress(host) === 'public' ? null : 'the url must use a public IP address';
  if (host.startsWith('*.') || !POLICY_HOST_RE.test(host) || host.endsWith('.localhost')) {
    return 'the url must name a public host';
  }
  return null;
}

const PluginMcpServerDeclSchema = z.strictObject({
  id: z.string().regex(PLUGIN_MCP_SERVER_ID_RE, 'invalid MCP server id (expected a slug: `acme-search`)'),
  name: z.string().min(1).max(80).regex(/^[^\u0000-\u001f\u007f]+$/, 'invalid name (expected one line of text)').optional(),
  url: z.string().max(2_048).superRefine((value, check) => {
    const refusal = mcpServerUrlRefusal(value);
    if (refusal) check.addIssue({ code: 'custom', message: refusal });
  }).transform((value) => new URL(value).href),
  why: DeclReasonSchema.optional(),
});
export type PluginMcpServerDecl = z.infer<typeof PluginMcpServerDeclSchema>;

/**
 * The Google scopes a plugin may ask for (`ctx.google`, API 22), in Google's
 * short form: only those on Timon's consent screen. `PluginGoogleScope` spells
 * this list out in the public contract.
 */
export const PLUGIN_GOOGLE_SCOPES = [
  'gmail.readonly', 'gmail.compose', 'gmail.modify',
  'calendar.calendarlist.readonly', 'calendar.events.freebusy', 'calendar.events.readonly', 'calendar.events',
  'drive.readonly', 'drive.file',
] as const;

const PluginGoogleDeclSchema = z.object({
  scopes: z.array(z.enum(PLUGIN_GOOGLE_SCOPES)).min(1).max(PLUGIN_GOOGLE_SCOPES.length)
    .refine((list) => new Set(list).size === list.length, 'duplicate scope'),
  why: DeclReasonSchema.optional(),
});
export type PluginGoogleDecl = z.infer<typeof PluginGoogleDeclSchema>;

const PluginClientSchema = z.object({
  /**
   * Slots the browser half has the right to fill. The admission is
   * done on the client side (`app/src/lib/plugin-host/slot-compat.ts`) and compares
   * the natures: declaring a `*.widget` slot opens every host zone with
   * widgets, any other name stays an exact match.
   */
  slots: z.array(SlotNameSchema).default([]),
  /** Modules outside the `PLATFORM_MODULES` baseline (§10.8) — normally empty. */
  external: z.array(z.string()).default([]),
  /** `iframe` embeds a third-party page behind a `sandbox`: never the default. */
  mode: z.enum(['esm', 'iframe']).default('esm'),
});

/**
 * The `timon` field of a plugin's `package.json`.
 *
 * `z.object` and not `z.strictObject`: an unknown key is ignored rather than
 * fatal. A manifest written for a future version of the contract must be
 * refused by its `apiVersion` — a message that names the real cause — and not
 * by an extra key, which would send the third party looking in the wrong place.
 */
export const PluginManifestSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9-]{3,40}$/, 'invalid id (expected: 3 to 40 characters among a-z, 0-9 and `-`)')
    // `/api/plugins/hooks/…` is the public webhook path: a plugin router
    // mounted there would receive unauthenticated calls.
    .refine((id) => id !== RESERVED_PLUGIN_ID, `id \`${RESERVED_PLUGIN_ID}\` is reserved`),
  /** MINIMAL contract targeted. Validated for its shape here, compared to the daemon below. */
  apiVersion: z.number().int().positive(),
  /**
   * Nature(s) of the plugin. Absent, it is inferred from `client.slots`: the
   * manifests written before Phase U stay valid without being rewritten:
   * an added field does not change the contract they declare.
   */
  kind: KindSchema.optional(),
  /** Title shown by the gallery. Default: the `id`. */
  label: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  /** Publisher shown on the detail sheet. Absent → the gallery shows the package name. */
  author: z.string().min(1).optional(),
  cover: CoverSchema.optional(),
  /** Monochrome SVG picto (24×24 grid advised) drawn on the gallery card. */
  icon: IconSchema.optional(),
  /**
   * Extra stills for the gallery carousel, same rules as `cover` (files of
   * the package, never a URL). Empty by default. The sheet shows `cover`
   * first, then these, de-duplicated.
   */
  screenshots: z.array(CoverSchema).default([]),
  permissions: z.array(z.enum(PLUGIN_PERMISSIONS)).default([]),
  client: PluginClientSchema.optional(),
  /**
   * Sockets this plugin OPENS to the others — a page that sets a widget
   * zone, a layout that sets its own slots. Declaring means claiming
   * the name: two plugins cannot open the same one.
   */
  declares: z.record(SlotNameSchema, z.enum(['single', 'list', 'keyed'])).default({}),
  /** Route mounted if `kind` contains `page`. */
  route: RouteSchema.optional(),
  /** What it changes without occupying it (`theme`…) — informative for the gallery. */
  modifies: z.array(z.string().min(1)).default([]),
  /** Ids installed by a bundle. Empty everywhere else. */
  contains: z.array(z.string().regex(/^[a-z0-9-]{3,40}$/, 'invalid `contains` id')).default([]),
  settings: z.array(PluginSettingSchema).default([]),
  /** Incoming webhooks, permission `webhooks:receive`. Optional, not
   *  defaulted: manifests built in code before it existed stay valid. */
  webhooks: z.array(PluginWebhookSchema).max(20)
    .refine((list) => new Set(list.map((w) => w.name)).size === list.length, 'duplicate webhook name')
    .optional(),
  // Entries are validated independently with the local profile schema at mount.
  backends: z.array(z.unknown()).max(100).optional(),
  /** Read for `kind: provider` only; see `PluginProviderSchema`. */
  provider: PluginProviderSchema.optional(),
  /** Read for `kind: dictation` only; see `PluginDictationSchema`. */
  dictation: PluginDictationSchema.optional(),
  /** The parts of a mascot pack (API 15); see `PluginMascotSchema`. */
  mascot: PluginMascotSchema.optional(),
  /** Read for `kind: team` only (API 21); see `TeamSchema`. */
  team: TeamSchema.optional(),
  /** Read for `kind: page` only (API 30); see `PluginStandaloneSchema`. */
  standalone: PluginStandaloneSchema.optional(),
  /**
   * The vault entries and the hosts the plugin will ask for, by name, so the
   * install sheet can show them (TODO #599). Optional and not defaulted: a
   * manifest written before them stays valid and means the same thing, and a
   * daemon that predates them ignores them. Each needs its permission
   * (`secretsHttpMismatch`).
   */
  secrets: z.array(PluginSecretDeclSchema).max(20)
    .refine((list) => new Set(list.map((s) => s.name)).size === list.length, 'duplicate secret name')
    .optional(),
  http: PluginHttpDeclSchema.optional(),
  /**
   * API 26 — remote MCP servers the plugin may ask to attach to an agent
   * (`ctx.permissions.request`, permission `mcp:attach`). A declaration attaches
   * nothing: each attachment waits for a person's consent.
   */
  mcpServers: z.array(PluginMcpServerDeclSchema).min(1).max(10)
    .refine((list) => new Set(list.map((s) => s.id)).size === list.length, 'duplicate MCP server id')
    .optional(),
  /**
   * API 15 — folder of the package holding the migrations of the plugin's own
   * database (`NNN-name.sql`, numbered from 1). Requires `storage:sql`.
   */
  migrations: z.string().min(1).max(200).optional(),
  /**
   * Business events of other plugins this plugin listens to
   * (`ctx.businessEvents.on`), by full name `<plugin>:<name>@<version>`.
   * Requires `events:listen`; a name absent from this list cannot be listened to.
   */
  listens: z.array(z.string().refine((name) => parseIntegrationId(name) !== undefined,
    'invalid event name (expected `<plugin>:<name>@<version>`, e.g. `timon-mail:mail.received@1`)')).max(50)
    .refine((list) => new Set(list).size === list.length, 'duplicate event name')
    .optional(),
  /**
   * API 15 — routes reachable without a session, under the plugin's own prefix
   * (`/api/plugins/<id>/…`), behind the core's rate limit, body ceiling and
   * cross-site refusal. Requires `http:public`.
   */
  /**
   * API 22 — the Google scopes `ctx.google` may ask for, shown with `why` on
   * the install sheet. Requires `google:use`, which requires it back.
   */
  google: PluginGoogleDeclSchema.optional(),
  routes: z.object({
    publicPaths: z.array(z.object({
      method: z.enum(['GET', 'POST']),
      path: z.string().regex(PLUGIN_PUBLIC_PATH_RE, 'a path under the plugin prefix: `/segment` or `/:param`, no wildcard'),
    })).max(10).default([]),
  }).optional(),
  license: z.object({ required: z.boolean().default(false) }).prefault({}),
});
/**
 * `kind` is always a list here, never `undefined`: `readManifest` infers it
 * when the manifest does not carry it, so that no downstream reader
 * has to redo that inference (and redo it differently).
 */
export type PluginManifest = Omit<z.infer<typeof PluginManifestSchema>, 'kind'> & { kind: PluginKind[] };

/** True for a widget host zone: `cockpit.widget`, `sidebar.left.widget`, … */
function isWidgetSlot(slot: string): boolean {
  return slot.slice(slot.lastIndexOf('.') + 1) === 'widget';
}

/**
 * Nature inferred from the slots, for a manifest older than Phase U. A
 * plugin that occupies nothing is a `behavior`: that is the case of a plugin that
 * only has a host half (job, listener), not an error.
 */
export function inferKinds(slots: readonly string[]): PluginKind[] {
  const kinds = new Set<PluginKind>();
  for (const slot of slots) {
    if (isWidgetSlot(slot)) kinds.add('widget');
    for (const kind of PLUGIN_KINDS) {
      if (KIND_SLOT[kind] === slot) kinds.add(kind);
    }
  }
  return kinds.size ? [...kinds] : ['behavior'];
}

/**
 * Consistency between what the plugin says it is and what it occupies. These rules cannot
 * live in the zod schema: they cross `kind`, `client.slots`,
 * `route` and `contains`, and the message must name both fields in
 * disagreement to be actionable.
 */
function kindMismatch(manifest: PluginManifest): string | null {
  const kinds = manifest.kind;
  const slots = manifest.client?.slots ?? [];

  if (kinds.includes('bundle')) {
    if (kinds.length > 1) {
      return `\`kind\` mixes \`bundle\` with ${kinds.filter((k) => k !== 'bundle').join(', ')} — a bundle occupies nothing, it installs \`contains\`.`;
    }
    if (!manifest.contains.length) return "`kind: bundle` without `contains` — a bundle that installs nothing is not a plugin.";
    if (slots.length) return `\`kind: bundle\` but \`client.slots\` names ${slots.join(', ')} — a bundle has no browser half.`;
  } else if (manifest.contains.length) {
    return '`contains` is only read for `kind: bundle` — use a bundle, or remove `contains`.';
  }

  const team = teamMismatch(manifest);
  if (team) return team;

  if (kinds.includes('provider')) {
    if (!manifest.permissions.includes('backends:register')) {
      return '`kind: provider` needs the permission `backends:register` — a provider that cannot register a backend is not one.';
    }
    const dirs = manifest.provider?.credentialDirs.length ?? 0;
    if (dirs > PROVIDER_CREDENTIAL_DIRS_LEGACY_MAX && manifest.apiVersion < PROVIDER_CREDENTIAL_DIRS_API_VERSION) {
      return `\`provider.credentialDirs\` lists ${dirs} folders; more than ${PROVIDER_CREDENTIAL_DIRS_LEGACY_MAX} needs \`apiVersion: ${PROVIDER_CREDENTIAL_DIRS_API_VERSION}\` or later.`;
    }
  } else if (manifest.provider) {
    return '`provider` is read only for `kind: provider`.';
  }

  const dictation = dictationMismatch(manifest);
  if (dictation) return dictation;

  const mascot = mascotMismatch(manifest);
  if (mascot) return mascot;

  const young = slots.find((slot) => (SLOT_API_VERSIONS[slot] ?? 1) > manifest.apiVersion);
  if (young) return `\`client.slots\` names \`${young}\`, which needs \`apiVersion: ${SLOT_API_VERSIONS[young]}\` or later.`;

  // The reverse of `KIND_SLOT.layout`: `root` is the whole interface, and only
  // a layout may ask for it. Without this rule a `behavior` or a `page` naming
  // `root` would replace the shell for everyone, with no choice in the
  // appearance settings and around the licence right a layout needs.
  if (slots.includes('root') && !kinds.includes('layout')) {
    return '`client.slots` names `root` but `kind` is not `layout` — only a layout replaces the whole interface.';
  }

  if (kinds.includes('page')) {
    if (!manifest.route) return '`kind: page` without `route` — a page is mounted by its route.';
    const reserved = reservedRouteSegment(manifest.route);
    if (reserved) return `\`route: ${manifest.route}\` is under \`${reserved}\`, a route of the product — a page takes a path of its own, such as one named after the plugin.`;
  } else if (manifest.route) {
    return '`route` is only read for `kind: page`.';
  }

  // A standalone app is a page in a window of its own: without a page there is nothing to open.
  if (manifest.standalone) {
    if (!kinds.includes('page')) return '`standalone` is read only for `kind: page` — the app opens the plugin\'s page in a window of its own.';
    if (manifest.apiVersion < STANDALONE_API_VERSION) return `\`standalone\` needs \`apiVersion: ${STANDALONE_API_VERSION}\` or later.`;
  }

  for (const kind of kinds) {
    if (kind === 'widget') {
      if (!slots.some(isWidgetSlot)) {
        return "`kind: widget` but `client.slots` names no `*.widget` zone.";
      }
      continue;
    }
    const required = KIND_SLOT[kind];
    if (required && !slots.includes(required)) {
      return `\`kind: ${kind}\` but \`client.slots\` does not name \`${required}\` — this slot admits exact names only, a \`*.widget\` zone does not stand in for it.`;
    }
  }

  return null;
}

/**
 * A team pack is data: its agents come from the `team` document and are
 * created through the agent import, so a pure one (no other kind) carries no
 * code and asks for nothing. Combined with another kind, the plugin part
 * follows the rules of that kind; with `bundle` it is refused above, as every
 * mix with a bundle is (a bundle may list a team pack in `contains`). `main`
 * and `exports` live outside the manifest: `pureTeamCode` checks them.
 */
function teamMismatch(manifest: PluginManifest): string | null {
  const kinds = manifest.kind;
  if (!kinds.includes('team')) return manifest.team ? '`team` is read only for `kind: team`.' : null;
  if (manifest.apiVersion < TEAM_API_VERSION) return `\`kind: team\` needs \`apiVersion: ${TEAM_API_VERSION}\` or later.`;
  if (!manifest.team) return '`kind: team` without a `team` block — `team.manifest` names the document of its agents.';
  if (kinds.length > 1) return null;
  if (manifest.client) return 'a pure `kind: team` pack has no `client` — it ships no code; combine it with another kind to ship one.';
  if (manifest.permissions.length) return 'a pure `kind: team` pack declares no `permissions` — it ships no code that could use them.';
  return null;
}

/** `main` or `exports` in the package of a pure team pack: code it may not ship. */
function pureTeamCode(manifest: PluginManifest, packageJson: unknown): string | null {
  if (manifest.kind.length !== 1 || manifest.kind[0] !== 'team') return null;
  if (typeof packageJson !== 'object' || packageJson === null) return null;
  const field = (['main', 'exports'] as const).find((key) => key in packageJson);
  return field ? `a pure \`kind: team\` pack has no \`${field}\` — it ships no code; combine it with another kind to ship one.` : null;
}

/**
 * A dictation engine hears the user's voice: what it is, where the voice goes
 * and who may hear it are settled at the door, before the install sheet shows
 * anything. The slot is checked in BOTH directions: `kind: widget` naming
 * `dictation.engine` would otherwise reach the engine registry without the
 * block that tells the operator where the voice goes.
 */
function dictationMismatch(manifest: PluginManifest): string | null {
  const slots = manifest.client?.slots ?? [];
  if (!manifest.kind.includes('dictation')) {
    if (manifest.dictation) return '`dictation` is read only for `kind: dictation`.';
    if (slots.includes('dictation.engine')) return '`client.slots` names `dictation.engine` but `kind` is not `dictation`.';
    return null;
  }
  if (manifest.apiVersion < DICTATION_API_VERSION) {
    return `\`kind: dictation\` needs \`apiVersion: ${DICTATION_API_VERSION}\` or later.`;
  }
  if (!manifest.permissions.includes('dictation:engine')) {
    return '`kind: dictation` needs the permission `dictation:engine` — an engine hears the user\'s voice, the operator must see it asked.';
  }
  const block = manifest.dictation;
  if (!block || (!block.engines.length && !block.models)) {
    return '`kind: dictation` needs a `dictation` block with at least one engine or a `models` pack — it says where the voice goes.';
  }
  for (const engine of block.engines) {
    if (Array.isArray(engine.egress) && !manifest.permissions.includes('http:outbound')) {
      return `engine \`${engine.id}\` sends the voice to ${engine.egress.join(', ')} but the plugin does not declare \`http:outbound\`.`;
    }
    if (engine.runtime === 'daemon' && engine.egress === 'none') {
      return `engine \`${engine.id}\` runs in the daemon, so the voice leaves the window: \`egress: none\` cannot be true.`;
    }
  }
  return null;
}

/**
 * A mascot pack's ids and their drawing travel apart — the manifest says
 * which parts exist, the browser half draws them in `mascot.parts` — so both
 * must be there: ids without a drawing would be stored and drawn as the
 * default, a drawing without ids would be offered then refused at save.
 */
function mascotMismatch(manifest: PluginManifest): string | null {
  const slots = manifest.client?.slots ?? [];
  if (!manifest.mascot) {
    return slots.includes(MASCOT_PARTS_SLOT) ? `\`client.slots\` names \`${MASCOT_PARTS_SLOT}\` but the manifest has no \`mascot\` block declaring the parts.` : null;
  }
  if (manifest.apiVersion < MASCOT_PACK_API_VERSION) {
    return `\`mascot\` needs \`apiVersion: ${MASCOT_PACK_API_VERSION}\` or later.`;
  }
  if (!slots.includes(MASCOT_PARTS_SLOT)) {
    return `\`mascot\` declares parts but \`client.slots\` does not name \`${MASCOT_PARTS_SLOT}\`, where the browser half draws them.`;
  }
  return null;
}

/**
 * A declared secret or host is something the plugin will do, so the
 * permission that lets it do so must be asked too: otherwise the sheet would
 * show a name the plugin can never use, and the operator would grant it for
 * nothing. The reverse is not required: a permission without a declaration is
 * how every manifest written before TODO #599 reads.
 */
function secretsHttpMismatch(manifest: PluginManifest): string | null {
  for (const secret of manifest.secrets ?? []) {
    const needed = secret.mode === 'read' ? 'secrets:read' : 'secrets:broker';
    if (!manifest.permissions.includes(needed)) {
      return `secret \`${secret.name}\` is declared with \`mode: ${secret.mode}\` but the plugin does not declare \`${needed}\`.`;
    }
  }
  const hosts = manifest.http?.hosts ?? [];
  if (hosts.length && !manifest.permissions.includes('http:outbound')) {
    return `\`http.hosts\` names ${hosts.map((h) => h.host).join(', ')} but the plugin does not declare \`http:outbound\`.`;
  }
  const servers = manifest.mcpServers ?? [];
  if (servers.length && !manifest.permissions.includes('mcp:attach')) {
    return `\`mcpServers\` names ${servers.map((s) => s.id).join(', ')} but the plugin does not declare \`mcp:attach\`.`;
  }
  // Unlike a host, the permission alone names nothing a person could consent to.
  if (manifest.permissions.includes('mcp:attach') && !servers.length) {
    return 'the plugin declares `mcp:attach` but no server in `mcpServers`.';
  }
  return null;
}

/**
 * A `daemon` engine is served by the plugin's host half (`ctx.api` routes): a
 * package without one would be admitted, then fail at the first dictation.
 * Judged by the loader, which alone knows whether a host half exists.
 */
export function dictationHostProblem(manifest: Pick<PluginManifest, 'dictation'>, hasHostHalf: boolean): string | null {
  if (hasHostHalf) return null;
  const engine = manifest.dictation?.engines.find((e) => e.runtime === 'daemon');
  return engine
    ? `engine \`${engine.id}\` runs in the daemon but the plugin has no host half (\`main\` or \`index.js\`) to serve its \`ctx.api\` routes.`
    : null;
}

/**
 * Where each engine of a dictation plugin sends the voice, one English line
 * per engine, for the install sheets (`timon plugin add`, the gallery's
 * preview). Empty for any other plugin.
 */
export function dictationEgressLines(manifest: Pick<PluginManifest, 'kind' | 'dictation'>): string[] {
  if (!manifest.kind.includes('dictation') || !manifest.dictation) return [];
  const lines = manifest.dictation.engines.map((engine) => {
    const where = engine.egress === 'none' ? 'stays in this window'
      : engine.egress === 'daemon' ? 'is sent to the daemon of the active machine'
      : `is sent to ${engine.egress.join(', ')}`;
    return `${engine.id}: your voice ${where}`;
  });
  if (manifest.dictation.models) lines.push('models: brings models for the built-in engine; your voice stays on this machine');
  return lines;
}

/**
 * Refusal codes. They are taken as they are by the loader to compose
 * `skipped:<code>` (§10.5), so renaming them changes a value exposed by
 * `/api/capabilities` — it is a contract, not an internal label.
 */
export type ManifestErrorCode = 'manifest' | 'api-version' | 'forbidden-inject';

export type ManifestResult =
  | { ok: true; manifest: PluginManifest }
  | { ok: false; code: ManifestErrorCode; message: string };

function fail(code: ManifestErrorCode, message: string): ManifestResult {
  return { ok: false, code, message };
}

/** The raw manifest field of a `package.json`, without validation. */
export function manifestField(packageJson: unknown): unknown {
  if (typeof packageJson !== 'object' || packageJson === null || Array.isArray(packageJson)) return undefined;
  return (packageJson as Record<string, unknown>)[BRAND.manifestKey];
}

/**
 * Validates the `timon` field of a plugin's `package.json`.
 *
 * `inject` is passed separately because it does not live in the manifest: it is the
 * host half (`lib/index.js`) that exports it, Cordis-style. The loader will
 * read it when importing the module; it is checked here so that the rule and
 * its message hold in a single place.
 */
export function readManifest(
  packageJson: unknown,
  opts: { inject?: readonly string[] } = {},
): ManifestResult {
  const field = manifestField(packageJson);
  if (field === undefined) {
    return fail('manifest', `no \`${BRAND.manifestKey}\` field in package.json — this package is not a ${BRAND.displayName} plugin`);
  }

  const parsed = PluginManifestSchema.safeParse(field);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.length ? i.path.join('.') : '<root>'}: ${i.message}`)
      .join('; ');
    return fail('manifest', `invalid \`${BRAND.manifestKey}\` field — ${details}`);
  }
  const manifest: PluginManifest = {
    ...parsed.data,
    kind: parsed.data.kind ?? inferKinds(parsed.data.client?.slots ?? []),
  };

  // Additive: only a contract MORE RECENT than the daemon's is refused.
  if (manifest.apiVersion > PLUGIN_API_VERSION) {
    return fail(
      'api-version',
      `plugin \`${manifest.id}\`: apiVersion ${manifest.apiVersion} is too recent — this daemon implements contract ${PLUGIN_API_VERSION}. ` +
        `Install a version of ${BRAND.displayName} that implements contract ${manifest.apiVersion}.`,
    );
  }

  if (manifest.backends && typeof packageJson === 'object' && packageJson !== null
    && 'main' in packageJson) {
    return fail('manifest', 'a declarative provider pack must not declare `main`');
  }
  if (manifest.backends && !manifest.permissions.includes('backends:register')) {
    return fail('manifest', '`backends` requires permission `backends:register`');
  }
  if (manifest.routes?.publicPaths.length && !manifest.permissions.includes('http:public')) {
    return fail('manifest', '`routes.publicPaths` requires permission `http:public`');
  }
  if (manifest.migrations && !manifest.permissions.includes('storage:sql')) {
    return fail('manifest', '`migrations` requires permission `storage:sql`');
  }
  // Listening and publishing for a named account are contract 22: a manifest written for an older one cannot know them.
  if (manifest.apiVersion < EVENTS_LISTEN_API_VERSION) {
    if (manifest.permissions.includes('events:listen')) {
      return fail('manifest', `permission \`events:listen\` (listening to another plugin's business events) needs \`apiVersion: ${EVENTS_LISTEN_API_VERSION}\` or later`);
    }
    if (manifest.listens !== undefined) {
      return fail('manifest', `\`listens\` (listening to another plugin's business events) needs \`apiVersion: ${EVENTS_LISTEN_API_VERSION}\` or later`);
    }
    if (manifest.permissions.includes('events:publish:users')) {
      return fail('manifest', `permission \`events:publish:users\` (publishing a business event for a named account) needs \`apiVersion: ${EVENTS_LISTEN_API_VERSION}\` or later`);
    }
  }
  if (manifest.listens?.length && !manifest.permissions.includes('events:listen')) {
    return fail('manifest', '`listens` requires permission `events:listen`');
  }
  if (manifest.webhooks?.length && !manifest.permissions.includes('webhooks:receive')) {
    return fail('manifest', '`webhooks` requires permission `webhooks:receive`');
  }
  // `ctx.forge` is contract 19: a manifest written for an older one cannot know it.
  const forge = manifest.permissions.find((permission) => permission === 'forge:read' || permission === 'forge:propose');
  if (forge && manifest.apiVersion < FORGE_API_VERSION) {
    return fail('manifest', `permission \`${forge}\` needs \`apiVersion: ${FORGE_API_VERSION}\` or later`);
  }
  // `ctx.google` is contract 22; the permission and the block go together.
  if ((manifest.permissions.includes('google:use') || manifest.google) && manifest.apiVersion < GOOGLE_API_VERSION) {
    return fail('manifest', `\`ctx.google\` (permission \`google:use\`, block \`google\`) needs \`apiVersion: ${GOOGLE_API_VERSION}\` or later`);
  }
  if (manifest.google && !manifest.permissions.includes('google:use')) {
    return fail('manifest', '`google` requires permission `google:use`');
  }
  if (manifest.permissions.includes('google:use') && !manifest.google) {
    return fail('manifest', 'permission `google:use` requires a `google` block naming the scopes the plugin asks for');
  }
  if ((manifest.permissions.includes('mcp:attach') || manifest.mcpServers) && manifest.apiVersion < MCP_ATTACH_API_VERSION) {
    return fail('manifest', `\`mcpServers\` and permission \`mcp:attach\` need \`apiVersion: ${MCP_ATTACH_API_VERSION}\` or later`);
  }
  // `ctx.fetchPublicImage` is contract 20: a manifest written for an older one cannot know it.
  if (manifest.permissions.includes('http:public-images') && manifest.apiVersion < PUBLIC_IMAGES_API_VERSION) {
    return fail('manifest', `permission \`http:public-images\` needs \`apiVersion: ${PUBLIC_IMAGES_API_VERSION}\` or later`);
  }
  // A format other than `standard` is contract 8: a daemon that predates it
  // refuses the manifest on its apiVersion, with a message naming the cause.
  const formatted = manifest.webhooks?.find((w) => w.auth !== 'standard');
  if (formatted && manifest.apiVersion < WEBHOOK_FORMATS_API_VERSION) {
    return fail('manifest', `webhook \`${formatted.name}\`: \`auth: ${formatted.auth}\` needs \`apiVersion: ${WEBHOOK_FORMATS_API_VERSION}\` or later`);
  }

  const mismatch = kindMismatch(manifest) ?? pureTeamCode(manifest, packageJson);
  if (mismatch) return fail('manifest', `plugin \`${manifest.id}\`: ${mismatch}`);
  const declared = secretsHttpMismatch(manifest);
  if (declared) return fail('manifest', `plugin \`${manifest.id}\`: ${declared}`);

  const forbidden = forbiddenInject(manifest.id, opts.inject ?? []);
  if (forbidden) return fail(forbidden.code, forbidden.message);

  return { ok: true, manifest };
}

/**
 * Check of a host half's `inject` (§10.2), isolated from the rest because it
 * happens later than the manifest: `inject` lives in `lib/index.js`, so
 * the loader only knows it AFTER importing the module — but always
 * BEFORE calling its `apply`. A single writing of the rule, two moments.
 *
 * Returns `null` when everything named is allowed.
 */
export function forbiddenInject(
  id: string,
  inject: readonly string[],
): { code: 'forbidden-inject'; message: string } | null {
  const forbidden = inject.filter((s) => !ALLOWED_INJECT.includes(s));
  if (!forbidden.length) return null;
  return {
    code: 'forbidden-inject',
    message:
      `plugin \`${id}\`: \`inject\` names a forbidden capability (${forbidden.join(', ')}) — ` +
      `a third-party plugin may only inject ${ALLOWED_INJECT.join(', ')}.`,
  };
}
