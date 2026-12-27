<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { GroupView, MemberView, StatusView } from '../../messaging/index.ts';
import { delayLevel, delayText } from '../format.ts';
import { t, type MessageKey } from '../i18n.ts';
import { byLatency } from '../member-order.ts';
import Icon from './Icon.vue';
import NodeName from './NodeName.vue';

type NodeOrder = StatusView['nodeOrder'];
const props = defineProps<{
  group: GroupView;
  order: NodeOrder;
  busy?: boolean;
  compact?: boolean;
}>();
const emit = defineEmits<{ select: [member: string]; test: []; order: [order: NodeOrder] }>();

const typeLabel = computed(() => {
  const key = `group.type.${props.group.type}` as MessageKey;
  return ['select', 'url-test', 'fallback', 'load-balance'].includes(props.group.type)
    ? t(key)
    : props.group.type;
});

function memberState(member: MemberView): string {
  if (!member.usable) return t('member.unusable');
  return member.kind === 'proxy' ? delayText(member) : '';
}

function clickable(member: MemberView): boolean {
  return props.group.selectable && member.usable && member.name !== props.group.now && !props.busy;
}
const choose = (member: MemberView | undefined) => {
  if (member && clickable(member)) emit('select', member.name);
};

const sorted = computed(() => props.order === 'latency');
const sortable = computed(() => props.group.members.filter((m) => m.kind === 'proxy').length > 1);
// Results arrive one by one. Keep the rows still until all are in, so that a click hits its node.
const held = shallowRef<Map<string, number> | null>(null);
const ordered = computed(() => {
  const { members } = props.group;
  const places = held.value;
  if (!sorted.value) return members;
  if (!places) return byLatency(members);
  const place = (member: MemberView) => places.get(member.name) ?? places.size;
  return [...members].sort((a, b) => place(a) - place(b));
});
watch(
  () => props.busy,
  (busy) => {
    held.value = busy ? new Map(ordered.value.map((member, i) => [member.name, i])) : null;
  },
  { flush: 'sync' },
);
const toggleOrder = () => {
  emit('order', sorted.value ? 'profile' : 'latency');
  list.value?.scrollTo({ top: 0 });
};

// Offer a filter once the list is longer than the popup can show at a glance.
const FILTER_FROM = 12;
const query = ref('');
const filterable = computed(() => props.group.members.length >= FILTER_FROM);
const shown = computed(() => {
  const words = filterable.value ? query.value.toLowerCase().split(/\s+/).filter(Boolean) : [];
  return ordered.value.filter((member) => {
    const text = `${member.label ?? member.name} ${member.type ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
});

// Arrow keys move through a selectable list, which takes a single Tab stop. Enter or Space selects.
const list = useTemplateRef<HTMLUListElement>('list');
const focused = ref<string | null>(null);
const tabStop = computed(() => {
  const names = shown.value.map((m) => m.name);
  return [focused.value, props.group.now].find((n) => n !== null && names.includes(n)) ?? names[0];
});
const focusAt = (index: number) => {
  const member = shown.value.at(Math.max(0, Math.min(index, shown.value.length - 1)));
  if (!member) return;
  focused.value = member.name;
  void nextTick(() =>
    list.value?.querySelector<HTMLElement>(`[data-member="${CSS.escape(member.name)}"]`)?.focus(),
  );
};
const onKey = (event: KeyboardEvent) => {
  if (!props.group.selectable) return;
  const index = shown.value.findIndex((m) => m.name === tabStop.value);
  const targets: Record<string, number> = {
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    Home: 0,
    End: shown.value.length - 1,
  };
  const target = targets[event.key];
  if (target !== undefined) focusAt(target);
  else if (event.key === 'Enter' || event.key === ' ') choose(shown.value[index]);
  else return;
  event.preventDefault();
};

onMounted(() => {
  // Scroll only the list, so a selection far down is visible when the popup opens.
  const active = list.value?.querySelector<HTMLElement>('.active');
  if (list.value && active && props.compact) {
    // One row above it still leaves it in view when a banner makes the list shorter.
    list.value.scrollTop = active.offsetTop - list.value.offsetTop - active.offsetHeight;
  }
});
</script>

<template>
  <section class="group" :class="{ compact }" :data-testid="`group-${group.name}`">
    <header class="head">
      <div class="title">
        <slot name="title"
          ><strong>{{ group.label ?? group.name }}</strong></slot
        >
        <span class="ph-tag">{{ typeLabel }}</span>
      </div>
      <button
        v-if="sortable"
        type="button"
        class="ph-btn ph-small sort"
        :aria-pressed="sorted"
        :aria-label="t('group.sort')"
        :title="t('group.sort')"
        data-testid="group-sort"
        @click="toggleOrder"
      >
        <Icon name="sort" :size="13" />
      </button>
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
    <input
      v-if="filterable"
      v-model="query"
      type="search"
      class="ph-input filter"
      :placeholder="t('group.filter', { count: group.members.length })"
      :aria-label="t('group.filter', { count: group.members.length })"
      data-testid="group-filter"
      @keydown.down.prevent="focusAt(0)"
    />
    <p v-if="!shown.length && query" class="ph-small ph-muted">{{ t('group.filterEmpty') }}</p>
    <ul
      ref="list"
      class="members"
      :class="{ compact }"
      :role="group.selectable ? 'listbox' : undefined"
      :aria-label="group.label ?? group.name"
      @keydown="onKey"
    >
      <li
        v-for="member in shown"
        :key="member.name"
        class="member"
        :role="group.selectable ? 'option' : undefined"
        :tabindex="group.selectable ? (member.name === tabStop ? 0 : -1) : undefined"
        :aria-selected="group.selectable ? member.name === group.now : undefined"
        :aria-disabled="group.selectable && !member.usable ? true : undefined"
        :class="{
          active: member.name === group.now,
          unusable: !member.usable,
          clickable: clickable(member),
        }"
        :title="member.reason ?? member.label ?? member.name"
        :data-member="member.name"
        @click="choose(member)"
        @focus="focused = member.name"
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
          {{ memberState(member) }}
        </span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* In the popup, only the list gives way when space is short. */
.group.compact {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.group.compact > * {
  flex: none;
}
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
  flex: 1;
  min-width: 0;
}
.sort {
  flex: none;
}
.sort[aria-pressed='true'] {
  background: color-mix(in srgb, var(--ph-accent) 16%, var(--ph-surface));
  color: var(--ph-accent);
}
.title strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.filter {
  width: 100%;
  margin: 2px 0 6px;
}
.members {
  list-style: none;
  margin: 0 -6px;
  padding: 0;
  /* Show six and a half rows so the last row hints that the list scrolls. */
  max-height: 208px;
  overflow-y: auto;
}
.group.compact > .members {
  flex: 0 1 auto;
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
.member:focus-visible {
  outline: 2px solid var(--ph-accent);
  outline-offset: -2px;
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
