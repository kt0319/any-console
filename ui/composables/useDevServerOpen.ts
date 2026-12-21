import { t } from "../utils/i18n.ts";
import { devServerUrl } from "../utils/preview-url.ts";
import { previewPortPath } from "../utils/endpoints.ts";
import { emit } from "../app-bridge.ts";
import { useApi } from "./useApi.ts";
import { usePreviewPorts } from "./usePreviewPorts.ts";

// Dev server プレビューを Open URL ダイアログで開く（Server pill と Dev Server 設定一覧で共用）。
// プロキシは選んだポートにだけ立てるため、まだ立てていなければ、開く前に立てる。
export function useDevServerOpen() {
  const { apiPut } = useApi();
  const { fetchPorts } = usePreviewPorts();

  async function setProxyEnabled(port: number, enabled: boolean) {
    const { ok, data } = await apiPut(previewPortPath(port), { enabled }, {
      errorMessage: t(enabled ? "preview.startFailed" : "preview.stopFailed", { port }),
    });
    if (!ok) return null;
    await fetchPorts();
    return data;
  }

  async function confirmOpenDevServer(p: Record<string, any>) {
    const entry = p.proxy_enabled ? p : await setProxyEnabled(p.port, true);
    const url = devServerUrl(entry, location.hostname);
    if (!url) return;
    emit("terminal:url", { uri: url, title: t("terminal.openPreviewServer") });
  }

  function stopDevServerPreview(port: number) {
    return setProxyEnabled(port, false);
  }

  return { confirmOpenDevServer, stopDevServerPreview };
}
