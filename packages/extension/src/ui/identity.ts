/** Format identity status for the options page and popup. */
import type { IdentityView } from '../messaging/contract.ts';
import { currentLanguage, t, type MessageKey } from './i18n.ts';

let regionNames: Intl.DisplayNames | null = null;

export function regionName(code: string | undefined): string {
  if (!code) return '';
  regionNames ??= new Intl.DisplayNames([currentLanguage()], { type: 'region' });
  return regionNames.of(code) ?? code;
}

/** For example, “Japan · Asia/Tokyo · ja-JP”. Show the real value label when nothing is injected. */
export function identitySummary(view: IdentityView): string {
  const applied = view.applied;
  if (!applied) return t('identity.real');
  return [
    regionName(view.identity.country),
    applied.timezone,
    applied.locales?.[0] ?? applied.acceptLanguage?.split(',')[0],
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Identity source or reason spoofing is inactive. */
export function identitySource(view: IdentityView): string {
  const identity = view.identity;
  if (view.siteAccess !== 'all' && identity.source !== 'none') return t('identity.reason.access');
  if (identity.source === 'none') {
    return identity.reason
      ? t(`identity.reason.${identity.reason}` as MessageKey)
      : t('identity.source.none');
  }
  return t(`identity.source.${identity.source}` as MessageKey);
}

const POLICIES = ['disable_non_proxied_udp', 'default_public_interface_only', 'proxy_only'];

/** Describe known policies and display other values as received. */
function policyLabel(value: string): string {
  return POLICIES.includes(value) ? t(`identity.webrtc.policy.${value}` as MessageKey) : value;
}

/** Format the WebRTC policy. */
export function webRtcSummary(view: IdentityView): string {
  if (!view.webrtc.supported) return t('identity.webrtc.unsupported');
  if (view.webrtc.control === 'controlled_by_other_extensions') return t('identity.webrtc.other');
  const value = view.webrtc.value;
  return t('identity.webrtcState', {
    value: !value || value === 'default' ? t('identity.webrtc.default') : policyLabel(value),
  });
}
