/**
 * Two optional ceilings on a mission that burns more than it should, next to the
 * tool loop breaker (`tool-loop-guard.ts`), which only catches a call repeated
 * to no effect. A model that loops on varied calls (one install saw 522 model
 * calls in 35 minutes at about 180 k tokens each) trips neither it nor the
 * turn's duration budget.
 *
 *  - `TIMON_MAX_STEPS_PER_TURN`: tool calls in one turn. The counter starts
 *    again at each `result`.
 *  - `TIMON_MISSION_TOKEN_BUDGET`: input plus output tokens of the whole
 *    mission, across its turns.
 *
 * Both are off at 0. The rule is the breaker's: a warning in the running turn
 * at 80 % of the ceiling, the stop at 100 %. State is in memory, per mission: a
 * daemon restart starts the step count and the token total at zero.
 *
 * Tokens are summed as deltas. Codex reports `usage.input_tokens` and
 * `usage.output_tokens` cumulatively for its session; the other backends report
 * them for the turn. Adding Codex's figures as they come would count the first
 * turn once, the second twice, and so on. A provider says so on its `result`
 * with `usage_scope: 'session'`; the core never guesses it from the name.
 */

/** Share of the ceiling at which the agent is warned. */
export const USAGE_WARN_RATIO = 0.8;

type UsageState = {
  steps: number;
  stepsWarned: boolean;
  /** Tokens spent by the mission, deltas added. */
  tokens: number;
  tokensWarned: boolean;
  /** Last cumulative figures seen, for a backend that reports them so. */
  lastIn: number | null;
  lastOut: number | null;
};

const states = new Map<string, UsageState>();

function stateOf(missionId: string): UsageState {
  let st = states.get(missionId);
  if (!st) {
    st = { steps: 0, stepsWarned: false, tokens: 0, tokensWarned: false, lastIn: null, lastOut: null };
    states.set(missionId, st);
  }
  return st;
}

export type UsageTrip = {
  verdict: 'warn' | 'stop';
  kind: 'steps' | 'tokens';
  /** Steps of the turn, or tokens of the mission, so far. */
  used: number;
  limit: number;
};

function trip(kind: UsageTrip['kind'], used: number, limit: number, warned: boolean): { trip: UsageTrip | null; warned: boolean } {
  if (limit <= 0) return { trip: null, warned };
  if (used >= limit) return { trip: { verdict: 'stop', kind, used, limit }, warned };
  // A ceiling of 1 has no room for a warning: it stops.
  const warnAt = Math.max(1, Math.min(Math.ceil(limit * USAGE_WARN_RATIO), limit - 1));
  if (!warned && used >= warnAt) return { trip: { verdict: 'warn', kind, used, limit }, warned: true };
  return { trip: null, warned };
}

/**
 * Counts the tool calls of an `assistant` event against the turn's ceiling; a
 * `result` ends the turn and starts the count again. Returns the trip this
 * event caused, null otherwise.
 */
export function noteSteps(missionId: string, type: string, payload: unknown, limit: number): UsageTrip | null {
  if (type === 'result') {
    const st = states.get(missionId);
    if (st) { st.steps = 0; st.stepsWarned = false; }
    return null;
  }
  if (type !== 'assistant' || limit <= 0) return null;
  const content = (payload as { message?: { content?: unknown } } | null)?.message?.content;
  if (!Array.isArray(content)) return null;
  const calls = content.filter((b) => b !== null && typeof b === 'object' && (b as { type?: unknown }).type === 'tool_use').length;
  if (calls === 0) return null;
  const st = stateOf(missionId);
  st.steps += calls;
  const out = trip('steps', st.steps, limit, st.stepsWarned);
  st.stepsWarned = out.warned;
  return out.trip;
}

export type TokenUsage = { input_tokens?: unknown; output_tokens?: unknown };

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * What a figure adds to the total. A cumulative counter adds the growth since
 * the last figure; one that went down was restarted, and its whole value is
 * new. Without a previous figure, `baseline` (the last value the daemon saved)
 * stands in for it, so that a resumed session is not counted from zero again.
 */
function growth(now: number, last: number | null, baseline: number): number {
  const before = last ?? baseline;
  return now >= before ? now - before : now;
}

/**
 * Adds the usage a `result` reports to the mission's total.
 * `cumulative` says the backend counts from the start of its session (Codex);
 * `baseline` holds the figures the daemon saved at the previous `result`,
 * read before this one is stored.
 */
export function noteTokens(
  missionId: string,
  usage: TokenUsage | null | undefined,
  limit: number,
  opts: { cumulative: boolean; baseline?: { input: number; output: number } },
): UsageTrip | null {
  if (!usage) return null;
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  const st = stateOf(missionId);
  if (opts.cumulative) {
    st.tokens += growth(input, st.lastIn, opts.baseline?.input ?? 0) + growth(output, st.lastOut, opts.baseline?.output ?? 0);
    st.lastIn = input;
    st.lastOut = output;
  } else {
    st.tokens += input + output;
  }
  const out = trip('tokens', st.tokens, limit, st.tokensWarned);
  st.tokensWarned = out.warned;
  return out.trip;
}

/** What the agent reads in its running turn when it trips a warning. */
export function usageWarning(t: UsageTrip): string {
  const what = t.kind === 'steps'
    ? `${t.used} of the ${t.limit} tool calls allowed in one turn`
    : `${t.used} of the ${t.limit} tokens allowed for this mission`;
  return [
    `Timon: you have used ${what}.`,
    t.kind === 'steps'
      ? `Wrap this turn up: give your answer, or close your task as blocked with what is missing.`
      : `Wrap the mission up: give your answer, or close your task as blocked with what is missing.`,
    `At the limit, Timon stops this mission.`,
  ].join(' ');
}

/** The mission is over: its counts go with it. */
export function clearUsage(missionId: string): void {
  states.delete(missionId);
}
