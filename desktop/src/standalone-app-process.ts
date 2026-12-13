/**
 * The process of a standalone app, apart from Timon's (docs/PLUGINS.md,
 * "Standalone apps"): on macOS the process of the app's own bundle
 * (`mac-app-process.ts`), on Linux Timon's executable started with
 * `--timon-app=<id>` (`linux-app-process.ts`). A process of its own is what
 * the system ties to the app's launcher: a Dock tile on macOS, a dock icon
 * apart from Timon's on Linux, where a window belongs to its process as much
 * as to its class.
 *
 * It opens the app's window and nothing of Timon: no daemon, no tray, no
 * links of its own. Its data folder is its own (`app-profiles/<id>` under
 * Timon's), and with it its single-instance lock: Timon and the daemon never
 * see it. The person's session comes from Timon, on stdin (`mac-app-handoff.ts`).
 * A second start of the same app finds the lock taken and hands its handoff
 * to the running one, which shows its window again.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app, clipboard, dialog, Menu, session, shell, systemPreferences, type MenuItemConstructorOptions,
} from 'electron';
import { rasterizeInHiddenWindow } from './app-install-electron.js';
import { WINDOW_BACKGROUND, windowScheme } from './appearance.js';
import { contextMenuTemplate } from './context-menu.js';
import { externalUrl } from './external-links.js';
import {
  MAC_APP_HANDOFF_MAX_BYTES, isQuitHandoff, isRereadHandoff, parseMacAppHandoff, type MacAppOpenHandoff,
} from './mac-app-handoff.js';
import { reloadShortcut } from './reload-shortcuts.js';
import { parseMailtoLink } from './standalone-link.js';
import { StandaloneWindows, type StandaloneWindowsDeps } from './standalone-windows.js';
import { probeUi, StartupView } from './startup-view.js';
import { readUiZoom, stepUiZoom, writeUiZoom, zoomShortcut, type UiZoomFactor } from './ui-zoom.js';
import { LEAVE as UNLOAD_LEAVE, unloadPrompt } from './unload-prompt.js';
import { windowFrameless } from './window-frame.js';
import { LOCAL_MACHINE_ID, withMachineHeader } from './window-machine.js';
import { installWindowPermissions, microphoneAccess } from './window-permissions.js';

/** Timon's own data folder for its shell (`main.ts`): the apps' folders live under it. */
export function shellUserData(home: string): string {
  return join(home, 'desktop-profile');
}

/** What differs between the systems; the rest of the app's process is the same everywhere. */
export interface AppProcess {
  id: string;
  /** The name the app goes by until its own is read (the prompt before a page with unsaved changes closes). */
  name: string;
  /** Timon's home: the interface size and the mode are Timon's. */
  home: string;
  /** The app's data folder: its lock, its session, its window's place, the person's answers. */
  profile: string;
  log(line: string): void;
  /** The application menu, or `null` for none. */
  menu: MenuItemConstructorOptions[] | null;
  /** Started without a handoff: Timon is asked to start the app, with one. */
  askTimon(): void;
  /** "Open Timon" and a page of Timon reached from the app: `false` when none may open. */
  openInTimon(handoff: MacAppOpenHandoff, route: string): boolean;
  mailto: StandaloneWindowsDeps['mailto'];
  /** Where the email app is recorded, when it is not this app's alone (Linux: Timon receives the links). */
  mailHome?: string;
}

const STDIN_WAIT_MS = 3_000;
/** How long after `ready` an email link LaunchServices opened the app with may still arrive. */
const LINK_WAIT_MS = 500;
const PENDING_MAIL_FILE = 'pending-mailto.json';
const PENDING_MAIL_MAX_AGE_MS = 2 * 60_000;
const SESSION_COOKIE = 'timon_session';

