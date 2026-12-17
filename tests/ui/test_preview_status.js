// @ts-check
import { describe, it, expect } from "vitest";
import { previewServerStatus } from "../../ui/utils/preview-status.ts";

const cert = (restart_required) => ({ hostname: "h", expires_at: 1, restart_required });

describe("previewServerStatus", () => {
  it("無効なら Off（HTTPS 設定や証明書があっても）", () => {
    expect(previewServerStatus({ preview_enabled: false, preview_https_enabled: true, preview_cert: cert(false) })).toBe("Off");
  });

  it("証明書が無いと HTTP", () => {
    expect(previewServerStatus({ preview_enabled: true, preview_https_enabled: true, preview_cert: null })).toBe("HTTP");
  });

  it("HTTPS 設定が無効なら、証明書があっても HTTP", () => {
    expect(previewServerStatus({ preview_enabled: true, preview_https_enabled: false, preview_cert: cert(false) })).toBe("HTTP");
  });

  it("証明書があり読み込み済みなら HTTPS", () => {
    expect(previewServerStatus({ preview_enabled: true, preview_https_enabled: true, preview_cert: cert(false) })).toBe("HTTPS");
  });

  it("証明書があっても未読み込みなら、再起動を促す HTTP", () => {
    expect(previewServerStatus({ preview_enabled: true, preview_https_enabled: true, preview_cert: cert(true) })).toBe("HTTP (restart needed)");
  });

  it("古いサーバが返さない項目は既定（有効・HTTPS 有効）として扱う", () => {
    expect(previewServerStatus({})).toBe("HTTP");
  });
});
