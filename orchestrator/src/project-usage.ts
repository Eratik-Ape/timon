/**
 * What a project consumed (issue #87): input and output tokens per backend and
 * per subscription account over a period, summed from the `result` events of
 * the missions that ran the project's tasks.
 *
 * Not read from `missions.tokens_in/out`: those columns hold the LAST turn's
 * figure (each `result` overwrites them), so they cannot be summed over time.
 * The events keep every turn, with its timestamp.
 *
 * Two shapes of `usage` exist. Most backends report a turn's own tokens; Codex
 * reports a figure that is cumulative for the session (see ai-timon/timon#445),
 * so a plain sum inflates it many times over. Such a provider marks its result
 * with `usage_scope: 'session'` (the core never guesses it from the name); for
 * those results a turn is the difference with the previous result of the same
 * session. Results stored before the mark existed are counted as reported.
 */
import { db } from './db.js';
import { loadConfig } from './agent.js';
import { getBackendAccount } from './backends/accounts.js';
import { defaultBackendName } from './backends/index.js';
import { splitBackendInstance } from './backends/instance-id.js';

export type UsageTokens = {
  input_tokens: number;
  output_tokens: number;
  /** Prompt tokens served from the cache. Reported apart: Claude does not count
   *  them in `input_tokens`, Codex does. */
  cache_read_tokens: number;
  cache_creation_tokens: number;
  /** Turns (results) counted. */
  turns: number;
};

export type ProjectUsageRow = UsageTokens & {
  /** Base backend id (`claude`, `codex`…). */
  backend: string;
  /** Account id, null for the backend's default sign-in. */
  account: string | null;
  account_name: string | null;
};

export type ProjectUsage = {
  project: string;
  since: number;
  until: number;
  rows: ProjectUsageRow[];
  total: UsageTokens;
};

type Counters = { input: number; output: number; cacheRead: number; cacheCreation: number };

/** One step of a mission's history, in event order. */
export type UsageStep =
  | { kind: 'switch'; backend: string }
  | { kind: 'result'; at: number; usage: Counters | null; /** `usage_scope: 'session'`: counted from the session's start. */ cumulative?: boolean };

function emptyTokens(): UsageTokens {
  return { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, turns: 0 };
}

function add(into: UsageTokens, c: Counters): void {
  into.input_tokens += c.input;
  into.output_tokens += c.output;
  into.cache_read_tokens += c.cacheRead;
  into.cache_creation_tokens += c.cacheCreation;
  into.turns += 1;
}

/** A turn's own counters out of the session's running ones; a counter that went
 *  down means a new session started, so its value is the turn. */
function turnOf(current: Counters, previous: Counters | null): Counters {
  if (!previous) return current;
  const step = (cur: number, prev: number): number => (cur >= prev ? cur - prev : cur);
  return {
    input: step(current.input, previous.input),
    output: step(current.output, previous.output),
    cacheRead: step(current.cacheRead, previous.cacheRead),
    cacheCreation: step(current.cacheCreation, previous.cacheCreation),
  };
}

/**
 * Folds one mission's history into per-instance token totals for the results
 * that fall in `[since, until]`. A result before `since` is still read: for a
 * cumulative backend it is the baseline of the first one inside the period.
 * `startBackend` is the backend instance the mission began on; a `switch` step
 * moves the following results to another one and starts a new session.
 */
