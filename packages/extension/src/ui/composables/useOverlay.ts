import type { Overlay } from '@proxyhelper/core';
import { onBeforeUnmount, onMounted, shallowRef } from 'vue';
import { onBackgroundEvent, rpc } from '../../messaging/index.ts';

/** Keep manual proxies and custom rules current when the popup or another page changes them. */
export function useOverlay() {
  const overlay = shallowRef<Overlay | null>(null);
  const load = async () => {
    try {
      overlay.value = await rpc('getOverlay');
    } catch {
      // Status loading reports an unavailable background. Keep the last known values.
    }
  };

  let off: (() => void) | undefined;
  onMounted(() => {
    void load();
    off = onBackgroundEvent((event) => {
      if (event.type === 'state-changed') void load();
    });
  });
  onBeforeUnmount(() => off?.());

  return { overlay, load };
}
