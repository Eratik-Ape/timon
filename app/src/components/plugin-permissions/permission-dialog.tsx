'use client';

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { t } from '@/lib/i18n';
import type { PluginPublic } from '@/lib/plugin-gallery';
import {
  decidePluginPermission, fetchPluginPermissionRequests, findPluginPermissionRequest, grantPluginRight, pluginPermissionLabel,
  type PluginPermissionDecision, type PluginPermissionScope, type PluginPermissionTarget, type PluginPolicyScope,
} from '@/lib/plugin-permission-requests';

type PluginIdentity = Pick<PluginPublic, 'id' | 'label' | 'signed' | 'builtin' | 'source'>;
export type PluginPermissionReviewTarget = PluginPermissionTarget | { plugin: PluginIdentity; scope: PluginPolicyScope };
type ReviewData = {
  plugin: PluginIdentity;
  scope: PluginPermissionScope;
  requestId?: string;
  reason?: string;
};

async function loadReview(target: PluginPermissionReviewTarget, signal: AbortSignal): Promise<ReviewData | null> {
  if ('plugin' in target) return { plugin: target.plugin, scope: target.scope };
  const requests = await fetchPluginPermissionRequests(signal);
  const request = findPluginPermissionRequest(requests, target);
  if (!request) return null;
  const response = await fetch('/api/ui/plugins', { cache: 'no-store', signal }).catch(() => {
    throw new Error(t('pluginPermissions.loadError'));
  });
  if (!response.ok) throw new Error(t('pluginPermissions.loadError'));
  const body: { plugins?: PluginIdentity[] } | null = await response.json().catch(() => null);
  if (!Array.isArray(body?.plugins)) throw new Error(t('pluginPermissions.loadError'));
  const plugin = body.plugins.find(({ id }) => id === request.pluginId);
  return plugin ? { plugin, scope: request.scope, requestId: request.id, reason: request.reason } : null;
}

export function PluginPermissionDialog({
  target, trigger, onClose, onResolved, restoreFocus,
}: {
  target: PluginPermissionReviewTarget | null;
  trigger?: ReactElement;
  onClose: () => void;
  onResolved?: () => void;
  restoreFocus?: () => void;
}) {
  const deciding = useRef(false);
  return (
    <Dialog open={target !== null} onOpenChange={(open) => {
      if (!open && !deciding.current) onClose();
    }}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      {target && <PermissionReview
        target={target}
        deciding={deciding}
        onClose={onClose}
        onResolved={onResolved}
        restoreFocus={restoreFocus}
      />}
    </Dialog>
  );
}

function PermissionReview({
  target, deciding, onClose, onResolved, restoreFocus,
}: {
  target: PluginPermissionReviewTarget;
  deciding: { current: boolean };
  onClose: () => void;
  onResolved?: () => void;
  restoreFocus?: () => void;
}) {
  const [data, setData] = useState<ReviewData | null | undefined>();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [saving, setSaving] = useState<PluginPermissionDecision | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const direct = 'plugin' in target;

  useEffect(() => {
    const abort = new AbortController();
    void loadReview(target, abort.signal).then(
      (review) => { if (!abort.signal.aborted) setData(review); },
      (error: unknown) => {
        if (!abort.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : t('pluginPermissions.loadError'));
        }
      },
    );
    return () => abort.abort();
  }, [target]);

  async function decide(decision: PluginPermissionDecision) {
    if (!data || deciding.current) return;
    deciding.current = true;
    setSaving(decision);
    setDecisionError(null);
    try {
      if (direct) await grantPluginRight(target.plugin.id, target.scope);
      else if (data.requestId) await decidePluginPermission(data.requestId, decision);
      onResolved?.();
      onClose();
    } catch (error) {
      setDecisionError(error instanceof Error ? error.message : t('pluginPermissions.decisionError'));
    } finally {
      deciding.current = false;
      setSaving(null);
    }
  }

  return (
    <DialogContent
      className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] gap-5 overflow-y-auto rounded-lg sm:max-w-md"
      hideClose
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        cancel.current?.focus();
      }}
      onCloseAutoFocus={restoreFocus ? (event) => {
        event.preventDefault();
        restoreFocus();
      } : undefined}
    >
      <DialogHeader className="text-left">
        <DialogTitle>{t(direct ? 'pluginPermissions.grantTitle' : 'pluginPermissions.title')}</DialogTitle>
        <DialogDescription>{t(direct ? 'pluginPermissions.grantDescription' : 'pluginPermissions.description')}</DialogDescription>
      </DialogHeader>

      {data && <PermissionFacts {...data} />}
      {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
      {data === undefined && !loadError && (
        <p role="status" className="text-sm text-muted-foreground">{t('pluginPermissions.loading')}</p>
      )}
      {data === null && <p role="status" className="text-sm text-muted-foreground">{t('pluginPermissions.unavailable')}</p>}
      {decisionError && <p role="alert" className="text-sm text-destructive">{decisionError}</p>}

      <DialogFooter className="flex-row flex-wrap justify-end gap-2 sm:space-x-0" aria-busy={saving !== null}>
        <Button ref={cancel} type="button" variant="ghost" disabled={saving !== null} onClick={onClose}>
          {t('common.cancel')}
        </Button>
        {data && <>
          {!direct && <Button type="button" variant="outline" disabled={saving !== null} onClick={() => void decide('deny')}>
            {t(saving === 'deny' ? 'pluginPermissions.refusing' : 'pluginPermissions.refuse')}
          </Button>}
          <Button type="button" disabled={saving !== null} onClick={() => void decide('approve')}>
            {t(saving === 'approve' ? 'pluginPermissions.allowing' : 'pluginPermissions.allow')}
          </Button>
        </>}
      </DialogFooter>
    </DialogContent>
  );
}