export function foldMissionUsage(
  startBackend: string,
  steps: readonly UsageStep[],
  since: number,
  until: number,
  into: Map<string, UsageTokens>,
): void {
  let backend = startBackend;
  let previous: Counters | null = null;
  for (const step of steps) {
    if (step.kind === 'switch') {
      backend = step.backend;
      previous = null;
      continue;
    }
    if (!step.usage) continue;
    const cumulative = step.cumulative === true;
    const turn = cumulative ? turnOf(step.usage, previous) : step.usage;
    if (cumulative) previous = step.usage;
    if (step.at < since || step.at > until) continue;
    let bucket = into.get(backend);
    if (!bucket) { bucket = emptyTokens(); into.set(backend, bucket); }
    add(bucket, turn);
  }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

type MissionRow = { id: string; agent_name: string; backend_override: string | null };
type EventRow = {
  type: string;
  timestamp: number;
  tin: unknown; tout: unknown; tread: unknown; tmake: unknown;
  usage: string | null;
  scope: unknown;
  backend: string | null;
  previous_backend: string | null;
};

const missionsStmt = db.prepare(
  `SELECT m.id, m.agent_name, m.backend_override
     FROM missions m JOIN tasks t ON t.id = m.task_id
    WHERE t.project = ?
      AND EXISTS (SELECT 1 FROM events e WHERE e.mission_id = m.id AND e.type = 'result' AND e.timestamp >= ?)`,
);
const eventsStmt = db.prepare(
  `SELECT type, timestamp,
          json_extract(payload, '$.usage.input_tokens') AS tin,
          json_extract(payload, '$.usage.output_tokens') AS tout,
          json_extract(payload, '$.usage.cache_read_input_tokens') AS tread,
          json_extract(payload, '$.usage.cache_creation_input_tokens') AS tmake,
          json_type(payload, '$.usage') AS usage,
          json_extract(payload, '$.usage_scope') AS scope,
          json_extract(payload, '$.backend') AS backend,
          json_extract(payload, '$.previous_backend') AS previous_backend
     FROM events
    WHERE mission_id = ? AND type IN ('result', 'backend_switch')
    ORDER BY id ASC`,
);

function configuredBackend(row: MissionRow): string {
  if (row.backend_override) return row.backend_override;
  try { return loadConfig(row.agent_name).backend ?? defaultBackendName(); } catch { return defaultBackendName(); }
}

function stepsOf(events: readonly EventRow[]): UsageStep[] {
  const steps: UsageStep[] = [];
  for (const e of events) {
    if (e.type === 'backend_switch') {
      if (e.backend) steps.push({ kind: 'switch', backend: e.backend });
    } else {
      steps.push({
        kind: 'result',
        at: e.timestamp,
        usage: e.usage === 'object'
          ? { input: count(e.tin), output: count(e.tout), cacheRead: count(e.tread), cacheCreation: count(e.tmake) }
          : null,
        cumulative: e.scope === 'session',
      });
    }
  }
  return steps;
}

/** Token usage of a project over `[since, until]` (epoch milliseconds). */
export function projectUsage(project: string, since: number, until: number = Date.now()): ProjectUsage {
  const byInstance = new Map<string, UsageTokens>();
  for (const mission of missionsStmt.all(project, since) as MissionRow[]) {
    const events = eventsStmt.all(mission.id) as EventRow[];
    // The mission began where its first switch came from; its row only says where it is now.
    const firstSwitch = events.find((e) => e.type === 'backend_switch');
    const start = firstSwitch?.previous_backend || configuredBackend(mission);
    foldMissionUsage(start, stepsOf(events), since, until, byInstance);
  }
  // Instances of one account (the same `claude@id`) are already one bucket; a bare id is the default sign-in.
  const rows: ProjectUsageRow[] = [...byInstance].map(([instance, tokens]) => {
    const { backend, accountId } = splitBackendInstance(instance);
    return { backend, account: accountId, account_name: accountId ? getBackendAccount(accountId)?.name ?? null : null, ...tokens };
  }).sort((a, b) => (b.input_tokens + b.output_tokens) - (a.input_tokens + a.output_tokens));
  const total = emptyTokens();
  for (const r of rows) {
    total.input_tokens += r.input_tokens;
    total.output_tokens += r.output_tokens;
    total.cache_read_tokens += r.cache_read_tokens;
    total.cache_creation_tokens += r.cache_creation_tokens;
    total.turns += r.turns;
  }
  return { project, since, until, rows, total };
}
