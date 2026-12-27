<script setup lang="ts">
import { computed } from 'vue';
import { rpc } from '../../messaging/index.ts';
import GroupPanel from '../components/GroupPanel.vue';
import { useStatus } from '../composables/useStatus.ts';

const { status, error, busy, act } = useStatus();
const groups = computed(
  () => status.value?.groups.filter((g) => !g.hidden || g.name === 'GLOBAL') ?? [],
);
</script>

<template>
  <section>
    <p v-if="error" class="ph-banner error">{{ error }}</p>
    <div v-for="group in groups" :key="group.name" class="ph-card">
      <GroupPanel
        :group="group"
        :order="status!.nodeOrder"
        :busy="busy === `test:${group.name}`"
        @select="(proxy) => act('select', () => rpc('selectProxy', { group: group.name, proxy }))"
        @test="act(`test:${group.name}`, () => rpc('testGroup', { group: group.name }))"
        @order="(order) => act('order', () => rpc('setNodeOrder', { order }))"
      />
    </div>
  </section>
</template>
