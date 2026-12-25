/** Format request failure hints for the log and popup. */
import type { FailureHint } from '../messaging/contract.ts';
import { t, type MessageKey } from './i18n.ts';

export function hintText(hint: FailureHint): string {
  const text = t(`hint.${hint.key}` as MessageKey, hint.params);
  return hint.key === 'auth-no-challenge' && hint.params.status
    ? text + t('hint.status', { status: hint.params.status })
    : text;
}
