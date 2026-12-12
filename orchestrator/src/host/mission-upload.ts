import { constants, lstatSync, readlinkSync, realpathSync, type BigIntStats } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { config } from '../config/load.js';
import { TIMON_HOME } from '../paths.js';
import { backendStateDirs, DEFAULT_DENY_HOME_DIRS, fenceAccess, PROTECTED_HOME_DIRS, type FencePolicy } from './isolation.js';
import { pathWithin } from './mission-writable.js';

type Root = { path: string; real: string; inTimonHome: boolean };
export type MissionUploadScope = {
  roots: readonly Root[];
  timonHomes: readonly string[];
  refused: readonly string[];
  fence?: FencePolicy;
};

function localAbsolute(path: string): boolean {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path) || path.includes('\0')) return false;
  if (process.platform !== 'win32') return true;
  // Drive-relative paths, device namespaces and alternate data streams do
  // not name ordinary files on a local volume.
  return /^[a-z]:[\\/]/i.test(path) && !path.slice(2).includes(':')
    && !path.split(/[\\/]/).some((part) => part !== '.' && /[ .]$/.test(part));
}

function canonical(path: string): string | null {
  if (!localAbsolute(path)) return null;
  try {
    const real = realpathSync.native(path);
    return localAbsolute(real) ? real : null;
  } catch {
    return null;
  }
}

const contains = (root: string, path: string): boolean => pathWithin(process.platform, root, path);

function allowedChild(root: string, path: string): boolean {
  const child = relative(root, path);
  return contains(root, path) && child !== '' && !child.split(sep).some((part) => part.startsWith('.'));
}

/** Snapshot the launch's folders before the CLI can change a symlink.
 *  A live mission is required to use this view of the host filesystem. */
export function missionUploadScope({
  cwd, extraDirs, tmpDir, fence, home = homedir(), timonHome = TIMON_HOME,
}: {
  cwd?: string | null;
  extraDirs: readonly string[];
  tmpDir: string | null;
  fence?: FencePolicy;
  home?: string;
  timonHome?: string;
}): MissionUploadScope {
  const realHome = canonical(timonHome) ?? timonHome;
  const protectedPaths = [
    ...[...DEFAULT_DENY_HOME_DIRS, ...PROTECTED_HOME_DIRS, ...backendStateDirs()]
      .map((path) => join(home, path)),
    ...config().host.isolation.deny.map((path) => resolve(path.startsWith('~/') ? join(home, path.slice(2)) : path)),
    ...(process.platform === 'linux' ? ['proc', 'sys', 'dev'].map((dir) => join(parse(home).root, dir)) : []),
  ].filter((path) => path !== timonHome);
  const refused = [...new Set(protectedPaths.flatMap((path) => [path, canonical(path) ?? path]))];
  const roots: Root[] = [];
  for (const raw of new Set([cwd, ...extraDirs, tmpDir])) {
    if (!raw || !localAbsolute(raw)) continue;
    const path = resolve(raw);
    const real = canonical(path);
    if (!real || real === parse(real).root || refused.some((entry) => contains(entry, path) || contains(entry, real))) continue;
    const inTimonHome = contains(timonHome, path) || contains(realHome, real);
    if (inTimonHome) {
      // Only a launch's own scratch or working directory can be under the
      // Timon home. An alias must keep its place below that home.
      if (!contains(timonHome, path) || real !== join(realHome, relative(timonHome, path))) continue;
      const workDir = raw === cwd && ['worktrees', 'workspace', 'workflows'].some((dir) => {
        const zone = join(timonHome, dir);
        return allowedChild(zone, path) || (dir === 'workspace' && path === zone);
      });
      if (!workDir && raw !== tmpDir) continue;
    }
    if (fence && !fenceAccess(fence, real).read) continue;
    roots.push({ path, real, inTimonHome });
  }
  return { roots, refused, timonHomes: [timonHome, realHome], ...(fence ? { fence } : {}) };
}

export class MissionUploadError extends Error {
  constructor(readonly code: 'file-denied' | 'file-too-large' | 'bad-request', message: string) {
    super(message);
  }
}

function checkedPath(scope: MissionUploadScope, raw: string): string {
  if (raw.length > 4096 || !localAbsolute(raw) || raw.split(/[\\/]/).includes('..')) {
    throw new MissionUploadError('bad-request', 'upload paths must be absolute local paths without parent segments');
  }
  const path = resolve(raw);
  const roots = scope.roots.filter((root) => allowedChild(root.path, path) || allowedChild(root.real, path));
  const real = roots.length ? canonical(path) : null;
  // Re-check the canonical spelling against the same root. An alias within
  // one folder must not transfer its grant to a different folder.
  const inTimonHome = scope.timonHomes.some((home) => contains(home, path) || (real !== null && contains(home, real)));
  if (!real || !roots.some((root) => root.inTimonHome === inTimonHome
    && real.startsWith(root.real + sep) && allowedChild(root.real, real))
    || scope.refused.some((entry) => contains(entry, path) || contains(entry, real))
    || (scope.fence && !fenceAccess(scope.fence, real).read)) {
    throw new MissionUploadError('file-denied', 'upload file is not readable inside the mission folders');
  }
  return real;
}

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.ctimeNs === b.ctimeNs;
}

function parentStats(path: string): Array<[string, BigIntStats]> {
  const parents: Array<[string, BigIntStats]> = [];
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const stat = lstatSync(dir, { bigint: true });
    if (!stat.isDirectory()) throw new MissionUploadError('file-denied', 'upload file changed while opening');
    parents.push([dir, stat]);
    if (dirname(dir) === dir) return parents;
  }
}

/** Verify the opened object before reading it and bound the read on that
 *  same descriptor. A file can grow or be renamed after its size check. */
export async function readMissionUpload(scope: MissionUploadScope, raw: string, remaining: number): Promise<Buffer<ArrayBuffer>> {
  const real = checkedPath(scope, raw);
  try {
    // Outside Linux, verify each parent kept its identity and change time
    // throughout the open since there is no procfs name for the descriptor.
    const parents = process.platform === 'linux' ? [] : parentStats(real);
    const before = lstatSync(real, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n) {
      throw new MissionUploadError('file-denied', 'an upload must be a regular file with one hard link');
    }
    const file = await open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const opened = await file.stat({ bigint: true });
      const resolvedFd = process.platform === 'linux'
        ? readlinkSync(join('/proc/self/fd', String(file.fd))) // portability: Linux procfs, checked above
        : canonical(real);
      if (resolvedFd !== real || !opened.isFile() || opened.nlink !== 1n || !sameFile(before, opened)
        || parents.some(([dir, stat]) => !sameFile(stat, lstatSync(dir, { bigint: true })))) {
        throw new MissionUploadError('file-denied', 'upload file changed while opening');
      }
      if (opened.size > remaining) throw new MissionUploadError('file-too-large', 'upload files exceed the 10 MiB limit per call');
      const bytes = Buffer.alloc(Number(opened.size) + 1);
      let total = 0;
      while (total < bytes.length) {
        const { bytesRead } = await file.read(bytes, total, bytes.length - total, total);
        if (bytesRead === 0) break;
        total += bytesRead;
      }
      if (total > remaining) throw new MissionUploadError('file-too-large', 'upload files exceed the 10 MiB limit per call');
      if (BigInt(total) !== opened.size) throw new MissionUploadError('file-denied', 'upload file changed while reading');
      return bytes.subarray(0, total);
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof MissionUploadError) throw error;
    throw new MissionUploadError('file-denied', 'upload file could not be opened safely');
  }
}
