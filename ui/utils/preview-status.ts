import { t } from "./i18n.ts";
/** System Info に出す Preview Server の現在の配信状態（詳細は Preview Server 設定画面）。 */
export function previewServerStatus(srv: {
  preview_enabled?: boolean,
  preview_https_enabled?: boolean,
  preview_cert?: { restart_required: boolean } | null,
}): string {
  if (srv.preview_enabled === false) return t("sysinfo.previewOff");
  if (srv.preview_https_enabled === false || !srv.preview_cert) return t("sysinfo.previewHttp");
  return srv.preview_cert.restart_required ? t("sysinfo.previewHttpRestart") : t("sysinfo.previewHttps");
}
