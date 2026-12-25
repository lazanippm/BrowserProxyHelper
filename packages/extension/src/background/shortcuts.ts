/**
 * Register shortcut and context menu listeners synchronously when the service worker starts.
 */
import type { Mode } from '@proxyhelper/core';
import type { PlatformPorts, TabInfo } from '../platform/ports.ts';
import type { Store } from '../storage/store.ts';
import type { Engine } from './engine.ts';
import { setSiteRule, toggleSiteRule } from './site.ts';
import { messageLanguage, msg } from '../i18n/messages.ts';

const MENU = {
  proxy: 'ph-site-proxy',
  direct: 'ph-site-direct',
  follow: 'ph-site-follow',
} as const;

const NEXT_MODE: Record<Mode, Mode> = { rule: 'global', global: 'direct', direct: 'rule' };

export function setupShortcuts(ports: PlatformPorts, store: Store, engine: Engine): void {
  const activeUrl = async () => (await ports.tabs.activeTab())?.url ?? null;

  ports.commands.onCommand((command) => {
    void (async () => {
      const settings = await store.getSettings();
      if (command === 'toggle-enabled') {
        await store.updateSettings({ enabled: !settings.enabled });
        await engine.request('command');
      } else if (command === 'cycle-mode') {
        await store.updateSettings({ mode: NEXT_MODE[settings.mode] });
        await engine.request('command');
      } else if (command === 'site-proxy' || command === 'site-direct') {
        const url = await activeUrl();
        if (url)
          await toggleSiteRule(store, engine, url, command === 'site-proxy' ? 'proxy' : 'direct');
      }
    })();
  });

  ports.menus.onClicked((id, tab: TabInfo | null) => {
    const url = tab?.url;
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (id === MENU.proxy) void toggleSiteRule(store, engine, url, 'proxy');
    else if (id === MENU.direct) void toggleSiteRule(store, engine, url, 'direct');
    else if (id === MENU.follow) void setSiteRule(store, engine, new URL(url).hostname, null);
  });

  // Menu labels depend on the saved language, which is available after the first build.
  let menuLanguage: ReturnType<typeof messageLanguage> | undefined;
  engine.onChange(() => {
    const language = messageLanguage();
    if (language === menuLanguage) return;
    menuLanguage = language;
    void ports.menus
      .setItems([
        {
          id: MENU.proxy,
          title: msg('menu.proxy'),
          contexts: ['page', 'action'],
        },
        {
          id: MENU.direct,
          title: msg('menu.direct'),
          contexts: ['page', 'action'],
        },
        {
          id: MENU.follow,
          title: msg('menu.follow'),
          contexts: ['page', 'action'],
        },
      ])
      .catch(() => {
        menuLanguage = undefined;
      });
  });
}
