/**
 * Forwards notification-centre cards to the Telegram chats a channel
 * authorises. It lives in the `mission-watcher` worker, next to the reply
 * delivery that already holds the bot token and the chat allow-list, and reads
 * the centre through its REST list: no second path to Telegram.
 */
import { listChannels, requireEnv } from './config';
import { sendMessage } from './telegram-api';
import { orchestratorAuthHeaders } from '../orchestrator';
import { localTarget, relayFetch } from '../machines/target';
import type { ChannelConfig, ForwardNotifications, TelegramChannelConfig } from './types';

export type ForwardableNotification = {
  id: string;
  type: 'action_required' | 'alert' | 'report' | string;
  urgent: number | boolean;
  title: string;
  body: string | null;
  created_at: number;
  dismissed_at?: number | null;
};

const MODES: readonly ForwardNotifications[] = ['none', 'urgent', 'all'];

/** An unknown or absent value means `none`: nothing changes for existing channels. */
export function forwardMode(cfg: Pick<TelegramChannelConfig, 'forward_notifications'>): ForwardNotifications {
  const mode = cfg.forward_notifications;
  return mode && MODES.includes(mode) ? mode : 'none';
}

/** The filtering rule: `urgent` = urgent alerts and every `action_required`. */
export function shouldForward(mode: ForwardNotifications, n: Pick<ForwardableNotification, 'type' | 'urgent'>): boolean {
  if (mode === 'all') return true;
  if (mode === 'urgent') return n.type === 'action_required' || (n.type === 'alert' && Boolean(n.urgent));
  return false;
}

/** A link only for an address someone can reach from a phone: the default `*.localhost` is not. */
export function usablePublicUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const host = url.hostname;
    if (host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1' || host === '[::1]') return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch { return null; }
}

const LABELS: Record<string, string> = { action_required: 'Action required', alert: 'Alert', report: 'Report' };

/** Short text: a label, the title, a trimmed body and, when configured, the link. */
export function formatNotification(n: Pick<ForwardableNotification, 'type' | 'urgent' | 'title' | 'body'>, publicUrl: string | null): string {
  const label = `${LABELS[n.type] ?? n.type}${n.type === 'alert' && n.urgent ? ' (urgent)' : ''}`;
  const lines = [`${label}: ${n.title}`];
  const body = n.body?.trim();
  if (body) lines.push(body.length > 400 ? `${body.slice(0, 399)}…` : body);
  if (publicUrl) lines.push(`${publicUrl}/notifications`);
  return lines.join('\n');
}

/** Cards the forwarder has not seen yet and that the mode lets through, oldest first. */
export function pickNew(mode: ForwardNotifications, rows: ForwardableNotification[], seen: Set<string>): ForwardableNotification[] {
  const fresh = rows.filter((n) => !seen.has(n.id) && !n.dismissed_at);
  for (const n of rows) seen.add(n.id);
  return fresh.filter((n) => shouldForward(mode, n)).sort((a, b) => a.created_at - b.created_at);
}

async function listNotifications(apiToken?: string): Promise<ForwardableNotification[]> {
  const res = await relayFetch(localTarget(), '/api/notifications?limit=50', {
    headers: apiToken ? { Authorization: `Bearer ${apiToken}` } : orchestratorAuthHeaders(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`notifications list ${res.status}`);
  return ((await res.json()) as { notifications: ForwardableNotification[] }).notifications ?? [];
}

type Deps = {
  channels: () => { name: string; config: ChannelConfig }[];
  list: (apiToken?: string) => Promise<ForwardableNotification[]>;
  send: (token: string, chatId: number, text: string) => Promise<void>;
  publicUrl: string | null;
};

const defaultDeps = (): Deps => ({
  channels: listChannels,
  list: listNotifications,
  send: (token, chatId, text) => sendMessage(token, chatId, text),
  publicUrl: usablePublicUrl(process.env.TIMON_PUBLIC_URL),
});

/**
 * One polling round. `seen` is per channel and is filled from the first round
 * without sending, so a restart never replays the whole centre. A Telegram
 * failure is logged without any token or chat id; that card is not retried.
 */
export async function forwardOnce(seenByChannel: Map<string, Set<string>>, deps: Deps = defaultDeps()): Promise<void> {
  for (const { name, config } of deps.channels()) {
    if (!config || config.type !== 'telegram') continue;
    const mode = forwardMode(config);
    if (mode === 'none') { seenByChannel.delete(name); continue; }
    const chats = config.allowed_chat_ids ?? [];
    if (chats.length === 0) continue; // no authorised chat: never broadcast to anyone
    const rows = await deps.list(config.api_token_env ? requireEnv(config.api_token_env) : undefined);
    const first = !seenByChannel.has(name);
    const seen = seenByChannel.get(name) ?? new Set<string>();
    seenByChannel.set(name, seen);
    const toSend = pickNew(mode, rows, seen);
    if (first) continue;
    const token = requireEnv(config.bot_token_env);
    for (const n of toSend) {
      const text = formatNotification(n, deps.publicUrl);
      for (const chatId of chats) {
        try { await deps.send(token, chatId, text); }
        catch { console.error(`[channels] notification forward to ${name} failed; not retried`); }
      }
    }
  }
}
