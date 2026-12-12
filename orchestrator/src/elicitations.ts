/**
 * MCP elicitations: an MCP server the agent calls asks the USER to confirm an
 * action or fill in a few fields (`elicitation/create`), and the agent's CLI
 * holds its turn until the host answers (`host_request` event, answered through
 * `Backend.answerHostRequest`). Google's Workspace MCP servers confirm every
 * sensitive action this way: unanswered, the call hangs.
 *
 * The rules:
 *   - a mission nobody watches, or a backend that cannot carry the answer back,
 *     is answered `decline` at once: no card, nobody to wait for;
 *   - otherwise the request becomes a card the person answers (accept with the
 *     values, decline, cancel), announced on the question bus (kind
 *     `elicitation`) and in the mission's thread (`elicitation_request`);
 *   - nobody answers within `TIMON_ELICITATION_TIMEOUT_MS` → `cancel`; the turn
 *     stopped, the process gone or the mission ended → `cancel` too, and the
 *     card is retired;
 *   - the CLI gives the request up itself (`host_request_cancelled`) → the card
 *     is retired with NO answer, nothing reads one any more; a person who
 *     answers it afterwards is told so (`withdrawn`) instead of a silent loss;
 *   - every elicitation leaves ONE audit line in the mission's events,
 *     `elicitation_resolved`: mission, agent, server, message, mode, action,
 *     origin and the NAMES of the fields sent. The values never leave the answer.
 *
 * Kept in memory like the permission cards: a card outlives neither its
 * process nor the daemon (both answer `cancel`, or nothing is left to answer).
 */
import { randomUUID } from 'node:crypto';
import { bus, type BusEvent } from './bus.js';
import { dbApi } from './db.js';
import { settingNum } from './settings.js';
import { createNotification } from './notifications.js';
import { daemonMessage } from './daemon-message.js';
import { emitQuestionEvent, type ElicitationSnapshot, type QuestionActor } from './question-bus.js';
import type { DecisionOrigin } from './permissions.js';
import type { ElicitationHostRequest, HostRequestAnswer, HostRequestValue } from './backends/types.js';

const DEFAULT_TIMEOUT_MS = 900_000;
const MAX_MESSAGE_CHARS = 4_000;
const MAX_SERVER_CHARS = 200;
const MAX_URL_CHARS = 2_048;
const MAX_FIELDS = 50;
const MAX_OPTIONS = 100;
const MAX_TEXT_CHARS = 500;
/** Ceiling of one entered value: well above any confirmation form, well below a payload. */
export const MAX_ELICITATION_VALUE_CHARS = 8_000;

export const ELICITATION_FIELD_TYPES = ['string', 'number', 'integer', 'boolean', 'array'] as const;
export type ElicitationFieldType = (typeof ELICITATION_FIELD_TYPES)[number];

/** One field of the form, read from the server's `requestedSchema`. `array` is
 *  a multi-select over `options`. */
export type ElicitationField = Readonly<{
  name: string;
  type: ElicitationFieldType;
  title: string | null;
  description: string | null;
  required: boolean;
  /** Allowed values (`enum`, `oneOf[].const`), `null` = free input. */
  options: readonly string[] | null;
  /** Labels shown for `options`, same order; `null` = show the values. */
  optionLabels: readonly string[] | null;
  default: HostRequestValue | null;
  /** The server's `format` hint for a string (`email`, `uri`, `date`…). */
  format: string | null;
  minLength: number | null;
  maxLength: number | null;
  minimum: number | null;
  maximum: number | null;
}>;

/** What the client renders, and what `GET /api/elicitations` returns. */
export type ElicitationView = Readonly<{
  id: string;
  missionId: string;
  agent: string;
  serverName: string;
  message: string;
  mode: 'form' | 'url';
  /** `url` mode only, and only an http(s) address; otherwise `null`. */
  url: string | null;
  fields: readonly ElicitationField[];
  /** False when the request cannot be accepted as sent (a required field of a
   *  type Timon cannot render, a `url` mode with no usable address): the
   *  person can only decline or cancel. */
  acceptable: boolean;
  createdAt: number;
  expiresAt: number;
}>;

export type ElicitationAction = HostRequestAnswer['action'];