function PermissionFacts({ scope, plugin, reason, requestId }: ReviewData) {
  const signature = plugin.builtin || plugin.source === 'bundled' ? 'pluginsPage.builtin'
    : plugin.signed === true ? 'pluginPermissions.signed'
      : plugin.signed === false ? 'pluginPermissions.unsigned' : 'pluginPermissions.unknownSignature';
  return (
    <dl className="m-0 grid gap-3.5 rounded-lg bg-muted/50 p-4 text-sm">
      <div>
        <dt className="text-xs text-muted-foreground">{t('pluginPermissions.plugin')}</dt>
        <dd className="mt-0.5 break-words font-medium" dir="auto">{plugin.label ?? plugin.id}</dd>
        {plugin.label && plugin.label !== plugin.id && (
          <dd className="mt-0.5 break-all text-xs text-muted-foreground" dir="ltr">{plugin.id}</dd>
        )}
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">{t('pluginPermissions.signature')}</dt>
        <dd className="mt-0.5 font-medium">{t(signature)}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">{t('pluginPermissions.scope')}</dt>
        <dd className="mt-0.5 font-medium">{pluginPermissionLabel(scope)}</dd>
        {scope.kind === 'http:outbound' && (
          <dd className="mt-0.5 break-all"><bdi>{scope.host}</bdi></dd>
        )}
        {scope.kind === 'http:outbound' && scope.host.startsWith('*.') && (
          <dd className="mt-1 text-xs text-muted-foreground">{t('pluginPermissions.wildcard')}</dd>
        )}
      </div>
      {scope.kind === 'mcp:attach' && (
        <>
          <div>
            <dt className="text-xs text-muted-foreground">{t('pluginPermissions.mcpAgent')}</dt>
            <dd className="mt-0.5 break-all font-medium"><bdi>{scope.agent}</bdi></dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t('pluginPermissions.mcpServer')}</dt>
            <dd className="mt-0.5 break-all font-medium"><bdi>{scope.server}</bdi></dd>
            <dd className="mt-0.5 break-all"><bdi dir="ltr">{scope.url}</bdi></dd>
            <dd className="mt-1 text-xs text-muted-foreground">{t('pluginPermissions.mcpEffect')}</dd>
          </div>
        </>
      )}
      {(reason || (requestId && scope.kind !== 'mcp:attach')) && <div>
        <dt className="text-xs text-muted-foreground">{t('pluginPermissions.reason')}</dt>
        {reason ? <>
          <dd className="mt-0.5 whitespace-pre-wrap break-words" dir="auto">{reason}</dd>
          <dd className="mt-1 text-xs text-muted-foreground">{t('pluginPermissions.reasonByPlugin')}</dd>
        </> : (
          <dd className="mt-0.5">{t(scope.kind === 'missions:spawn' ? 'pluginPermissions.spawnReason' : 'pluginPermissions.httpReason')}</dd>
        )}
      </div>}
    </dl>
  );
}

export function PluginPermissionReviewButton({
  target, onReview, onResolved, label,
}: {
  target: PluginPermissionTarget;
  onReview?: (target: PluginPermissionTarget) => void;
  onResolved?: () => void;
  label?: string;
}) {
  const [selection, setSelection] = useState<PluginPermissionTarget | null>(null);
  const trigger = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-haspopup="dialog"
      aria-label={label}
      onClick={() => onReview ? onReview(target) : setSelection(target)}
    >
      {t('pluginPermissions.allow')}
    </Button>
  );
  return onReview ? trigger : (
    <PluginPermissionDialog
      target={selection}
      trigger={trigger}
      onClose={() => setSelection(null)}
      onResolved={onResolved}
    />
  );
}
