import { MSG_ERROR_OCCURRED } from "./constants.ts";
import { hasMessage, t, type MessageParams } from "./i18n.ts";

type ApiErrorBody = { detail?: string, message?: string, code?: string, params?: MessageParams } | null | undefined;

/** API エラー応答を、画面に出す文言にする。サーバが `code` を返し、カタログに `error.<code>` があれば翻訳し、無ければ `detail`。 */
export function extractApiError(data: ApiErrorBody, fallback = MSG_ERROR_OCCURRED): string {
  const key = data?.code ? `error.${data.code}` : "";
  if (key && hasMessage(key)) return t(key, data?.params);
  return data?.detail || data?.message || fallback;
}
