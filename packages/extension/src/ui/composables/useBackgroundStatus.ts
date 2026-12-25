import { onMounted, ref } from 'vue';
import { rpc } from '../../messaging/index.ts';

export type BackgroundState =
  { kind: 'checking' } | { kind: 'ok'; version: string } | { kind: 'down'; reason: string };

/** Check background availability with the ping RPC. */
export function useBackgroundStatus() {
  const state = ref<BackgroundState>({ kind: 'checking' });
  onMounted(async () => {
    try {
      const { version } = await rpc('ping');
      state.value = { kind: 'ok', version };
    } catch (error) {
      state.value = {
        kind: 'down',
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  });
  return state;
}