/** Why an elicitation closed, in the audit line. */
export type ElicitationOrigin =
  | 'user' | 'timeout' | 'interrupted' | 'process_exit' | 'mission_end'
  | 'unattended' | 'provider_cannot_answer' | 'request_invalid'
  /** The CLI gave the request up: no answer was sent. */
  | 'withdrawn';

type Pending = {
  view: ElicitationView;
  requestId: string;
  answer: (a: HostRequestAnswer) => void;
  timer: NodeJS.Timeout | null;
};

const PENDING = new Map<string, Pending>();

/**
 * Cards the CLI gave up, id → mission, so that a person who answers one from a
 * page still showing it learns their answer went nowhere. Bounded: past it, the
 * oldest are forgotten and answer as any card the daemon no longer knows.
 */
const WITHDRAWN = new Map<string, string>();
const MAX_WITHDRAWN = 500;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = MAX_TEXT_CHARS): string | null => (typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : null);
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function timeoutMs(): number {
  const v = settingNum('TIMON_ELICITATION_TIMEOUT_MS');
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_TIMEOUT_MS;
}

/** `enum` (+ `enumNames`) or `oneOf`/`anyOf` of `{ const, title }`: the MCP spec's two spellings of a choice. */
function choicesOf(schema: Record<string, unknown>): { options: string[]; labels: string[] | null } | null {
  if (Array.isArray(schema.enum)) {
    const options = schema.enum.filter((o): o is string => typeof o === 'string').slice(0, MAX_OPTIONS);
    if (options.length === 0) return null;
    const names = Array.isArray(schema.enumNames) && schema.enumNames.length === options.length
      && schema.enumNames.every((n) => typeof n === 'string')
      ? (schema.enumNames as string[]).map((n) => n.slice(0, MAX_TEXT_CHARS))
      : null;
    return { options, labels: names };
  }
  const list = Array.isArray(schema.oneOf) ? schema.oneOf : Array.isArray(schema.anyOf) ? schema.anyOf : null;
  if (!list) return null;
  const entries = list.filter(isRecord).filter((e) => typeof e.const === 'string').slice(0, MAX_OPTIONS);
  if (entries.length === 0) return null;
  return {
    options: entries.map((e) => e.const as string),
    labels: entries.map((e) => text(e.title) ?? (e.const as string)),
  };
}

function defaultOf(type: ElicitationFieldType, v: unknown): HostRequestValue | null {
  if (type === 'boolean') return typeof v === 'boolean' ? v : null;
  if (type === 'number' || type === 'integer') return finite(v);
  if (type === 'array') return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v as string[] : null;
  return typeof v === 'string' ? v.slice(0, MAX_ELICITATION_VALUE_CHARS) : null;
}

/**
 * The form a server's `requestedSchema` describes, read defensively: it is the
 * server's word, relayed by the CLI. A property Timon cannot render (nested
 * object, unknown type) is left out; if it was required, the request cannot be
 * accepted (`unsupportedRequired`).
 */
export function elicitationFields(schema: unknown): { fields: ElicitationField[]; unsupportedRequired: boolean } {
  if (!isRecord(schema) || !isRecord(schema.properties)) return { fields: [], unsupportedRequired: false };
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === 'string') : []);
  const fields: ElicitationField[] = [];
  let unsupportedRequired = false;
  for (const [name, raw] of Object.entries(schema.properties)) {
    const prop = isRecord(raw) ? raw : {};
    const type = (ELICITATION_FIELD_TYPES as readonly unknown[]).includes(prop.type) ? prop.type as ElicitationFieldType : null;
    const choices = type === 'array' ? (isRecord(prop.items) ? choicesOf(prop.items) : null) : choicesOf(prop);
    // A multi-select without its list of choices cannot be filled in.
    if (!type || (type === 'array' && !choices) || fields.length >= MAX_FIELDS || name.length > MAX_SERVER_CHARS) {
      if (required.has(name)) unsupportedRequired = true;
      continue;
    }
    fields.push(Object.freeze({
      name,
      type,
      title: text(prop.title),
      description: text(prop.description, MAX_MESSAGE_CHARS),
      required: required.has(name),
      options: choices ? Object.freeze(choices.options) : null,
      optionLabels: choices?.labels ? Object.freeze(choices.labels) : null,
      default: defaultOf(type, prop.default),
      format: type === 'string' ? text(prop.format, 64) : null,
      minLength: finite(prop.minLength),
      maxLength: finite(prop.maxLength),
      minimum: finite(prop.minimum),
      maximum: finite(prop.maximum),
    }));
  }
  return { fields, unsupportedRequired };
}

function httpUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > MAX_URL_CHARS) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

/**
 * What is wrong with `content` against the form, or `null`. Only for an
 * `accept`: a decline or a cancel carries nothing.
 */
export function elicitationContentDefect(view: ElicitationView, content: Readonly<Record<string, HostRequestValue>> | undefined): string | null {
  if (!view.acceptable) return 'this request cannot be accepted from Timon: decline or cancel it';
  const entries = Object.entries(content ?? {});
  if (view.mode === 'url') return entries.length > 0 ? 'a `url` elicitation is accepted without content' : null;
  const byName = new Map(view.fields.map((f) => [f.name, f]));
  for (const [name] of entries) {
    if (!byName.has(name)) return `unknown field: ${name.slice(0, 80)}`;
  }
  for (const field of view.fields) {
    const value = content?.[field.name];
    const where = `field "${field.name.slice(0, 48)}"`;
    if (value === undefined) {
      if (field.required) return `${where} is required`;
      continue;
    }
    switch (field.type) {
      case 'string': {
        if (typeof value !== 'string') return `${where} must be a string`;
        if (value.length > MAX_ELICITATION_VALUE_CHARS) return `${where} is too long`;
        if (field.minLength !== null && value.length < field.minLength) return `${where} must have at least ${field.minLength} characters`;
        if (field.maxLength !== null && value.length > field.maxLength) return `${where} must have at most ${field.maxLength} characters`;
        if (field.options && !field.options.includes(value)) return `${where} must be one of the offered choices`;
        break;
      }
      case 'number':
      case 'integer': {
        if (typeof value !== 'number' || !Number.isFinite(value)) return `${where} must be a number`;
        if (field.type === 'integer' && !Number.isInteger(value)) return `${where} must be a whole number`;
        if (field.minimum !== null && value < field.minimum) return `${where} must be at least ${field.minimum}`;
        if (field.maximum !== null && value > field.maximum) return `${where} must be at most ${field.maximum}`;
        break;
      }
      case 'boolean': {
        if (typeof value !== 'boolean') return `${where} must be true or false`;
        break;
      }
      case 'array': {
        if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) return `${where} must be a list of choices`;
        if (field.options && value.some((v) => !field.options!.includes(v))) return `${where} must hold offered choices only`;
        break;
      }
    }
  }
  return null;
}

/* ── Trace ─────────────────────────────────────────────────────────────── */

function spanOpen(view: ElicitationView, eventId: number, timestamp: number): void {
  const traceId = dbApi.getMission(view.missionId)?.trace_id;
  if (!traceId) return;
  try {
    dbApi.upsertSpans([{ op: 'open', id: `elicitation:${view.id}`, trace_id: traceId, mission_id: view.missionId,
      seq: eventId, kind: 'permission', name: `elicitation:${view.serverName}`, started_at: timestamp, event_id_start: eventId }]);
  } catch (err) {
    console.warn(`[elicitation:${view.missionId.slice(0, 8)}] span failed: ${(err as Error).message}`);
  }
}

function spanClose(view: ElicitationView, action: ElicitationAction, origin: ElicitationOrigin, eventId: number, timestamp: number): void {
  if (!dbApi.getMission(view.missionId)?.trace_id) return;
  const status = action === 'accept' ? 'ok' : origin === 'user' ? 'denied' : 'timeout';
  try {
    dbApi.upsertSpans([{ op: 'close', id: `elicitation:${view.id}`, status, ended_at: timestamp, event_id_end: eventId }]);
  } catch (err) {
    console.warn(`[elicitation:${view.missionId.slice(0, 8)}] span failed: ${(err as Error).message}`);
  }
}

/**
 * The audit line: one per elicitation, card or not. The field NAMES of an
 * accepted form are kept, never their values. `card` says whether a card was
 * opened (and so whether a turn was waiting on a person).
 */
