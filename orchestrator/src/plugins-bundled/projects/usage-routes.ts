/**
 * `GET /api/projects/:slug/usage?since=7d` (issue #87): the tokens a project
 * consumed over a period, per backend and per account. Served to the CLI
 * (`timon project usage`) and to the project page.
 *
 * `since` is a relative bound (`30m`, `12h`, `7d`, `2w`), an ISO date or an
 * epoch in milliseconds; default 7 days. Reading needs `projects:read`; never
 * anonymous.
 */
import type express from 'express';
import { z } from 'zod';
import { apiError } from '../../api-error.js';
import { parseTimeBound } from '../../mission-search.js';
import { projectUsage } from '../../project-usage.js';
import { listProjects } from '../../projects.js';
import { rejectUnlessAny } from '../../users/identity.js';

const SlugSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const DEFAULT_SINCE = '7d';

export function registerProjectUsageRoutes(app: express.IRouter): void {
  app.get('/api/projects/:slug/usage', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.auth) { res.status(401).json({ error: 'unauthorized' }); return; }
    if (rejectUnlessAny(req, res, ['projects:read', 'projects:manage'])) return;
    const raw = String(req.params.slug ?? '');
    const slug = SlugSchema.safeParse(raw);
    if (!slug.success || !listProjects().includes(slug.data)) {
      res.status(404).json(apiError('project_not_found', `project not found: ${raw}`));
      return;
    }
    const given = typeof req.query.since === 'string' && req.query.since.trim() ? req.query.since : DEFAULT_SINCE;
    const now = Date.now();
    const since = parseTimeBound(given, now);
    // A bound that is not understood is refused: silently reading "everything" would show a wrong figure.
    if (since === null || since > now) {
      res.status(400).json(apiError('usage_since_invalid', `invalid since: ${given}`));
      return;
    }
    res.json(projectUsage(slug.data, since, now));
  });
}
