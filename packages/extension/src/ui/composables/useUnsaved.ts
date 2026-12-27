import { onBeforeUnmount, reactive, watch } from 'vue';

/** IDs of options sections that hold unsaved input. */
export const unsaved = reactive(new Set<string>());

/** Keep the section mounted, marked in the sidebar and guarded against closing the page while it is dirty. */
export function useUnsaved(section: string, dirty: () => boolean): void {
  watch(
    dirty,
    (now) => {
      if (now) unsaved.add(section);
      else unsaved.delete(section);
    },
    // Stay exact between renders, because saving a new language reloads the page at once.
    { immediate: true, flush: 'sync' },
  );
  onBeforeUnmount(() => unsaved.delete(section));
}
