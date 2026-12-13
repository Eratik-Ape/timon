'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useMe } from '@/hooks/use-me';
import { actingUser } from '@/lib/auth';
import { t } from '@/lib/i18n';
import {
  fetchPluginRights, grantPluginRight, pluginPermissionLabel, withdrawPluginRight, type PluginRight, type PluginRightWithdrawal,
} from '@/lib/plugin-permission-requests';
import { spawnWindowMinutes } from '@/lib/plugin-spawn';
import { PluginPermissionDialog, type PluginPermissionReviewTarget } from './permission-dialog';

type PluginIdentity = Extract<PluginPermissionReviewTarget, { plugin: unknown }>['plugin'];

export function PluginRightsSection({ plugin }: { plugin: PluginIdentity }) {
  const me = actingUser(useMe());
  return me?.is_superadmin === true ? <Rights key={plugin.id} plugin={plugin} myEmail={me.email} /> : null;
}

/** Whose subscription a plugin's missions use, once it may start them. */
function payerStatus(payer: PluginRight['payer'], myEmail: string): string | null {
  if (payer === undefined) return null;
  if (payer === null) return t('pluginPermissions.spawnPayerNobody');
  return payer.email.toLowerCase() === myEmail.toLowerCase()
    ? t('pluginPermissions.spawnPayerYou')
    : t('pluginPermissions.spawnPayer', { email: payer.email });
}

const STATUS_KEYS = {
  signed: 'pluginPermissions.grantedBySignature',
  approved: 'pluginPermissions.granted',
  denied: 'pluginPermissions.deniedByPolicy',
  shared: 'pluginPermissions.grantedBySharedPolicy',
  inherited: 'pluginPermissions.grantedByHostPattern',
  pending: 'pluginPermissions.pending',
  refused: 'pluginPermissions.refuseStatus',
  'not-granted': 'pluginPermissions.notGranted',
  attached: 'pluginPermissions.granted',
} as const satisfies Record<PluginRight['state'], string>;