/** Stdin's text, read to its end or for `STDIN_WAIT_MS` at most; '' for a terminal or `/dev/null`. */
function readStdin(): Promise<string> {
  return new Promise((done) => {
    if (process.stdin.isTTY) { done(''); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (): void => {
      clearTimeout(timer);
      process.stdin.removeAllListeners('data');
      process.stdin.pause();
      done(size > MAC_APP_HANDOFF_MAX_BYTES ? '' : Buffer.concat(chunks).toString('utf8'));
    };
    const timer = setTimeout(finish, STDIN_WAIT_MS);
    process.stdin.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAC_APP_HANDOFF_MAX_BYTES) chunks.push(chunk);
    });
    process.stdin.once('end', finish);
    process.stdin.once('error', finish);
  });
}

function savePendingMail(profile: string, mailto: string): void {
  try {
    writeFileSync(join(profile, PENDING_MAIL_FILE), JSON.stringify({ mailto, at: Date.now() }), { mode: 0o600 });
  } catch { /* the message opens without its link */ }
}

/** The email link an earlier start of this app left for this one, once. */
function takePendingMail(profile: string): string | null {
  const path = join(profile, PENDING_MAIL_FILE);
  if (!existsSync(path)) return null;
  try {
    const { mailto, at } = JSON.parse(readFileSync(path, 'utf8')) as { mailto?: unknown; at?: unknown };
    if (typeof at !== 'number' || Date.now() - at > PENDING_MAIL_MAX_AGE_MS) return null;
    return parseMailtoLink(mailto);
  } catch {
    return null;
  } finally {
    rmSync(path, { force: true });
  }
}

/**
 * Runs the app's process once its system set it up (name, data folder,
 * switches, all before `ready`). Reads the handoff, takes the app's lock or
 * hands the handoff to the process holding it, then opens the window.
 */
