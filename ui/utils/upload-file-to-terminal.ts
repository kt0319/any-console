import { t } from "./i18n.ts";
import { EP_UPLOAD_FILE } from "./endpoints.ts";

const encoder = new TextEncoder();

// 任意ファイルをサーバへ保存し、そのパスをターミナルへ入力する（エージェントに読ませる用途）。
export async function uploadFileToTerminal({ file, apiFetch, ws, notify }: {
  file: File | null | undefined;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response | null | undefined>;
  ws: WebSocket | null | undefined;
  notify?: (message: string, kind: string) => void;
}): Promise<boolean> {
  if (!file) return false;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    notify?.(t("files.noActiveTerminal"), "error");
    return false;
  }

  try {
    const formData = new FormData();
    formData.append("file", file);
    const res = await apiFetch(EP_UPLOAD_FILE, { method: "POST", body: formData });
    if (!res || !res.ok) throw new Error(t("files.uploadFailedShort"));
    const data = await res.json();
    ws.send(encoder.encode(`${data.path} `));
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    notify?.(t("files.uploadFailedMessage", { message }), "error");
    return false;
  }
}
