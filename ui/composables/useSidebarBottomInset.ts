import { nextTick, onBeforeUnmount, onMounted, ref, watch, type ComputedRef, type Ref } from "vue";

/**
 * 全幅のキーボードバーに全高のサイドバーが被らないよう、サイドバー下端を空ける高さ（px）を返す。
 * 対象外・キーボードバー非表示の時は 0。layoutKey はサイズが変わらず位置だけ動く変化を検知するための値。
 */
export function useSidebarBottomInset({ panelRef, contentRef, keyboardRef, enabled, layoutKey }: {
  panelRef: Ref<HTMLElement | null>,
  contentRef: Ref<HTMLElement | null>,
  keyboardRef: () => HTMLElement | null | undefined,
  enabled: ComputedRef<boolean>,
  layoutKey: () => string,
}) {
  const inset = ref(0);
  let observer: ResizeObserver | null = null;

  function measure() {
    const panel = panelRef.value;
    const keyboard = keyboardRef();
    if (!enabled.value || !panel || !keyboard || keyboard.getBoundingClientRect().height === 0) {
      inset.value = 0;
      return;
    }
    inset.value = Math.max(0, panel.getBoundingClientRect().bottom - keyboard.getBoundingClientRect().top);
  }

  onMounted(() => {
    observer = new ResizeObserver(measure);
    for (const element of [panelRef.value, contentRef.value, keyboardRef()]) {
      if (element) observer.observe(element);
    }
    measure();
  });

  watch([enabled, layoutKey], () => nextTick(measure));

  onBeforeUnmount(() => observer?.disconnect());

  return inset;
}
