import { ref, watch } from "vue";
import { LS_KEY_SIDEBAR_PREFS } from "../utils/constants.ts";
import { safeJsonLoad, safeJsonSave } from "../utils/storage.ts";
import { normalizeSidebarPrefs, type SidebarPrefs } from "../utils/sidebar-prefs.ts";

const sidebarPrefs = ref<SidebarPrefs>(normalizeSidebarPrefs(safeJsonLoad(LS_KEY_SIDEBAR_PREFS, null)));

watch(sidebarPrefs, (v) => {
  safeJsonSave(LS_KEY_SIDEBAR_PREFS, v);
}, { deep: true });

export function useSidebarPrefs() {
  return sidebarPrefs;
}
