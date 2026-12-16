<template>
  <button
    type="button"
    class="git-action-btn"
    :class="[btnClass, { running, disabled }]"
    :aria-label="title"
    :data-tooltip="title"
    :aria-disabled="disabled || undefined"
    @click.stop="!disabled && $emit('action')"
  >
    <svg v-if="icon === 'pull'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>
    <svg v-else-if="icon === 'push'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>
    <svg v-else-if="icon === 'set-upstream'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
    <span v-if="count != null" class="git-action-count">{{ count }}</span>
  </button>
</template>

<script setup lang="ts">
defineProps({
  icon: { type: String, required: true },
  title: { type: String, default: "" },
  count: { type: Number, default: null },
  running: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  btnClass: { type: [String, Object, Array], default: "" },
});

defineEmits(["action"]);
</script>

<style scoped>
.git-action-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 36px;
  height: 36px;
  min-height: 36px;
  max-height: 36px;
  padding: 0 8px;
  box-sizing: border-box;
  line-height: 1;
  border-radius: var(--radius);
  font-size: 12px;
  font-weight: 600;
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.git-action-btn.pull-btn {
  color: var(--text-muted);
  background: transparent;
}

.git-action-btn.pull-btn.has-count {
  color: var(--warning);
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
}

.git-action-btn.push-btn {
  color: var(--text-muted);
  background: transparent;
}

.git-action-btn.push-btn.has-count {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
}

.git-action-btn.upstream-set-btn {
  color: var(--warning);
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
}

.git-action-btn.running {
  pointer-events: none;
  color: transparent;
  background: color-mix(in srgb, var(--accent) 15%, transparent);
  border-color: var(--accent);
}

.git-action-btn.running > * {
  visibility: hidden;
}

.git-action-btn.running::after {
  content: "";
  position: absolute;
  inset: 0;
  margin: auto;
  width: 14px;
  height: 14px;
  border: 2px solid color-mix(in srgb, var(--accent) 30%, transparent);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}


.git-action-btn.disabled {
  opacity: 0.6;
  cursor: default;
}

.git-action-count:empty {
  display: none;
}
</style>