function audit(
  base: { id: string; missionId: string; agent: string; serverName: string; message: string; mode: 'form' | 'url' },
  action: ElicitationAction,
  origin: ElicitationOrigin,
  fields: readonly string[],
  card: boolean,
): { id: number; timestamp: number } {
  const payload = {
    id: base.id, agent: base.agent, server: base.serverName, message: base.message, mode: base.mode,
    action, origin, fields: [...fields], card,
  };
  const row = dbApi.insertEvent(base.missionId, 'elicitation_resolved', payload);
  bus.publish({ kind: 'event', missionId: base.missionId, type: 'elicitation_resolved', timestamp: row.timestamp, payload, id: row.id });
  console.log(
    `[elicitation] mission ${base.missionId.slice(0, 8)} (${base.agent}) server ${base.serverName} mode ${base.mode} `
      + `→ ${action} (${origin})${fields.length ? ` fields: ${fields.join(', ')}` : ''}`,
  );
  return row;
}

/* ── Lifecycle ─────────────────────────────────────────────────────────── */

export type OpenElicitationInput = {
  missionId: string;
  agent: string;
  request: ElicitationHostRequest;
  /** Nobody watches the mission: decline without asking. */
  unattended: boolean;
  /** How the answer reaches the waiting process; `null` = it cannot. */
  answer: ((a: HostRequestAnswer) => void) | null;
};

export type OpenElicitationResult =
  | { status: 'pending'; id: string }
  | { status: 'declined'; id: string; origin: ElicitationOrigin };

function safeAnswer(answer: ((a: HostRequestAnswer) => void) | null, a: HostRequestAnswer, missionId: string): void {
  if (!answer) return;
  // A process already gone must not take the daemon with it.
  try { answer(a); } catch (err) {
    console.warn(`[elicitation:${missionId.slice(0, 8)}] answer failed: ${(err as Error).message}`);
  }
}

export function openElicitation(input: OpenElicitationInput): OpenElicitationResult {
  const { missionId, agent, request } = input;
  const id = randomUUID();
  const { fields, unsupportedRequired } = elicitationFields(request.requestedSchema);
  const mode = request.mode === 'url' ? 'url' : 'form';
  const url = mode === 'url' ? httpUrl(request.url) : null;
  const serverName = (text(request.serverName, MAX_SERVER_CHARS) ?? 'unknown').trim();
  const message = (typeof request.message === 'string' ? request.message : '').slice(0, MAX_MESSAGE_CHARS);
  const base = { id, missionId, agent, serverName, message, mode } as const;

  const refusal: ElicitationOrigin | null = !input.answer ? 'provider_cannot_answer' : input.unattended ? 'unattended' : null;
  if (refusal) {
    safeAnswer(input.answer, { action: 'decline' }, missionId);
    audit(base, 'decline', refusal, [], false);
    return { status: 'declined', id, origin: refusal };
  }

  const createdAt = Date.now();
  const view: ElicitationView = Object.freeze({
    ...base,
    url,
    fields: Object.freeze(fields),
    acceptable: !unsupportedRequired && (mode === 'form' || url !== null),
    createdAt,
    expiresAt: createdAt + timeoutMs(),
  });
  const pending: Pending = { view, requestId: request.requestId, answer: input.answer!, timer: null };
  PENDING.set(id, pending);
  const row = dbApi.insertEvent(missionId, 'elicitation_request', view);
  bus.publish({ kind: 'event', missionId, type: 'elicitation_request', timestamp: row.timestamp, payload: view, id: row.id });
  spanOpen(view, row.id, row.timestamp);
  emitQuestionEvent({ type: 'pending', question: snapshotOf(view) });
  notifyOpened(view);
  pending.timer = setTimeout(() => { close(id, { action: 'cancel' }, 'timeout', { kind: 'system', id: null }); }, view.expiresAt - createdAt);
  pending.timer.unref?.();
  return { status: 'pending', id };
}

/**
 * The notification of an open card, like a permission's: the person has
 * `expiresAt` to notice it, then it is cancelled. Its anchor is the card's id,
 * which the notification resolver closes on `elicitation_resolved` (answered,
 * cancelled, expired, withdrawn); `expiresAt` is the net for a card a daemon
 * restart orphaned. A mission nobody watches never gets here (declined at once).
 */
