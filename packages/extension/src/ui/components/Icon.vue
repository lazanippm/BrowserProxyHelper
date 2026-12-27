<script setup lang="ts">
/**
 * Line icons with rounded strokes on a 24×24 grid. Use currentColor and proportions inspired by SF Symbols.
 * The paths are original artwork drawn for this project.
 */
import { computed } from 'vue';

export type IconName =
  | 'profiles'
  | 'nodes'
  | 'groups'
  | 'rules'
  | 'log'
  | 'identity'
  | 'io'
  | 'settings'
  | 'diagnostics'
  | 'about'
  | 'power'
  | 'bolt'
  | 'sort'
  | 'check'
  | 'globe'
  | 'search'
  | 'refresh'
  | 'person'
  | 'chevron'
  | 'direct'
  | 'block';

const PATHS: Record<IconName, string> = {
  profiles: 'M12 3 3 8l9 5 9-5-9-5z M3 12.5l9 5 9-5 M3 17l9 5 9-5',
  nodes:
    'M5 4h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M5 13h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z M7 7.5h.01 M7 16.5h.01',
  groups:
    'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z M15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z',
  rules:
    'M12 21v-7 M12 14c0-3-3-4.5-6.5-7 M12 14c0-3 3-4.5 6.5-7 M4 3.5l1.5 4.5 4.5-1 M20 3.5 18.5 8 14 7',
  log: 'M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7 M9 16h7',
  identity: 'M12 3l7.5 3v6c0 4.5-3.2 7.6-7.5 9-4.3-1.4-7.5-4.5-7.5-9V6z M8.8 12l2.2 2.2 4.4-4.4',
  io: 'M8 3v15 M4 14l4 4 4-4 M16 21V6 M12 10l4-4 4 4',
  settings: 'M4 6h9 M17 6h3 M4 12h3 M11 12h9 M4 18h11 M19 18h1 M15 4v4 M9 10v4 M17 16v4',
  diagnostics: 'M3 12h4l2.5-6 5 12 2.5-6h4',
  about: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 11v6 M12 7.5h.01',
  power: 'M12 3v8 M6.5 6.5a8 8 0 1 0 11 0',
  bolt: 'M13 2 4.5 13.5H12l-1 8.5 8.5-11.5H12z',
  sort: 'M4 6h16 M4 12h10 M4 18h5',
  check: 'M5 12.5l4.5 4.5L19 7',
  globe:
    'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M3 12h18 M12 3c2.8 2.6 2.8 15.4 0 18 M12 3c-2.8 2.6-2.8 15.4 0 18',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z M20 20l-4-4',
  refresh: 'M20 12a8 8 0 1 1-2.4-5.7 M20 4v5h-5',
  person: 'M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M4.5 20.5c1.4-3.6 4.2-5.5 7.5-5.5s6.1 1.9 7.5 5.5',
  chevron: 'M9 6l6 6-6 6',
  direct: 'M4 12h15 M13 6l6 6-6 6',
  block: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M5.7 5.7l12.6 12.6',
};

const props = withDefaults(defineProps<{ name: IconName; size?: number; stroke?: number }>(), {
  size: 16,
  stroke: 2,
});
const d = computed(() => PATHS[props.name]);
</script>

<template>
  <svg
    class="ph-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="stroke"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="d" />
  </svg>
</template>

<style scoped>
.ph-icon {
  flex: none;
  display: block;
}
</style>
