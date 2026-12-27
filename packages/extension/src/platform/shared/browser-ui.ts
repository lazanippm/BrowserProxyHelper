import { browser } from 'wxt/browser';
import type { ActionPort, SchedulerPort, TabsPort } from '../ports.ts';

export function createScheduler(): SchedulerPort {
  return {
    async schedule(name, periodMinutes) {
      const period = Math.max(1, Math.round(periodMinutes));
      const existing = await browser.alarms.get(name);
      if (existing?.periodInMinutes === period) return;
      await browser.alarms.create(name, { periodInMinutes: period, delayInMinutes: period });
    },
    async clear(name) {
      await browser.alarms.clear(name);
    },
    onAlarm(listener) {
      const handler = (alarm: { name: string }) => listener(alarm.name);
      browser.alarms.onAlarm.addListener(handler);
      return () => browser.alarms.onAlarm.removeListener(handler);
    },
    onBrowserStart(listener) {
      browser.runtime.onStartup.addListener(listener);
      return () => browser.runtime.onStartup.removeListener(listener);
    },
  };
}

export function createAction(): ActionPort {
  return {
    async setBadge(text, color) {
      await browser.action.setBadgeText({ text });
      if (color) await browser.action.setBadgeBackgroundColor({ color });
    },
    async setTitle(title) {
      await browser.action.setTitle({ title });
    },
  };
}

export function createTabs(): TabsPort {
  return {
    async activeTab() {
      const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab?.id || !tab.url) return null;
      return { id: tab.id, url: tab.url, incognito: tab.incognito };
    },
    async list() {
      const tabs = await browser.tabs.query({});
      return tabs.flatMap((tab) =>
        tab.id !== undefined && tab.url
          ? [{ id: tab.id, url: tab.url, incognito: tab.incognito }]
          : [],
      );
    },
    async reload(tabId) {
      await browser.tabs.reload(tabId);
    },
    async openExtensions(self) {
      const url = 'chrome://extensions/';
      await browser.tabs.create({ url: self ? `${url}?id=${browser.runtime.id}` : url });
    },
  };
}
