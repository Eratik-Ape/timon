// The `timon` field of a plugin's `package.json`. Spelled out from the daemon's zod schema
// of the manifest, which validates it: deriving it (`z.infer`) would put zod and the
// daemon's manifest checks in every plugin's types. A compile-time guard in the daemon
// proves that both say the same thing.
import type { PluginGoogleDecl } from './google.js';
import type { PluginPermission } from './permissions.js';

// Kept equal to the daemon's own constant by a compile-time guard: bump both together.
// The minor of this package's version is this number (see docs/SDK-COMPAT.md).
/**
 * The plugin API version this SDK describes. A manifest declares the minimum
 * it targets (`apiVersion`); a Timon daemon accepts any manifest whose
 * `apiVersion` is `<=` its own. The minor of `@timon-ai/sdk`'s version is this
 * number.
 */
export const PLUGIN_API_VERSION = 31;

/**
 * What a plugin is; spelled out from `PLUGIN_KINDS`. Not exported by the SDK:
 * `@inline` writes its values out where the reference uses it.
 * @inline
 */
export type PluginKind =
  | 'widget'
  | 'page'
  | 'island'
  | 'overlay'
  | 'theme'
  | 'composer'
  | 'layout'
  | 'behavior'
  | 'provider'
  | 'dictation'
  | 'bundle'
  | 'team';

/** A setting the plugin declares, edited in `/settings`. */
export type PluginSetting = {
  key: string;
  type: 'string' | 'number' | 'boolean' | 'secret';
  label: string;
  /** Proposed in `/settings` until the user enters a value. */
  default?: string | number | boolean | undefined;
};

/** An incoming webhook (`ctx.webhooks.on`); `auth` names the signature format the host verifies. */
export type PluginWebhookDecl = {
  name: string;
  auth: 'standard' | 'github' | 'gitea' | 'forgejo' | 'gitlab' | 'stripe' | 'slack' | 'shopify' | 'linear' | 'discord' | 'meta';
};

/**
 * What a `provider` plugin asks of the machine: names, never paths. Not
 * exported by the SDK: `@inline` writes it out where the reference uses it.
 * @inline
 */
export type PluginProviderDecl = {
  binaries: {
    name: string;
    aliases: string[];
    identity?: {
      pattern: string;
      args?: string[] | undefined;
      expected?: string | undefined;
    } | undefined;
  }[];
  osCredentials: {
    service: string;
    account?: string | undefined;
  }[];
  /**
   * Folders of the home (relative, no `..`, never the user's own key stores) the provider's CLI keeps its
   * sign-in in. At most 16 for the whole plugin; more than 4 needs `apiVersion: 20`.
   */
  credentialDirs: string[];
  backends?: unknown[] | undefined;
};

/**
 * The two dictation blocks, held as members of a carrier type rather than
 * declared as aliases of their own: `contract-surface.json` records them as
 * the daemon's schema prints them, expanded, and an alias of an object literal
 * prints by its name. A member read through an indexed access carries no alias,
 * the way a `z.infer` does not. `'daemon'` comes before `'none'` for the same
 * record: a union prints its literals in the order the checker first met them.
 */
type DictationShapes = {
  engine: {
    id: string;
    runtime: 'page' | 'daemon';
    /** Where the voice goes: nowhere, the daemon, or these hosts. Shown at install. */
    egress: 'daemon' | 'none' | string[];
  };
  decl: {
    engines: {
      id: string;
      runtime: 'page' | 'daemon';
      egress: 'daemon' | 'none' | string[];
    }[];
    models?: string | undefined;
  };
};

/** One speech-to-text engine of a `dictation` plugin. */
export type PluginDictationEngineDecl = DictationShapes['engine'];

/** What a `dictation` plugin says of itself (API 14). */
export type PluginDictationDecl = DictationShapes['decl'];

/**
 * The parts a mascot pack adds (API 15), by look field: slugs, each stored in
 * an agent's look as `<pluginId>:<slug>` while the plugin is installed and
 * enabled. The drawing is registered by the browser half in `mascot.parts`.
 */
export type PluginMascotDecl = {
  shape?: string[] | undefined;
  color?: string[] | undefined;
  eyes?: string[] | undefined;
  acc?: string[] | undefined;
};

/**
 * A vault entry the plugin will ask for, by name: `read` for `ctx.secrets.get`
 * (needs `secrets:read`), `broker` for `ctx.secrets.httpCall` or a git
 * credential (needs `secrets:broker`). `why` is shown as written at install.
 * A declaration, not a grant: the operator still grants it.
 */
export type PluginSecretDecl = {
  name: string;
  mode: 'read' | 'broker';
  why?: string | undefined;
};

/** A host the plugin's `ctx.fetch` will reach (needs `http:outbound`), in the form of `pluginPolicy.http.allow`. */
export type PluginHttpHostDecl = {
  host: string;
  why?: string | undefined;
};

