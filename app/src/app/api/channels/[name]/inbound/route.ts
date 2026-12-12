import { NextResponse } from 'next/server';
import { loadChannelConfig } from '@/lib/channels/config';
import { routeMessage } from '@/lib/channels/router';
import { channelStore, ChannelQueueFull } from '@/lib/channels/store';
import { InboundError, TELEGRAM_WELCOME, normalizeInbound, readInboundBody } from '@/lib/channels/inbound';
import { dispatchReply } from '@/lib/channels/replyDispatcher';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, props: { params: Promise<{ name: string }> }): Promise<Response> {
  const params = await props.params;
  try {
    const name = params.name;
    const cfg = loadChannelConfig(name);
    if (!cfg) return NextResponse.json({ error: 'unknown channel' }, { status: 404 });
    const inbound = normalizeInbound(name, cfg, await readInboundBody(req), req.headers);
    if (inbound.command === 'start') {
      // Answer the chat directly: a failed welcome must not make the worker replay the update.
      await dispatchReply({ channelName: name, replyContext: inbound.replyContext, text: TELEGRAM_WELCOME, missionId: '' })
        .catch(() => console.error('[inbound] welcome reply failed'));
      return NextResponse.json({ ok: true, handled: 'start' }, { status: 200 });
    }
    const { agent, cleanedText } = routeMessage(inbound.text, cfg.default_agent, cfg.agent_routing);
    const receipt = channelStore().accept({ ...inbound, text: cleanedText }, agent, inbound.externalId!);
    return NextResponse.json({ ok: true, receipt_id: receipt.id, mission_id: receipt.mission_id }, { status: 202 });
  } catch (error) {
    if (error instanceof InboundError || error instanceof ChannelQueueFull) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[inbound] request failed');
    return NextResponse.json({ error: 'channel unavailable' }, { status: 503 });
  }
}