function notifyOpened(view: ElicitationView): void {
  const mission = dbApi.getMission(view.missionId);
  createNotification({
    type: 'action_required',
    urgent: true,
    title: `Confirmation requested: ${view.serverName}`,
    // The server's own message stays on the card: it can run to thousands of characters.
    body: `Agent ${view.agent} waits for your answer on behalf of ${view.serverName}.`,
    message: daemonMessage('elicitation_requested', { server: view.serverName, agent: view.agent }),
    missionId: view.missionId,
    taskId: dbApi.getTaskByMission(view.missionId)?.id ?? null,
    anchor: view.id,
    ownerUserId: mission?.owner_user_id ?? null,
    expiresAt: view.expiresAt,
  });
}

function snapshotOf(view: ElicitationView): ElicitationSnapshot {
  return Object.freeze({
    id: view.id, missionId: view.missionId, agent: view.agent, kind: 'elicitation',
    input: view, createdAt: view.createdAt, expiresAt: view.expiresAt,
  });
}

function decisionOriginOf(action: ElicitationAction, origin: ElicitationOrigin): DecisionOrigin {
  if (origin === 'timeout') return 'auto_timeout';
  if (origin === 'withdrawn') return 'client_disconnected';
  if (origin !== 'user') return 'mission_end';
  return action === 'accept' ? 'ui_form_submit' : 'ui_form_cancel';
}

function close(id: string, answer: HostRequestAnswer, origin: ElicitationOrigin, actor: QuestionActor): boolean {
  const p = PENDING.get(id);
  if (!p) return false;
  PENDING.delete(id);
  if (p.timer) clearTimeout(p.timer);
  const { view } = p;
  // A request the CLI gave up has no reader: an answer would only be noise on its stdin.
  if (origin !== 'withdrawn') safeAnswer(p.answer, answer, view.missionId);
  const fields = answer.action === 'accept' ? Object.keys(answer.content ?? {}) : [];
  const row = audit(view, answer.action, origin, fields, true);
  spanClose(view, answer.action, origin, row.id, row.timestamp);
  emitQuestionEvent({
    type: 'resolved',
    question: snapshotOf(view),
    status: answer.action === 'accept' ? 'answered' : origin === 'user' ? 'cancelled' : 'expired',
    decisionOrigin: decisionOriginOf(answer.action, origin),
    resolvedBy: Object.freeze(actor),
  });
  return true;
}

export type ElicitationAnswerResult =
  | { ok: true }
  | { ok: false; code: 'not_found' | 'invalid' | 'withdrawn'; message: string };

export const ELICITATION_WITHDRAWN_MESSAGE = 'the agent stopped waiting for this answer: it was not sent';

/**
 * The person's answer. `content` is checked against the form first: a value of
 * the wrong type would reach the MCP server as the user's confirmation.
 */
export function answerElicitation(
  id: string,
  answer: { action: ElicitationAction; content?: Record<string, HostRequestValue> },
  actor: QuestionActor,
): ElicitationAnswerResult {
  const p = PENDING.get(id);
  if (!p) {
    return WITHDRAWN.has(id)
      ? { ok: false, code: 'withdrawn', message: ELICITATION_WITHDRAWN_MESSAGE }
      : { ok: false, code: 'not_found', message: 'elicitation not found (already answered or expired)' };
  }
  if (answer.action !== 'accept' && answer.content !== undefined) {
    return { ok: false, code: 'invalid', message: 'only an `accept` carries `content`' };
  }
  if (answer.action === 'accept') {
    const defect = elicitationContentDefect(p.view, answer.content);
    if (defect) return { ok: false, code: 'invalid', message: defect };
  }
  const forwarded: HostRequestAnswer = answer.action === 'accept' && p.view.mode === 'form'
    ? { action: 'accept', content: { ...(answer.content ?? {}) } }
    : { action: answer.action };
  close(id, forwarded, 'user', actor);
  return { ok: true };
}

/** Every open card of a mission answered `cancel` and retired: the turn was
 *  stopped, its process exited, or the mission ended. */
export function cancelMissionElicitations(missionId: string, origin: 'interrupted' | 'process_exit' | 'mission_end'): number {
  let n = 0;
  for (const [id, p] of [...PENDING]) {
    if (p.view.missionId !== missionId) continue;
    if (close(id, { action: 'cancel' }, origin, { kind: 'system', id: null })) n++;
  }
  return n;
}

