/**
 * Show the proxy switch, routing mode and current exit in the toolbar badge and title.
 */
import type { ActionPort } from '../platform/ports.ts';
import type { EngineState } from './engine.ts';
import { msg } from '../i18n/messages.ts';

const MODE = {
  rule: 'badge.mode.rule',
  global: 'badge.mode.global',
  direct: 'badge.mode.direct',
} as const;

export async function updateBadge(
  action: ActionPort,
  state: EngineState,
  exit: string | null,
): Promise<void> {
  const { settings } = state;
  if (!settings.enabled) {
    await action.setBadge(msg('badge.off'), '#6e7781');
    await action.setTitle(msg('badge.title.off'));
    return;
  }
  if (state.applyError) {
    await action.setBadge('!', '#cf222e');
    await action.setTitle(`ProxyHelper · ${state.applyError}`);
    return;
  }
  const badge =
    settings.mode === 'global'
      ? msg('badge.global')
      : settings.mode === 'direct'
        ? msg('badge.direct')
        : '';
  await action.setBadge(badge, settings.mode === 'direct' ? '#6e7781' : '#1f6feb');
  const parts = ['ProxyHelper', msg(MODE[settings.mode])];
  if (state.profile) parts.push(state.profile.name);
  if (exit && settings.mode !== 'direct') parts.push(exit);
  await action.setTitle(parts.join(' · '));
}
