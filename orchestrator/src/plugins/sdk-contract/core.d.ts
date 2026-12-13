// Generated from packages/sdk/src/contract/core.ts by packages/sdk/scripts/gen-daemon-contract.mjs: do not edit.
/**
 * Log, storage, settings and host execution shapes of `PluginContext`.
 */
export type PluginLog = {
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
};
export type PluginStorage = {
    kv: {
        get<T = unknown>(key: string): Promise<T | undefined>;
        set(key: string, value: unknown): Promise<void>;
        del(key: string): Promise<void>;
        list(prefix?: string): Promise<{
            key: string;
            value: unknown;
        }[]>;
    };
    /** `~/.timon/plugins-data/<id>/`, created on first access. */
    readonly dir: string;
    /**
     * API 31 — the plugin's own secrets: a token it received, a key it was given
     * once. Sealed at rest with the vault's key, readable by this plugin only,
     * never listed by `kv.list`, never sent to a browser, dropped when another
     * package takes the id. Same `storage` permission as `kv`. `name` is
     * `^[A-Za-z0-9_.-]{1,64}$`; a value is a non-empty string of at most
     * 8192 characters. Never log a value, even cut.
     */
    readonly secrets: {
        get(name: string): Promise<string | undefined>;
        set(name: string, value: string): Promise<void>;
        delete(name: string): Promise<void>;
    };
};
/** A prepared statement of the plugin's own database. Parameters bind positionally or by name. */
export type PluginSqlStatement = {
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
    run(...params: unknown[]): {
        changes: number;
        lastInsertRowid: number;
    };
};
/**
 * The plugin's own SQLite database (API 15, permission `storage:sql`): a file of
 * its own under its data folder, migrated by the core from the manifest's
 * `migrations` folder before `apply`. Synchronous, like the queries it runs.
 * `ATTACH`, `DETACH` and `load_extension` are refused.
 */
export type PluginSqlDatabase = {
    prepare(sql: string): PluginSqlStatement;
    /** Runs `fn` in one transaction: everything or nothing. */
    transaction<T>(fn: () => T): T;
};
export type PluginSettingValue = string | number | boolean | undefined;
export type PluginExecResult = {
    code: number;
    stdout: string;
    stderr: string;
};
/**
 * What `ctx.host.exec`, `ctx.fetch`, `ctx.missions.spawn` and the provider
 * services reject with when the operator's plugin policy (`pluginPolicy`)
 * refuses the call — distinct from an undeclared permission. The class lives in
 * the daemon, so a plugin cannot `instanceof` it: it tells it by `name`, and
 * `rule` names what refused.
 */
export interface PluginPolicyError extends Error {
    readonly name: 'PluginPolicyError';
    readonly pluginId: string;
    readonly rule: string;
}
export type PluginUser = {
    id: string;
    email: string;
    name: string;
    is_superadmin: boolean;
};
/**
 * API 20 — what stands behind the current `ctx.router()` request, without
 * naming it. `person`: someone signed in at a screen (a session, or a paired
 * device relaying one). `mission`: an agent's mission, with the token issued to
 * it. `service`: any other credential (the daemon token of the CLI and the MCP
 * servers, a plugin's or a system token). No id, no token: `ctx.user()` names
 * the account, this only says how it reached the plugin.
 */
export type PluginCaller = {
    kind: 'person' | 'mission' | 'service';
};
