'use client';

/**
 * The quota gauge switch, a section of the Antigravity provider's page only:
 * the client half of the plugin that brings Antigravity (`provider-acp`)
 * registers it (`plugins-client/provider-acp.tsx`). The same plugin brings
 * other agents, whose pages show nothing of it: the section paints on the page
 * of the plugin's backend that reports an account quota (`accountUsage` in the
 * catalogue), never on a name the core would have to spell.
 *
 * Two rows, each a switch on one of the plugin's own declared settings:
 *  - the gauge (`quotaGauge`, on by default) reads Antigravity's quota through
 *    an internal interface of `agy` that Google does not document, so it says
 *    it is experimental. Off, the daemon starts no `agy` to read the quota;
 *  - the system keychain (`systemKeychain`, off by default): on Linux, the
 *    fence opens Unix sockets to Antigravity's missions, so that `agy` reads
 *    the sign-in kept in the Secret Service. Its status says what that gives
 *    the missions: the keychain, and the other secrets in it;
 *  - the approvals (`skipPermissions`, off by default): Bypass permissions
 *    starts `agy` with its own approve-everything flag. Its status warns that
 *    the person takes every risk on their Google account.
 */

import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { ProviderSection, ProviderSettingRow } from '@/components/provider-page/provider-section';
import { useProviderPage } from '@/components/provider-page/provider-page-context';
import { hasAccountUsage, useBackendCatalog } from '@/lib/backends';
import { t } from '@/lib/i18n';

const PLUGIN = 'provider-acp';
const SETTING = 'quotaGauge';
const KEYCHAIN = 'systemKeychain';
const SKIP = 'skipPermissions';
const API = `/api/ui/plugins/${PLUGIN}/settings`;

type DeclaredSetting = { key: string; value?: unknown; default?: unknown };

/**
 * Whether the gauge is on, from the plugin's declared settings; `null` when the
 * setting is not there (an older plugin, or not allowed to read it): no row then.
 * Exported for the test.
 */
export function quotaGaugeOn(settings: readonly DeclaredSetting[] | undefined): boolean | null {
  const row = settings?.find((setting) => setting.key === SETTING);
  if (!row) return null;
  return (row.value ?? row.default) !== false;
}

/**
 * Whether Antigravity's missions may read the system keychain; `null` when the
 * plugin does not declare the setting: no row then. Anything but an explicit
 * `true` is off, its declared default. Exported for the test.
 */
export function systemKeychainOn(settings: readonly DeclaredSetting[] | undefined): boolean | null {
  const row = settings?.find((setting) => setting.key === KEYCHAIN);
  if (!row) return null;
  return (row.value ?? row.default) === true;
}

/**
 * Whether Bypass permissions may start `agy` with its own approve-everything flag; `null` when the plugin does
 * not declare the setting: no row then. Anything but an explicit `true` is off, its declared default.
 * Exported for the test.
 */
export function skipPermissionsOn(settings: readonly DeclaredSetting[] | undefined): boolean | null {
  const row = settings?.find((setting) => setting.key === SKIP);
  if (!row) return null;
  return (row.value ?? row.default) === true;
}

type Switches = { gauge: boolean | null; keychain: boolean | null; skip: boolean | null };
type SwitchKey = keyof Switches;
const SETTING_OF: Record<SwitchKey, string> = { gauge: SETTING, keychain: KEYCHAIN, skip: SKIP };
const TOAST_OF: Record<SwitchKey, { on: string; off: string }> = {
  gauge: { on: 'providerPage.antigravityQuota.turnedOn', off: 'providerPage.antigravityQuota.turnedOff' },
  keychain: { on: 'providerPage.antigravityKeychain.turnedOn', off: 'providerPage.antigravityKeychain.turnedOff' },
  skip: { on: 'providerPage.antigravitySkip.turnedOn', off: 'providerPage.antigravitySkip.turnedOff' },
};

export function AntigravityQuotaPanel(): ReactElement | null {
  const page = useProviderPage();
  const catalog = useBackendCatalog();
  const here = page?.provider.backends.some((backend) => hasAccountUsage(catalog, backend.id)) === true;
  const [switches, setSwitches] = useState<Switches>({ gauge: null, keychain: null, skip: null });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!here) return;
    let live = true;
    void fetch(API, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() as Promise<{ settings?: DeclaredSetting[] }> : null))
      .catch(() => null)
      .then((body) => {
        if (live) setSwitches({ gauge: quotaGaugeOn(body?.settings), keychain: systemKeychainOn(body?.settings), skip: skipPermissionsOn(body?.settings) });
      });
    return () => { live = false; };
  }, [here]);

  const toggle = useCallback(async (which: SwitchKey, next: boolean) => {
    setBusy(true);
    try {
      const res = await fetch(API, {
        method: 'PUT',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: SETTING_OF[which], value: next }),
      }).catch(() => null);
      if (!res?.ok) {
        toast.error(t('settingsPage.saveError'));
        return;
      }
      setSwitches((current) => ({ ...current, [which]: next }));
      toast.success(t(next ? TOAST_OF[which].on : TOAST_OF[which].off));
    } finally {
      setBusy(false);
    }
  }, []);

  const { gauge, keychain, skip } = switches;
  if (!here || (gauge === null && keychain === null && skip === null)) return null;
  const title = t('providerPage.antigravityQuota.title');
  const keychainTitle = t('providerPage.antigravityKeychain.title');
  const skipTitle = t('providerPage.antigravitySkip.title');
  return (
    <ProviderSection title={t('providerPage.settings.title')}>
      {gauge !== null && (
        <ProviderSettingRow
          data-antigravity-quota={gauge ? 'on' : 'off'}
          title={(
            <>
              <span>{title}</span>
              <Badge variant="secondary" className="px-1.5 py-0 text-[11px] font-normal">{t('providerPage.antigravityQuota.experimental')}</Badge>
            </>
          )}
          status={t(gauge ? 'providerPage.antigravityQuota.on' : 'providerPage.antigravityQuota.off')}
          action={<Switch checked={gauge} disabled={busy} aria-label={title} onCheckedChange={(next) => { void toggle('gauge', next); }} />}
        />
      )}
      {keychain !== null && (
        <ProviderSettingRow
          data-antigravity-keychain={keychain ? 'on' : 'off'}
          title={keychainTitle}
          status={t(keychain ? 'providerPage.antigravityKeychain.on' : 'providerPage.antigravityKeychain.off')}
          action={<Switch checked={keychain} disabled={busy} aria-label={keychainTitle} onCheckedChange={(next) => { void toggle('keychain', next); }} />}
        />
      )}
      {skip !== null && (
        <ProviderSettingRow
          data-antigravity-skip={skip ? 'on' : 'off'}
          title={skipTitle}
          status={t(skip ? 'providerPage.antigravitySkip.on' : 'providerPage.antigravitySkip.off')}
          action={<Switch checked={skip} disabled={busy} aria-label={skipTitle} onCheckedChange={(next) => { void toggle('skip', next); }} />}
        />
      )}
    </ProviderSection>
  );
}
