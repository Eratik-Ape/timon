/**
 * Native Electron Chromium shared with remote clients through the daemon.
 *
 * The container engine this module used to drive (one Chromium container per
 * project behind Traefik) is gone (GH #127). An install that used it may still
 * hold its containers: they are removed once at boot, on a host where Docker
 * answers.
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ModuleManifest } from '../../kernel/registry.js';
import { registerReconcileRule } from '../../reconcile.js';
import { registerNativeBrowserRoutes, watchMissionBrowserLanes } from './native-routes.js';
import { getHost } from '../../host/index.js';
import { leftoverLegacyNetwork, removeLegacyBrowserContainers } from '../../legacy-browser-cleanup.js';

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Order token: the native browser routes are mounted (`@timon/browser-recording` waits for it). */
    '@timon/browser-embedded': Record<string, never>;
  }
}

export const manifest: ModuleManifest = {
  name: '@timon/browser-embedded',
  tier: 'opt',
  requires: [],
  inject: ['http', 'db'],
  // Browser access is included in every edition. Profile authorization still applies.
};

export const name = manifest.name;
export const inject = manifest.inject;

export function apply(ctx: Context): void {
  // Mounted at the root: the routes already carry their public prefix,
  // moving them would break the front proxy, the CLI and the agents.
  const routes = registerNativeBrowserRoutes(ctx.http.router());
  ctx.effect(() => watchMissionBrowserLanes(routes));
  ctx.provide('@timon/browser-embedded', {});

  if (!getHost().capabilities().includes('containers')) return;

  ctx.effect(() => registerReconcileRule({
    name: 'legacy-browser-containers',
    invariant: 'No container of the removed container browser engine is left on the host.',
    cadence: 'boot',
    run: () => {
      removeLegacyBrowserContainers();
      const network = leftoverLegacyNetwork();
      if (network) {
        console.log(`[browser] the old browser engine left the unused Docker network "${network}"; remove it with "docker network rm ${network}" unless your own Traefik stack uses it`);
      }
    },
  }));
}
