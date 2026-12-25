import { onBeforeUnmount, onMounted, ref } from 'vue';
import { onBackgroundEvent, rpc, type IdentityView } from '../../messaging/index.ts';

/** Fetch the active tab's identity for the popup and refresh it when the identity changes. */
export function useIdentity() {
  const view = ref<IdentityView | null>(null);

  const load = async () => {
    try {
      view.value = await rpc('getIdentity', { activeTab: true });
    } catch {
      view.value = null;
    }
  };

  /** Reload the active tab and close the popup. */
  const reloadActive = async () => {
    await rpc('reloadTabs', { scope: 'active' });
    window.close();
  };

  let off: (() => void) | undefined;
  onMounted(() => {
    void load();
    off = onBackgroundEvent((event) => {
      if (event.type === 'identity-changed') void load();
    });
  });
  onBeforeUnmount(() => off?.());

  return { view, load, reloadActive };
}
