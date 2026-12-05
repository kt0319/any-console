<template>
  <div class="display-settings-field">
    <label class="form-check-label display-settings-field-label">
      <input type="checkbox" :checked="isOn" @change="toggle(($event.target as HTMLInputElement).checked)" />
      {{ label }}
    </label>
    <template v-for="(group, groupIndex) in groups" :key="group.name">
      <div v-if="'checkbox' in group" class="display-settings-radio-row display-settings-choices" :class="{ 'display-settings-disabled': !isOn }">
        <label class="form-check-label">
          <input type="checkbox" :checked="choices[groupIndex] === group.checkbox.checked" :disabled="!isOn" @change="choose(groupIndex, ($event.target as HTMLInputElement).checked ? group.checkbox.checked : group.checkbox.unchecked)" />
          {{ group.checkbox.label }}
        </label>
      </div>
      <div v-else class="display-settings-radio-row display-settings-choices" :class="{ 'display-settings-disabled': !isOn }" role="radiogroup" :aria-label="`${label} ${group.name}`">
        <label v-for="option in group.options" :key="option.value" class="form-check-label">
          <input type="radio" :name="`${idPrefix}-${groupIndex}`" :value="option.value" :checked="choices[groupIndex] === option.value" :disabled="!isOn" @change="choose(groupIndex, option.value)" />
          {{ option.label }}
        </label>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";

/** "off" を持つ表示設定を、表示のオン・オフと表示方法の選択に分けて見せる。複数グループの値は "-" で連結して保持する。 */
const props = defineProps<{
  label: string,
  /** 2択でオン・オフで表せるものは checkbox、それ以外は options（ラジオ）。 */
  groups: ({ name: string, options: { value: string, label: string }[] } | { name: string, checkbox: { label: string, checked: string, unchecked: string } })[],
  /** このセッションで選んだ値が無い状態からオンにした時の値。 */
  defaultOn: string,
}>();
const model = defineModel<string>({ required: true });

const idPrefix = useId();
const isOn = computed(() => model.value !== "off");
const choices = computed(() => (isOn.value ? model.value.split("-") : []));
let lastChoice = "";

function choose(groupIndex: number, value: string) {
  const next = [...choices.value];
  next[groupIndex] = value;
  model.value = next.join("-");
}

function toggle(checked: boolean) {
  if (checked) {
    model.value = lastChoice || props.defaultOn;
  } else {
    lastChoice = model.value;
    model.value = "off";
  }
}
</script>