export function runStandaloneAppProcess(p: AppProcess): void {
  const { id, log } = p;
  let standalone: StandaloneWindows | null = null;
  let waitingMail: string | null = null;
  // macOS hands an email link over by event; elsewhere it never fires.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    const mailto = parseMailtoLink(url);
    if (!mailto) return;
    if (standalone) void standalone.open(id, { mailto });
    else waitingMail = mailto;
  });
  // The process ends when its app's window closes (`allClosed`), not before: a hidden helper window closing is no reason.
  app.on('window-all-closed', () => undefined);

  void readStdin().then(async (text) => {
    const handoff = parseMacAppHandoff(text);
    if (!handoff) {
      await app.whenReady();
      await new Promise((done) => { setTimeout(done, LINK_WAIT_MS); });
      if (waitingMail) savePendingMail(p.profile, waitingMail);
      log('[app] started without Timon: asking Timon to start it');
      p.askTimon();
      app.quit();
      return;
    }
    // A running app receives what this start was given; this one leaves.
    if (!app.requestSingleInstanceLock(handoff) || isQuitHandoff(handoff) || isRereadHandoff(handoff)) {
      app.quit();
      return;
    }
    await app.whenReady();
    standalone = openApp(p, handoff);
    const mailto = handoff.mailto ?? takePendingMail(p.profile) ?? waitingMail ?? undefined;
    await standalone.open(id, mailto ? { mailto } : {});
  }).catch((error: unknown) => {
    log(`[app] failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    app.exit(1);
  });
}

/** The app's window and everything around it, once Electron is ready. */
function openApp(p: AppProcess, first: MacAppOpenHandoff): StandaloneWindows {
  const { id, home, log } = p;
  let handoff = first;
  let zoom: UiZoomFactor = readUiZoom(home);
  const origin = handoff.origin;
  const appSession = session.defaultSession;

  const applyCookies = async (from: MacAppOpenHandoff): Promise<void> => {
    for (const cookie of from.cookies) {
      // No expiry: a cookie of this run only, never written to the disk.
      await appSession.cookies.set({ url: origin, ...cookie }).catch((error: unknown) => {
        log(`[app] the cookie ${cookie.name} was not taken (${error instanceof Error ? error.message : String(error)})`);
      });
    }
  };
  void applyCookies(handoff);

  Menu.setApplicationMenu(p.menu ? Menu.buildFromTemplate(p.menu) : null);
  appSession.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: withMachineHeader(details, (contentsId) => windows.pinnedFor(contentsId)) });
  });

  const setZoom = (factor: UiZoomFactor): number => {
    zoom = factor;
    writeUiZoom(home, factor);
    windows.applyZoom(factor);
    return factor;
  };

  const frameless = windowFrameless(process.env);
  const windows: StandaloneWindows = new StandaloneWindows({
    home: p.profile,
    ...(p.mailHome === undefined ? {} : { mailHome: p.mailHome }),
    preload: fileURLToPath(new URL('./standalone-preload.cjs', import.meta.url)),
    frameless,
    origin: () => origin,
    daemonUp: () => true,
    zoom: () => zoom,
    setZoom,
    stepZoom: (direction) => setZoom(stepUiZoom(zoom, direction)),
    background: (scheme) => WINDOW_BACKGROUND[scheme ?? windowScheme(home, LOCAL_MACHINE_ID)],
    startup: (contents, url) => new StartupView(contents, url, {
      locale: () => handoff.locale,
      scheme: () => windowScheme(home, LOCAL_MACHINE_ID),
      frameless,
      probe: probeUi,
      sleep: (ms) => new Promise((done) => { setTimeout(done, ms); }),
      now: Date.now,
      onGiveUp: () => log('[standalone] the interface did not answer: the app window says so'),
      onLoaded: (loaded) => log(`[standalone] app window loaded: ${new URL(loaded).pathname}`),
    }),
    launchCommand: { file: process.execPath, args: [] },
    windowsIcon: () => null,
    rasterize: rasterizeInHiddenWindow,
    openInTimon: (route) => p.openInTimon(handoff, route),
    openExternal: (url) => { void shell.openExternal(url); },
    locale: () => handoff.locale,
    contextMenu: (params, contents) => contextMenuTemplate(params, contents, handoff.locale, {
      openExternal: (url) => { const external = externalUrl(url); if (external) void shell.openExternal(external); },
      copyText: (text) => clipboard.writeText(text),
    }),
    onKey: (input, contents) => {
      const direction = zoomShortcut(input, process.platform);
      if (direction) { setZoom(stepUiZoom(zoom, direction)); return true; }
      const reload = reloadShortcut(input, process.platform);
      if (!reload) return false;
      if (reload === 'force') contents.reloadIgnoringCache();
      else contents.reload();
      return true;
    },
    onWheelZoom: (direction) => { setZoom(stepUiZoom(zoom, direction)); },
    confirmLeave: (w): boolean => dialog.showMessageBoxSync(w, unloadPrompt(handoff.locale, windows.appName(id) ?? p.name)) === UNLOAD_LEAVE,
    log,
    allClosed: () => app.quit(),
    mailto: p.mailto,
  });
  windows.installIpc();
  installWindowPermissions(appSession, {
    windowOrigin: () => origin,
    // Every page of this process is the app's: Timon's own rules never apply here.
    isWindow: () => false,
    microphone: microphoneAccess(process.platform, systemPreferences),
    log,
    appWindow: (contents, permission, isMainFrame, requesting) => windows.webPermission(contents, permission, isMainFrame, requesting),
  });

  app.on('second-instance', (_event, _argv, _cwd, data: unknown) => {
    const next = parseMacAppHandoff(data);
    if (next && isQuitHandoff(next)) { log('[app] asked to quit'); app.quit(); return; }
    // The app's name or logo changed: the window shows them, without coming to the front.
    if (next && isRereadHandoff(next)) { windows.reread(id); return; }
    if (next && next.origin === origin) {
      handoff = next;
      void applyCookies(next);
    }
    void windows.open(id, next?.mailto ? { mailto: next.mailto } : {});
  });
  // A click on the Dock tile with the window closed or hidden (macOS).
  app.on('activate', () => { void windows.open(id); });
  // The session leaves with the process, whatever the server set since.
  let cleared = false;
  app.on('will-quit', (event) => {
    if (cleared) return;
    event.preventDefault();
    cleared = true;
    void appSession.cookies.remove(origin, SESSION_COOKIE).catch(() => undefined)
      .then(() => appSession.cookies.flushStore())
      .catch(() => undefined)
      .finally(() => app.quit());
  });
  return windows;
}
