<script setup lang="ts">
import { computed } from 'vue';
import type { MemberView } from '../../messaging/index.ts';
import { splitFlag } from '../flags.ts';
import Icon, { type IconName } from './Icon.vue';

/**
 * Prefix node and group names with their own flag or one inferred from the region.
 * Use an icon for groups, direct, reject and unknown regions to keep list labels aligned.
 */
const props = withDefaults(
  defineProps<{
    name: string;
    region?: string | undefined;
    kind?: MemberView['kind'];
    icon?: boolean;
  }>(),
  { region: undefined, kind: 'proxy', icon: false },
);

const parts = computed(() => splitFlag(props.name, props.region));
const fallback = computed<IconName>(() => {
  if (props.kind === 'group') return 'groups';
  if (props.kind === 'builtin') return props.name.startsWith('REJECT') ? 'block' : 'direct';
  return 'globe';
});
</script>

<template>
  <span class="ph-node">
    <span v-if="parts.flag" class="ph-flag" aria-hidden="true">{{ parts.flag }}</span>
    <span v-else-if="icon" class="ph-node-icon"><Icon :name="fallback" :size="14" /></span>
    <span class="ph-node-label">{{ parts.label }}</span>
  </span>
</template>
