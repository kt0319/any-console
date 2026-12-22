import { ref, computed, nextTick, watch, onMounted, onBeforeUnmount, type Ref } from "vue";
import { emit } from "../app-bridge.ts";
import { useBusListener } from "./useBusListener.ts";
import { debugLog } from "./useClientLogs.ts";
import { OS_KEYBOARD_CLOSE_MIN_GROWTH_PX } from "../utils/constants.ts";

export function useKeyboardBarState({ keyboardInput, clearModifiers }: {
  keyboardInput: Ref<any>,
  clearModifiers: () => void,
}) {
  const isFullKeyboard = ref(false);
  const draft = ref("");
  const inputFocused = ref(false);
  const snippetPanelView = ref("none");
  const showSnippetView = computed(() => snippetPanelView.value !== "none");
  const hasDraft = computed(() => draft.value.trim().length > 0);

  function onInputFocused(focused: boolean) {
    inputFocused.value = !!focused;
  }

  // History/Snippet タブは選択式。開いている方を再タップしても閉じない（閉じるのは QWERTY タブ/×ボタンに一本化）
  function openSnippetPanelView(view: string) {
    snippetPanelView.value = view;
    clearModifiers();
  }

  function openSnippetPanel() {
    openSnippetPanelView("snippets");
  }

  function openHistoryPanel() {
    openSnippetPanelView("history");
  }

  function closeSnippetPanel() {
    snippetPanelView.value = "none";
  }

  function hideInput() {
    isFullKeyboard.value = false;
    clearModifiers();
  }

  function dismissKeyboard() {
    if (inputFocused.value) {
      keyboardInput.value?.blur?.();
      inputFocused.value = false;
      clearModifiers();
      if (!isFullKeyboard.value) return;
    }
    if (isFullKeyboard.value) {
      isFullKeyboard.value = false;
      clearModifiers();
      return;
    }
    isFullKeyboard.value = true;
    closeSnippetPanel();
    clearModifiers();
  }

  function onSubmitted() {
    hideInput();
  }

  // OS 側のキーボードを閉じると、入力欄にフォーカスが残り、タブバーが隠れたまま × を押すだけの状態になる。閉じたら、フォーカスも外す。
  // innerHeight は OS のバージョンによってキーボードで縮むため、visual viewport の高さが増えたことだけで判定する。
  let lastViewportHeight = 0;
  function onViewportResize() {
    const height = window.visualViewport?.height ?? 0;
    const grew = height - lastViewportHeight;
    lastViewportHeight = height;
    if (!inputFocused.value || grew < OS_KEYBOARD_CLOSE_MIN_GROWTH_PX) return;
    debugLog("[Keyboard]", `OS keyboard closed (viewport +${Math.round(grew)}px), blur input`);
    keyboardInput.value?.blur?.();
    inputFocused.value = false;
    clearModifiers();
  }
  onMounted(() => {
    lastViewportHeight = window.visualViewport?.height ?? 0;
    window.visualViewport?.addEventListener("resize", onViewportResize);
  });
  onBeforeUnmount(() => window.visualViewport?.removeEventListener("resize", onViewportResize));

  useBusListener("keyboard:deactivate", hideInput);
  useBusListener("keyboard:setDraft", ({ command }) => {
    draft.value = command;
  });

  // 高さ変化で terminal 領域も変わるため、ResizeObserver の debounce を待たず即 fit を要求する
  watch([isFullKeyboard, inputFocused], async () => {
    await nextTick();
    emit("layout:fitAll", { force: true });
  });

  return {
    isFullKeyboard, draft, inputFocused, showSnippetView, snippetPanelView, hasDraft,
    onInputFocused, openSnippetPanel, openHistoryPanel, closeSnippetPanel,
    hideInput, dismissKeyboard, onSubmitted,
  };
}