function Rights({ plugin, myEmail }: { plugin: PluginIdentity; myEmail: string }) {
  const [rights, setRights] = useState<PluginRight[]>([]);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [review, setReview] = useState<PluginPermissionReviewTarget | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const pluginId = plugin.id;

  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await fetchPluginRights(pluginId, abort.signal);
        if (abort.signal.aborted) return;
        setRights(next);
        setLoadError(null);
      } catch (error) {
        if (!abort.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : t('pluginPermissions.rightsLoadError'));
        }
      } finally {
        // HTTP requests have no notification card to tell an open sheet that they arrived.
        if (!abort.signal.aborted) timer = setTimeout(() => void refresh(), 8_000);
      }
    }
    void refresh();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [pluginId, revision]);

  async function withdraw(scope: PluginRightWithdrawal, key: string, button: HTMLButtonElement) {
    setSaving(key);
    setWithdrawError(null);
    try {
      await withdrawPluginRight(pluginId, scope);
      if (document.activeElement === button || document.activeElement === document.body) heading.current?.focus();
    } catch (error) {
      setWithdrawError(error instanceof Error ? error.message : t('pluginPermissions.decisionError'));
    } finally {
      setSaving(null);
      setRevision((value) => value + 1);
    }
  }

  // Allowing it again records the caller as the one whose subscription it uses.
  async function takeOver() {
    setSaving('missions:spawn:payer');
    setWithdrawError(null);
    try {
      await grantPluginRight(pluginId, { kind: 'missions:spawn' });
    } catch (error) {
      setWithdrawError(error instanceof Error ? error.message : t('pluginPermissions.decisionError'));
    } finally {
      setSaving(null);
      setRevision((value) => value + 1);
    }
  }

  if (!rights.length && !loadError && !withdrawError) return null;
  return (
    <section className="space-y-2" aria-label={t('pluginPermissions.section')}>
      <h3 ref={heading} tabIndex={-1} className="m-0 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        {t('pluginPermissions.section')}
      </h3>
      {loadError && <p role="status" className="text-sm text-muted-foreground">{loadError}</p>}
      {withdrawError && <p role="alert" className="text-sm text-destructive">{withdrawError}</p>}
      {rights.length > 0 && (
        <ul className="m-0 flex list-none flex-col rounded-lg bg-card p-1.5" aria-busy={saving !== null}>
          {rights.map(({ scope, state, name, requestId, attachmentId, withdraw: canWithdraw, max, windowMs, payer }) => {
            const detail = scope.kind === 'http:outbound' ? scope.host : scope.kind === 'mcp:attach' ? name ?? scope.server : null;
            const agent = scope.kind === 'mcp:attach' ? scope.agent : undefined;
            const label = detail ?? pluginPermissionLabel(scope);
            const actionLabel = agent ? t('pluginPermissions.mcpTarget', { server: label, agent }) : label;
            const key = scope.kind === 'http:outbound' ? scope.host
              : scope.kind === 'mcp:attach' ? `${scope.kind}:${scope.server}:${agent ?? ''}` : scope.kind;
            const status = t(STATUS_KEYS[state]);
            // What starting missions spends: said while the answer is still open or granted, not once refused by policy.
            const quota = scope.kind === 'missions:spawn' && max !== undefined && windowMs !== undefined && state !== 'denied'
              ? `${t('pluginsPage.spawn.lead')} ${t('pluginsPage.spawn.quota', { max, minutes: spawnWindowMinutes({ windowMs }) })}`
              : null;
            const withdrawal = scope.kind === 'mcp:attach'
              ? (state === 'attached' && agent && attachmentId ? { ...scope, agent, attachmentId } : null)
              : (canWithdraw ? scope : null);
            let target: PluginPermissionReviewTarget | null = null;
            if (state === 'pending' && requestId) target = { requestId };
            else if (scope.kind !== 'mcp:attach' && (state === 'not-granted' || state === 'refused')) target = { plugin, scope };

            return (
              <li key={key} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="m-0 break-words text-sm font-medium"><bdi>{label}</bdi></p>
                  <p className="m-0 mt-0.5 break-words text-xs text-muted-foreground">
                    {agent ? t('pluginPermissions.statusForAgent', { status, agent }) : status}
                  </p>
                  {quota && <p className="m-0 mt-0.5 break-words text-xs text-muted-foreground" data-spawn-quota>{quota}</p>}
                  {scope.kind === 'missions:spawn' && payerStatus(payer, myEmail) && (
                    <p className={`m-0 mt-0.5 break-words text-xs ${payer === null ? 'text-destructive' : 'text-muted-foreground'}`} data-spawn-payer>
                      {payerStatus(payer, myEmail)}
                      {payer !== undefined && payer?.email.toLowerCase() !== myEmail.toLowerCase() && (
                        <>
                          {' · '}
                          <Button
                            type="button" variant="link" className="h-auto p-0 text-xs"
                            disabled={saving !== null}
                            onClick={() => void takeOver()}
                          >
                            {t(saving === 'missions:spawn:payer' ? 'pluginPermissions.spawnTakingOver' : 'pluginPermissions.spawnTakeOver')}
                          </Button>
                        </>
                      )}
                    </p>
                  )}
                </div>
                {withdrawal ? (
                  <Button
                    type="button" size="sm" variant="outline" className="shrink-0"
                    disabled={saving !== null}
                    aria-label={t('pluginPermissions.withdrawScope', { scope: actionLabel })}
                    onClick={(event) => void withdraw(withdrawal, key, event.currentTarget)}
                  >
                    {t(saving === key ? 'pluginPermissions.withdrawing' : 'pluginPermissions.withdraw')}
                  </Button>
                ) : target && (
                  <Button
                    type="button" size="sm" variant="outline" className="shrink-0"
                    aria-haspopup="dialog" aria-label={t('pluginPermissions.allowScope', { scope: actionLabel })}
                    disabled={saving !== null}
                    onClick={(event) => {
                      trigger.current = event.currentTarget;
                      setReview(target);
                    }}
                  >
                    {t('pluginPermissions.allow')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <PluginPermissionDialog
        target={review}
        onClose={() => setReview(null)}
        onResolved={() => setRevision((value) => value + 1)}
        restoreFocus={() => (trigger.current?.isConnected ? trigger.current : heading.current)?.focus()}
      />
    </section>
  );
}
