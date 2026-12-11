import { computed, ref } from "vue";
import type { Terminal } from "@xterm/xterm";
import { useApi } from "./useApi.ts";
import { emit } from "../app-bridge.ts";
import { collectLinksInViewport, type TerminalLink } from "../utils/terminal-buffer-text.ts";
import { terminalSessionOpenPathExists } from "../utils/endpoints.ts";

// URL ダイアログとパスプレビューをまたいで切り替えるため、モジュールスコープの単一状態。
const links = ref<TerminalLink[]>([]);
const index = ref(0);
let sessionId = "";
let collecting: Promise<void> = Promise.resolve();
let generation = 0;

/** tapped を必ず含む一覧にする。画面全体の走査では折り返しの判定差で別の文字列になることがある。 */
function withTapped(found: TerminalLink[], tapped: TerminalLink): TerminalLink[] {
  const same = (l: TerminalLink) => l.type === tapped.type && l.value === tapped.value;
  if (found.some(same)) return found;
  const partial = found.findIndex((l) => l.type === tapped.type && (l.value.includes(tapped.value) || tapped.value.includes(l.value)));
  if (partial < 0) return [tapped, ...found];
  return found.map((l, i) => (i === partial ? tapped : l));
}

export function useTerminalLinkNav() {
  const { apiPost } = useApi();

  /** タップした画面の URL・パスを集める。ダイアログを開く前に呼ぶ。 */
  function collect(term: Terminal | null | undefined, tapped: TerminalLink, targetSessionId: string) {
    const current = ++generation;
    sessionId = targetSessionId;
    links.value = [tapped];
    index.value = 0;
    const found = collectLinksInViewport(term);
    collecting = (async () => {
      const paths = found.filter((l) => l.type === "path").map((l) => l.value);
      let existing = new Set<string>();
      if (paths.length && sessionId) {
        const { ok, data } = await apiPost(terminalSessionOpenPathExists(sessionId), { paths });
        if (ok) existing = new Set(data?.existing || []);
      }
      if (current !== generation) return;
      const list = withTapped(found.filter((l) => l.type === "url" || existing.has(l.value)), tapped);
      links.value = list;
      index.value = list.findIndex((l) => l.type === tapped.type && l.value === tapped.value);
    })();
  }

  function go(delta: number) {
    const count = links.value.length;
    if (count < 2) return;
    index.value = (index.value + delta + count) % count;
    const link = links.value[index.value];
    if (link.type === "url") emit("terminal:url", { uri: link.value });
    else emit("terminal:path", { path: link.value, sessionId });
  }

  return {
    position: computed(() => index.value + 1),
    count: computed(() => links.value.length),
    currentValue: computed(() => links.value[index.value]?.value),
    ready: () => collecting,
    collect,
    go,
  };
}
