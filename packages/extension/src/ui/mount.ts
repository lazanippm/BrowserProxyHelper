import { createApp, type Component } from 'vue';
import { rpc } from '../messaging/index.ts';
import './base.css';
import { setLanguage } from './i18n.ts';

/** Mount the UI after loading the saved language preference. */
export async function mountApp(root: Component): Promise<void> {
  try {
    setLanguage((await rpc('getSettings')).language);
  } catch {
    // Keep the English default if the background is still starting.
  }
  createApp(root).mount('#app');
}
