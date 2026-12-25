<script setup lang="ts">
import BackgroundStatus from '../components/BackgroundStatus.vue';
import { t } from '../i18n.ts';
</script>

<template>
  <section class="ph-card about">
    <img src="/icon/128.png" alt="" width="72" height="72" />
    <h3>{{ t('app.name') }}</h3>
    <BackgroundStatus />
    <p>{{ t('about.text') }}</p>
    <p class="ph-small ph-muted">GPL-3.0-only</p>
    <p class="ph-small ph-muted" data-testid="about-flags">
      {{ t('about.flags') }}
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer"
        >CC-BY 4.0</a
      >
    </p>
  </section>
</template>

<style scoped>
.about {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 28px 40px;
}
.about img {
  margin-bottom: 8px;
  filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.18));
}
.about h3 {
  margin: 0 0 4px;
  font-size: 20px;
}
.about p {
  max-width: 520px;
  line-height: 1.6;
}
</style>
