import type { Router, RequestHandler, Request } from 'express';
import { ZodError } from 'zod';
import { dbApi } from '../../db.js';
import { listAgents } from '../../agent.js';
import { readRoles } from '../../projects.js';
import { previewTaskRouting, resolveTaskLlm, type TaskLlmCache } from '../../dispatcher.js';
import { activeProfiles, installedProfiles, inactiveProfiles, registeredBackendOwners } from '../../backends/registry.js';
import { saveBackendOverlay } from '../../backends/overlays.js';
import { modelPreferences, mergeModelPreferences } from '../../backends/model-preferences.js';
import { discoveredModels } from '../../backends/model-discovery.js';
import { reloadLocalBackends } from '../../backends/local-profiles.js';
import { scopedDb } from '../../users/scoped-db.js';
import { viewerFromRequest } from '../../users/identity.js';
import { requireProviderAccess } from '../../users/provider-access.js';
import { refuseBackendChange } from './change-gate.js';
import { apiError } from '../../api-error.js';

type FileView = {
  id: string; models: { slug: string; label: string; hidden?: boolean; addedAt?: number }[];
  [key: string]: unknown;
};
type FileListing = { backends: FileView[]; protocols: unknown[] };

type Usages = {
  agents: { id: string; label: string }[];
  routines: { id: string; label: string; enabled: boolean }[];
  tasks: { id: string; label: string }[];
};

/**
 * What uses each backend, read once per request. Resolving a pending task's
 * backend reads its agent, its project's roles and its series from disk: done
 * once per backend, a list of a dozen backends repeated every read a dozen
 * times, and each save on a provider page waited seconds for it.
 */
function usageIndex(req: Request): (id: string) => Usages {
  const index = new Map<string, Usages>();
  const entry = (id: string): Usages => {
    let usages = index.get(id);
    if (!usages) { usages = { agents: [], routines: [], tasks: [] }; index.set(id, usages); }
    return usages;
  };
  const agents = listAgents();
  const byName = new Map(agents.map((agent) => [agent.name, agent]));
  for (const agent of agents) if (agent.backend) entry(agent.backend).agents.push({ id: agent.name, label: agent.name });
  const roles = new Map<string, ReturnType<typeof readRoles>>();
  for (const routine of dbApi.listRoutines()) {
    const agent = byName.get(routine.agent_name);
    const project = routine.project ?? agent?.project;
    if (project && !roles.has(project)) roles.set(project, readRoles(project));
    const backend = (project ? roles.get(project)?.[routine.task_type] : undefined)?.backend ?? agent?.backend;
    if (backend) entry(backend).routines.push({ id: routine.id, label: routine.name, enabled: !!routine.enabled });
  }
  const cache: TaskLlmCache = { cfg: new Map(), roles: new Map(), series: new Map(), modelBackend: new Map() };
  for (const task of scopedDb(viewerFromRequest(req)).listTasks('PENDING')) {
    const backend = resolveTaskLlm(task, cache, previewTaskRouting(task).agent).backend;
    const row = { id: task.id, label: task.title };
    entry(backend).tasks.push(row);
    if (task.fallback_backend_override && task.fallback_backend_override !== backend) entry(task.fallback_backend_override).tasks.push(row);
  }
  return (id) => index.get(id) ?? { agents: [], routines: [], tasks: [] };
}

export function registerManagedBackendRoutes(router: Router, files: () => FileListing, updateCustom: RequestHandler): void {
  router.use('/api/backends/manage', (req, res, next) => {
    // Models, names, pictures, switching on and off: the `full` level (`users/provider-access.ts`).
    if (!requireProviderAccess(req, res, 'full')) return;
    if (refuseBackendChange(req, res)) return;
    next();
  });

  const listing = (req: Request) => {
    reloadLocalBackends();
    const custom = files();
    const owners = registeredBackendOwners().profiles;
    const active = new Map(activeProfiles().map((entry) => [entry.profile.id, entry.profile]));
    const reasons = new Map(inactiveProfiles().map((entry) => [entry.id, entry.reason]));
    const overlays = new Map(dbApi.listBackendOverlays().map((entry) => [entry.id, entry]));
    const bundled = installedProfiles().filter((profile) => owners[profile.id] !== 'local-file').map((profile, index) => {
      const overlay = overlays.get(profile.id);
      const preferences = modelPreferences(profile.id);
      const discovered = discoveredModels(profile.id);
      // What the product knows without the user's hand-typed windows, so the
      // form can show what a correction overrides.
      const detected = new Map(mergeModelPreferences(profile.models, discovered)
        .map((model) => [model.slug, model.contextWindow]));
      const models = mergeModelPreferences(profile.models, discovered, preferences?.models, preferences?.removed)
        .map((model) => {
          const window = detected.get(model.slug);
          return window ? { ...model, detectedContextWindow: window } : model;
        });
      const selected = preferences?.defaultModel === undefined ? profile.defaultModel : preferences.defaultModel;
      return {
        id: profile.id, origin: owners[profile.id] ? 'plugin' : 'builtin',
        label: overlay?.label ?? profile.label,
        icon: overlay?.icon === '' ? null : overlay?.icon ?? profile.icon ?? null,
        brand: overlay?.brand === '' ? null : overlay?.brand ?? profile.brand ?? null,
        disabled: !!(overlay?.disabled ?? profile.disabled), rank: overlay?.rank ?? profile.rank ?? index,
        active: active.has(profile.id), reason: reasons.get(profile.id) ?? null,
        models, defaultModel: selected && models.some((model) => model.slug === selected && !model.hidden)
          ? selected : models.find((model) => !model.hidden)?.slug ?? null,
        warnings: [], protocol: null, baseUrl: null, file: null, hasVaultKey: false,
      };
    });
    const usagesOf = usageIndex(req);
    const backends = [...bundled, ...custom.backends.map((entry, index) => ({
      ...entry, origin: 'file', rank: typeof entry.rank === 'number' ? entry.rank : bundled.length + index,
    }))].map((entry) => ({ ...entry, usages: usagesOf(entry.id) }));
    return { backends: backends.sort((a, b) => a.rank - b.rank), protocols: custom.protocols };
  };

  router.get('/api/backends/manage', (req, res) => { res.json(listing(req)); });
  router.patch('/api/backends/manage/:id', (req, res, next) => {
    const id = String(req.params['id'] ?? '');
    reloadLocalBackends();
    const origin = registeredBackendOwners().profiles[id];
    if (origin === 'local-file') { updateCustom(req, res, next); return; }
    if (!installedProfiles().some((profile) => profile.id === id)) {
      res.status(404).json(apiError('backend_unknown', 'Unknown backend'));
      return;
    }
    try {
      saveBackendOverlay(id, req.body);
      res.json({ backend: listing(req).backends.find((entry) => entry.id === id) });
    } catch (error) {
      if (error instanceof ZodError) {
        const fields = error.issues.map((issue) => issue.path.join('.') || 'body');
        res.status(400).json({ ...apiError('invalid_fields', 'Unsupported or invalid backend fields', { fields: fields.join(', ') }), fields });
        return;
      }
      const detail = error instanceof Error ? error.message : 'Backend update failed';
      res.status(409).json(apiError('backend_update_failed', detail, { detail }));
    }
  });
}