/** The hosts the plugin will reach, shown at install. */
export type PluginHttpDecl = {
  hosts: PluginHttpHostDecl[];
};

/**
 * What the window of a standalone app may ask the desktop for (API 30):
 * system notifications, a count on its icon, an icon in the system tray, and
 * staying above other windows. Shown when the app is installed; the desktop
 * grants none of them to a window whose plugin did not declare it.
 */
export type PluginStandalonePermission = 'notifications' | 'badge' | 'tray' | 'alwaysOnTop';

/**
 * API 30 — `kind: page` only: the plugin's page installed as an app of the
 * system, with its own window, name and icon (Dock, taskbar, launcher).
 *
 * - `enabled`: offered as an app; `false` keeps the block without offering it.
 * - `route`: the page the window opens, RELATIVE to the plugin's `route`:
 *   `''` for the page itself, else lowercase segments (`inbox`, `inbox/unread`).
 *   Never a leading `/`, a host, a scheme, a query, `..`, a space or a control
 *   character.
 * - `defaultName`: the name offered at install, one that is a valid file name
 *   on Windows, macOS and Linux (1 to 64 characters).
 * - `icon`: an SVG or PNG file of the package (`app-icon.svg`).
 * - `minSize`: the smallest size of the window, in pixels.
 * - `permissions`: what the window may ask the desktop for.
 *
 * The block refuses keys it does not know.
 */
export type PluginStandaloneDecl = {
  enabled: boolean;
  route: string;
  defaultName: string;
  icon: string;
  minSize?: {
    width: number;
    height: number;
  } | undefined;
  permissions: PluginStandalonePermission[];
};

/**
 * API 26 — a remote MCP server the plugin may ask to attach to an agent (needs
 * `mcp:attach`). `url` is a public `http(s)` endpoint without credentials,
 * a query or a fragment. Timon checks the address at approval and at each launch.
 */
export type PluginMcpServerDecl = {
  id: string;
  name?: string | undefined;
  url: string;
  why?: string | undefined;
};

/** One anonymous path: `GET` or `POST`, relative to `/api/plugins/<id>`, `/segment` or `/:param`. */
export type PluginPublicPathDecl = { method: 'GET' | 'POST'; path: string };

export type PluginRoutesDecl = { publicPaths: PluginPublicPathDecl[] };

/**
 * A plugin manifest once read: `kind` is always a list, deduced when the
 * package omits it.
 */
// Spelled out as one object rather than as the daemon's `Omit<…> & { kind }`: an
// intersection with an unexported base left the SDK reference with no field to list. The
// guard compares it to the daemon's type flattened, so the two forms still agree.
export type PluginManifest = {
  id: string;
  apiVersion: number;
  kind: PluginKind[];
  label?: string | undefined;
  description?: string | undefined;
  author?: string | undefined;
  cover?: string | undefined;
  icon?: string | undefined;
  screenshots: string[];
  permissions: PluginPermission[];
  client?: {
    slots: string[];
    external: string[];
    mode: 'esm' | 'iframe';
  } | undefined;
  declares: Record<string, 'single' | 'list' | 'keyed'>;
  route?: string | undefined;
  modifies: string[];
  contains: string[];
  settings: PluginSetting[];
  webhooks?: PluginWebhookDecl[] | undefined;
  backends?: unknown[] | undefined;
  provider?: PluginProviderDecl | undefined;
  dictation?: PluginDictationDecl | undefined;
  mascot?: PluginMascotDecl | undefined;
  /** API 21 — `kind: team` only: the package file holding its `timon-agent-import` document. */
  team?: {
    manifest: string;
  } | undefined;
  /** API 30 — `kind: page` only: the page installed as an app of the system. */
  standalone?: PluginStandaloneDecl | undefined;
  secrets?: PluginSecretDecl[] | undefined;
  http?: PluginHttpDecl | undefined;
  /** API 26 — remote MCP servers `ctx.permissions.request` may ask to attach to an agent. Requires `mcp:attach`. */
  mcpServers?: PluginMcpServerDecl[] | undefined;
  /** API 15 — folder of the package holding the migrations of `ctx.sql` (`NNN-name.sql`). Requires `storage:sql`. */
  migrations?: string | undefined;
  /** API 22 — business events of other plugins listened to (`ctx.businessEvents.on`), full names `<plugin>:<name>@<version>`. Requires `events:listen`. */
  listens?: string[] | undefined;
  /** API 22 — the Google scopes `ctx.google` may ask for, and why. Requires `google:use`. */
  google?: PluginGoogleDecl | undefined;
  /** API 15 — routes reachable without a session, under the plugin prefix. Requires `http:public`. */
  routes?: PluginRoutesDecl | undefined;
  license: {
    required: boolean;
  };
};
