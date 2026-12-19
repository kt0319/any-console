import { t } from "../utils/i18n.ts";
import { useToast } from "./useToast.ts";

const ICON_UPLOAD_MAX_SIZE = 512 * 1024;
const ICON_UPLOAD_ALLOWED_TYPES = new Set([
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml",
]);

function readAsDataUrl(file: File): Promise<string | ArrayBuffer | null> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function useIconUpload() {
  const toast = useToast() as { error: (message: string, opts?: object) => void };

  async function readIconFile(file: File): Promise<string | null> {
    if (!ICON_UPLOAD_ALLOWED_TYPES.has(file.type)) {
      toast.error(t("iconUpload.invalidType"));
      return null;
    }
    if (file.size > ICON_UPLOAD_MAX_SIZE) {
      toast.error(t("iconUpload.tooLarge"));
      return null;
    }
    try {
      const dataUrl = await readAsDataUrl(file);
      if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
        throw new Error(t("iconUpload.loadFailed"));
      }
      return dataUrl;
    } catch (e) {
      toast.error(e.message || t("iconUpload.loadFailed"));
      return null;
    }
  }

  return { readIconFile };
}
