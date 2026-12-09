import { ref } from "vue";
import type { Ref } from "vue";
import type { TerminalTab } from "../stores/terminal.ts";
import { useAuthStore } from "../stores/auth.ts";
import { uploadImageToTerminal } from "../utils/upload-image-to-terminal.ts";
import { uploadFileToTerminal } from "../utils/upload-file-to-terminal.ts";
import { useToast } from "./useToast.ts";

function hasFileDrag(e: DragEvent) {
  const types = e?.dataTransfer?.types;
  return !!types && Array.from(types).includes("Files");
}

export function useTerminalImageDrop({ tab }: { tab: Ref<TerminalTab> }) {
  const toast = useToast();
  const auth = useAuthStore();
  const isDropActive = ref(false);
  let dragDepth = 0;

  function onDragEnter(e: DragEvent) {
    if (!hasFileDrag(e)) return;
    dragDepth += 1;
    isDropActive.value = true;
  }

  function onDragOver(e: DragEvent) {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    isDropActive.value = true;
  }

  function onDragLeave(e: DragEvent) {
    if (!hasFileDrag(e)) return;
    if ((e.currentTarget as HTMLElement | null)?.contains(e.relatedTarget as Node | null)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) isDropActive.value = false;
  }

  async function onDrop(e: DragEvent) {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    dragDepth = 0;
    isDropActive.value = false;
    const files = Array.from(e.dataTransfer?.files || []);
    const apiFetch = auth.apiFetch.bind(auth);
    const notify = (message: string, type: string) => toast.show(message, type);
    for (const file of files) {
      const upload = file.type.startsWith("image/") ? uploadImageToTerminal : uploadFileToTerminal;
      if (!await upload({ file, apiFetch, ws: tab.value.ws, notify })) return;
    }
  }

  return { isDropActive, onDragEnter, onDragOver, onDragLeave, onDrop };
}