export function listElicitations(missionId?: string): ElicitationView[] {
  return [...PENDING.values()]
    .map((p) => p.view)
    .filter((v) => !missionId || v.missionId === missionId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function getElicitation(id: string): ElicitationView | undefined {
  return PENDING.get(id)?.view;
}

/** The mission of a card the CLI gave up, while it is remembered; `undefined` otherwise. */
export function withdrawnElicitationMission(id: string): string | undefined {
  return WITHDRAWN.get(id);
}

/**
 * Generic entry of a `host_request_cancelled` event (cf. `HOST_REQUEST_CANCELLED`):
 * the CLI of `missionId` no longer waits on its request `requestId`. Its card is
 * retired without an answer and remembered as withdrawn. `false` when no card
 * of that mission waits on that id (already answered, declined at once, or the
 * payload is unreadable).
 */
export function withdrawHostRequest(missionId: string, payload: unknown): boolean {
  const p = isRecord(payload) ? payload : {};
  const requestId = typeof p.requestId === 'string' && p.requestId !== '' ? p.requestId : null;
  if (!requestId) return false;
  const found = [...PENDING].find(([, pending]) => pending.view.missionId === missionId && pending.requestId === requestId);
  if (!found) return false;
  const [id] = found;
  if (!close(id, { action: 'cancel' }, 'withdrawn', { kind: 'system', id: null })) return false;
  WITHDRAWN.set(id, missionId);
  if (WITHDRAWN.size > MAX_WITHDRAWN) WITHDRAWN.delete(WITHDRAWN.keys().next().value!);
  return true;
}

/** Retires the cards of a mission that ends. Registered at boot. */
export function startElicitationExpiry(): () => void {
  const onBusEvent = (ev: BusEvent): void => {
    if (ev.kind === 'mission_complete') cancelMissionElicitations(ev.missionId, 'mission_end');
  };
  bus.on('event', onBusEvent);
  return () => void bus.off('event', onBusEvent);
}

/** Generic entry of a `host_request` event (cf. `HOST_REQUEST`): the one place
 *  that knows the kinds. A request it cannot read is declined at once, so the
 *  CLI never waits on something nobody will answer. */
export type HostRequestRoute = {
  missionId: string;
  agent: string;
  payload: unknown;
  unattended: boolean;
  /** `null` when the backend has no `answerHostRequest`, or no process. */
  answer: ((requestId: string, a: HostRequestAnswer) => void) | null;
};

export function routeHostRequest(route: HostRequestRoute): void {
  const p = isRecord(route.payload) ? route.payload : {};
  const requestId = typeof p.requestId === 'string' && p.requestId !== '' ? p.requestId : null;
  const answer = route.answer && requestId ? (a: HostRequestAnswer) => route.answer!(requestId, a) : null;
  if (p.kind === 'elicitation' && requestId && typeof p.serverName === 'string' && typeof p.message === 'string'
      && (p.mode === 'form' || p.mode === 'url')) {
    openElicitation({
      missionId: route.missionId,
      agent: route.agent,
      request: {
        type: 'host_request', kind: 'elicitation', requestId, serverName: p.serverName, message: p.message, mode: p.mode,
        requestedSchema: isRecord(p.requestedSchema) ? p.requestedSchema : null,
        ...(typeof p.url === 'string' ? { url: p.url } : {}),
      },
      unattended: route.unattended,
      answer,
    });
    return;
  }
  safeAnswer(answer, { action: 'decline' }, route.missionId);
  const kind = typeof p.kind === 'string' ? p.kind.slice(0, 40) : 'unknown';
  console.warn(`[host-request] mission ${route.missionId.slice(0, 8)} (${route.agent}): ${kind} request unreadable or unknown → decline`);
  if (p.kind === 'elicitation') {
    audit({
      id: randomUUID(), missionId: route.missionId, agent: route.agent,
      serverName: (text(p.serverName, MAX_SERVER_CHARS) ?? 'unknown'), message: (text(p.message, MAX_MESSAGE_CHARS) ?? ''),
      mode: p.mode === 'url' ? 'url' : 'form',
    }, 'decline', 'request_invalid', [], false);
  }
}
