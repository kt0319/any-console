<template>
  <span
    class="state-checkbox"
    :class="{ 'state-checkbox-on': on }"
    role="img"
    :aria-label="label"
    :data-tooltip="label"
  ></span>
</template>

<script setup lang="ts">
defineProps<{ on: boolean, label: string }>();
</script>

<style scoped>
.state-checkbox {
  position: relative;
  flex-shrink: 0;
  box-sizing: border-box;
  width: 16px;
  height: 16px;
  border: 2px solid var(--text-muted);
  border-radius: 3px;
  background: transparent;
}

.state-checkbox-on {
  border-color: var(--accent);
  background: var(--accent);
}

.state-checkbox-on::after {
  content: "";
  position: absolute;
  left: 3px;
  top: 1px;
  width: 4px;
  height: 8px;
  border: solid var(--bg-primary);
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}
</style>
