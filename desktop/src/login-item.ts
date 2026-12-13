import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Opening at login is what makes the tray useful, so the app asks for it, but
 * once per data directory and never again: the person's later choice, made in
 * the OS (Task Manager, Settings, System Settings → Login Items), is theirs.
 *
 * Calling `setLoginItemSettings({ openAtLogin: true })` at every start undid
 * that choice. On Windows, Electron rewrites the `Run` value and, `enabled`
 * defaulting to true, deletes the `StartupApproved\Run` value that Task Manager
 * writes to mark the entry Disabled; on macOS it adds back a login item the
 * person removed.
 */
export interface LoginItemApp {
  getLoginItemSettings(): { openAtLogin: boolean };
  setLoginItemSettings(settings: { openAtLogin: boolean }): void;
}

/** Written the first time the app decides, next to `dock-icon.json`; its presence is the whole record. */
export const LOGIN_ITEM_FILE = 'login-item.json';

export type LoginItemOutcome =
  /** Linux: Electron has no login item there, nothing to decide. */
  | 'unsupported'
  /** Already decided on an earlier start: whatever the OS says now is the person's choice. */
  | 'decided-before'
  /** First decision, on an update from a version that predates the record: the OS is left as the person has it (entry removed or Disabled included), only the record is written. */
  | 'update-left-alone'
  /** First decision, a new install, and the entry is already there: kept as the OS has it, Disabled included. */
  | 'kept'
  /** First decision, a new install, no entry yet: registered, this once. */
  | 'registered'
  /** The record could not be written: asking now would ask again at every start, so nothing is asked. */
  | 'unrecorded';

/**
 * `freshInstall` is what tells a new install from an update of one that predates
 * the record (0.1.13 and earlier wrote no `login-item.json`): the person may
 * have removed Timon from the login items long before, and an update is no
 * reason to put it back. The caller knows it from the data directory, before
 * the daemon writes anything into it.
 */
export function registerLoginItemOnce(
  app: LoginItemApp,
  home: string,
  platform: NodeJS.Platform,
  freshInstall: boolean,
): LoginItemOutcome {
  if (platform !== 'win32' && platform !== 'darwin') return 'unsupported';
  try {
    // `wx` makes the check and the record one step: two launches cannot both decide.
    writeFileSync(join(home, LOGIN_ITEM_FILE), `${JSON.stringify({ decidedAt: Date.now() })}\n`, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'decided-before' : 'unrecorded';
  }
  if (!freshInstall) return 'update-left-alone';
  // On Windows `openAtLogin` reads the `Run` value only, so an entry the person
  // set to Disabled still counts as registered here, and is left alone.
  if (app.getLoginItemSettings().openAtLogin) return 'kept';
  app.setLoginItemSettings({ openAtLogin: true });
  return 'registered';
}

/**
 * The uninstall turns the entry off and drops the record. A reinstall that keeps
 * this data directory is not a new install (its configuration is still there),
 * so it records again without registering: the entry stays off until the person
 * turns it on.
 */
export function forgetLoginItemDecision(home: string): void {
  rmSync(join(home, LOGIN_ITEM_FILE), { force: true });
}
