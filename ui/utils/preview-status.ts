/** System Info に出す Preview Server の現在の配信状態（詳細は Preview Server 設定画面）。 */
export function previewServerStatus(srv: {
  preview_enabled?: boolean,
  preview_https_enabled?: boolean,
  preview_cert?: { restart_required: boolean } | null,
}): string {
  if (srv.preview_enabled === false) return "Off";
  if (srv.preview_https_enabled === false || !srv.preview_cert) return "HTTP";
  return srv.preview_cert.restart_required ? "HTTP (restart needed)" : "HTTPS";
}
