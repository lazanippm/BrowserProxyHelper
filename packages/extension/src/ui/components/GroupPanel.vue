<script setup lang="ts">
import { computed } from 'vue';
import type { GroupView, MemberView } from '../../messaging/index.ts';
import { delayLevel } from '../format.ts';
import { t, type MessageKey } from '../i18n.ts';
import Icon from './Icon.vue';
import NodeName from './NodeName.vue';

const props = defineProps<{ group: GroupView; busy?: boolean; compact?: boolean }>();
const emit = defineEmits<{ select: [member: string]; test: [] }>();

const typeLabel = computed(() => {
  const key = `group.type.${props.group.type}` as MessageKey;
  return ['select', 'url-test', 'fallback', 'load-balance'].includes(props.group.type)
    ? t(key)
    : props.group.type;
});

function delayText(member: MemberView): string {
  if (!member.usable) return t('member.unusable');
  if (member.kind !== 'proxy') return '';
  if (member.delay === undefined) return t('member.untested');
  if (member.delay === null) return t('member.timeout');
  return `${member.delay} ms`;
}

function clickable(member: MemberView): boolean {
  return props.group.selectable && member.usable && member.name !== props.group.now && !props.busy;
}
</script>

<template>
  <section class="group" :data-testid="`group-${group.name}`">
    <header class="head">
      <div class="title">
        <slot name="title"
          ><strong>{{ group.label ?? group.name }}</strong></slot
        >
        <span class="ph-tag">{{ typeLabel }}</span>
      </div>
      <button
        type="button"
        class="ph-btn ph-small"
        :disabled="busy"
        data-testid="group-test"
        @click="emit('test')"
      >
        <Icon name="bolt" :size="12" />
        {{ busy ? t('group.testing') : t('group.test') }}
      </button>
    </header>
    <p v-if="group.empty" class="ph-banner error">{{ t(`group.empty.${group.empty}`) }}</p>
    <ul class="members" :class="{ compact }">
      <li
        v-for="member in group.members"
        :key="member.name"
        class="member"
        :class="{
          active: member.name === group.now,
          unusable: !member.usable,
          clickable: clickable(member),
        }"
        :title="member.reason ?? member.label ?? member.name"
        :data-member="member.name"
        @click="clickable(member) && emit('select', member.name)"
      >
        <span class="mark"
          ><Icon v-if="member.name === group.now" name="check" :size="14" :stroke="2.6"
        /></span>
        <NodeName
          class="name"
          :name="member.label ?? member.name"
          :region="member.region"
          :kind="member.kind"
          icon
        />
        <template v-if="!compact">
          <span v-if="member.type" class="ph-tag">{{ member.type }}</span>
          <span v-else-if="member.kind === 'group'" class="ph-tag">{{ t('member.group') }}</span>
        </template>
        <span class="delay" :class="`delay-${delayLevel(member.usable ? member.delay : null)}`">
          {{ delayText(member) }}
        </span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.title strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.members {
  list-style: none;
  margin: 0 -6px;
  padding: 0;
  /* Show six and a half rows so the last row hints that the list scrolls. */
  max-height: 208px;
  overflow-y: auto;
}
.members:not(.compact) {
  max-height: none;
}
.member {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 8px 4px 4px;
  border-radius: 7px;
}
.member.clickable:hover {
  background: var(--ph-fill);
}
.member.active {
  font-weight: 600;
}
.member.unusable {
  opacity: 0.45;
}
.mark {
  display: inline-flex;
  justify-content: center;
  width: 18px;
  flex: none;
  color: var(--ph-accent);
}
.name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.delay {
  min-width: 58px;
  font-size: var(--ph-font-caption);
  font-variant-numeric: tabular-nums;
  text-align: right;
}
</style>
