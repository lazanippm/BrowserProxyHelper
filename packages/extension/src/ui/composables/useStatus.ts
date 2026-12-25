import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { onBackgroundEvent, rpc, type StatusView } from '../../messaging/index.ts';
import { errorMessage } from '../format.ts';

/** Fetch status on mount and on state-changed broadcasts. Track which action is in progress. */
export function useStatus() {
  const status = shallowRef<StatusView | null>(null);
  const error = ref<string | null>(null);
  const busy = ref<string | null>(null);

  const load = async () => {
    try {
      status.value = await rpc('getStatus');
      error.value = null;
    } catch (e) {
      error.value = errorMessage(e);
    }
  };

  /** Run an action that returns the updated status. */
  const act = async (label: string, task: () => Promise<StatusView>) => {
    busy.value = label;
    try {
      status.value = await task();
      error.value = null;
    } catch (e) {
      error.value = errorMessage(e);
    } finally {
      busy.value = null;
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

  return { status, error, busy, load, act };
}
