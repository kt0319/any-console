import { nextTick, onBeforeUnmount, onMounted, ref, watch, type ComputedRef, type Ref } from "vue";

/**
 * 全高のサイドバーが下側の全幅バー（キーボードバー・タイトルバー）に被らないよう、下端を空ける高さ（px）を返す。
 * バーの高さは PWA やセーフエリアで変わるため CSS で計算せず実測する。
 * layoutKey はサイズが変わらず位置だけ動く変化を検知するための値。
 */
export function useSidebarBottomInset({ panelRef, observedRefs, fullWidthBars, enabled, layoutKey }: {
  panelRef: Ref<HTMLElement | null>,
  observedRefs: () => (HTMLElement | null | undefined)[],
  fullWidthBars: () => (HTMLElement | null | undefined)[],
  enabled: ComputedRef<boolean>,
  layoutKey: () => string,
}) {
  const inset = ref(0);
  let observer: ResizeObserver | null = null;

  function measure() {
    const panel = panelRef.value;
    const tops = fullWidthBars()
      .map((bar) => bar?.getBoundingClientRect())
      .filter((rect) => rect && rect.height > 0)
      .map((rect) => rect!.top);
    if (!enabled.value || !panel || tops.length === 0) {
      inset.value = 0;
      return;
    }
    inset.value = Math.max(0, panel.getBoundingClientRect().bottom - Math.min(...tops));
  }

  onMounted(() => {
    observer = new ResizeObserver(measure);
    for (const element of [panelRef.value, ...observedRefs()]) {
      if (element) observer.observe(element);
    }
    measure();
  });

  watch([enabled, layoutKey], () => nextTick(measure));

  onBeforeUnmount(() => observer?.disconnect());

  return inset;
}
